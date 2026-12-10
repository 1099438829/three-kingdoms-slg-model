package mgr

// ============================================================================
// storylet_mgr.go —— Storylet 引擎核心（叙事状态机 + 触发总线）
// 放到 server/slgserver/logic/mgr/storylet_mgr.go
//
// 职责：
//   1. 监听 SLG 事件（占领/建造/击杀/联盟/资源/时间），映射到 trigger_type
//   2. 校验前置依赖 + 幂等（同一玩家同一 storylet 不可重复触发）
//   3. 推送 storylet_activate（对话行+演出指令+目标文本）
//   4. 目标完成 → 发奖（绑定任务链完成，非"看完"）→ 推进下一步
//
// 幂等保证位置：TryActivate() 内查 player_storylet_state，
//               已 triggered/completed/skipped 的 storylet 直接跳过。
// ============================================================================

import (
	"strconv"
	"strings"

	"slgserver/db"
	"slgserver/net"
	"slgserver/server/slgserver/model"
	"slgserver/server/slgserver/proto"
	"slgserver/server/slgserver/static_conf/storylet"
)

type storyletMgr struct{}

var SMgr = &storyletMgr{}

// 事件类型常量（与配置表 trigger_type 对应）
const (
	EvtTileCapture   = "tile_capture"
	EvtBuildingLevel = "building_level"
	EvtEnemyDefeated = "enemy_defeated"
	EvtAllianceFlag  = "alliance_flag"
	EvtResourceBelow = "resource_below"
	EvtTimeElapsed   = "time_elapsed"
	EvtManualChain   = "manual_chain"
)

// ============================================================================
// 配置扩展字段访问器（repeatable/daily_cap/scope/perform 等，经 SMap 间接读取）
// ============================================================================

// dailyLimit 取日常片段的每日上限（0=非日常）
func (this *storyletMgr) dailyLimit(id int) int {
	return storylet.Storylet.DailyCap(id)
}

// isRepeatable 是否可重复日常片段
func (this *storyletMgr) isRepeatable(id int) bool {
	return storylet.Storylet.Repeatable(id)
}

// scopeOf 取 scope（默认 personal）
func (this *storyletMgr) scopeOf(id int) string {
	sc := storylet.Storylet.Scope(id)
	if sc == "" {
		return "personal"
	}
	return sc
}

// ============================================================================
// 状态查询（幂等基础）
// ============================================================================
func (this *storyletMgr) getState(rid, storyletId int) (*model.PlayerStoryletState, bool) {
	s := &model.PlayerStoryletState{RId: rid, StoryletId: storyletId}
	ok, err := db.MasterDB.Table(s).Where("rid=? and storylet_id=?", rid, storyletId).Get(s)
	if err != nil {
		return nil, false
	}
	if ok {
		return s, true
	}
	return nil, false
}

func (this *storyletMgr) getOrCreateState(rid, storyletId int) (*model.PlayerStoryletState, bool) {
	if s, ok := this.getState(rid, storyletId); ok {
		return s, true
	}
	s := &model.PlayerStoryletState{
		RId:        rid,
		StoryletId: storyletId,
		SeasonId:   storylet.Storylet.SeasonId,
		Status:     model.StoryletUntriggered,
	}
	if _, err := db.MasterDB.Table(s).Insert(s); err != nil {
		return nil, false
	}
	return s, true
}

// isDone 幂等判定：已触发/完成/跳过都视为"已处理"
func (this *storyletMgr) isDone(s *model.PlayerStoryletState) bool {
	return s.Status == model.StoryletTriggered ||
		s.Status == model.StoryletCompleted ||
		s.Status == model.StoryletSkipped
}

// prerequisiteMet 前置依赖校验
func (this *storyletMgr) prerequisiteMet(rid, prerequisiteId int) bool {
	if prerequisiteId <= 0 {
		return true
	}
	s, ok := this.getState(rid, prerequisiteId)
	if !ok {
		return false
	}
	return s.Status == model.StoryletCompleted || s.Status == model.StoryletSkipped
}

// ============================================================================
// 触发总线入口：SLG 事件 → storylet 激活
// ============================================================================
// OnEvent 由占领/建造/击杀/联盟等真实事件点调用
// 返回：本次激活的 storylet ID 列表
func (this *storyletMgr) OnEvent(rid int, evtType, evtParam string) []int {
	activated := make([]int, 0)
	ids := storylet.Storylet.MatchTrigger(evtType, evtParam)
	for _, id := range ids {
		if this.TryActivate(rid, id) {
			activated = append(activated, id)
		}
	}
	return activated
}

// OnKill NPC/野怪击杀统一入口：精确ID + 通配 + 累计数事件
func (this *storyletMgr) OnKill(rid int, npcCfgId int) []int {
	activated := make([]int, 0)
	// 精确 npc_wanderer_01 类
	activated = append(activated, this.OnEvent(rid, EvtEnemyDefeated, "npc_wanderer_"+strconv.Itoa(npcCfgId))...)
	// 通配 npc_wanderer_any
	activated = append(activated, this.OnEvent(rid, EvtEnemyDefeated, "npc_wanderer_any")...)
	// 累计击杀（第5只 → npc_wanderer_05）
	total := WalletMgr.CounterIncr(rid, "kill_total", 1)
	activated = append(activated, this.OnEvent(rid, EvtEnemyDefeated, "npc_wanderer_"+padNum(total))...)
	return activated
}

func padNum(n int) string {
	if n < 10 {
		return "0" + strconv.Itoa(n)
	}
	return strconv.Itoa(n)
}

// OnEnergyChange 能量变动后检查 resource_below 阈值（energy:100 / energy:50）
func (this *storyletMgr) OnEnergyChange(rid, energy int) {
	for _, cfg := range storylet.Storylet.SArr {
		if cfg.TriggerType != EvtResourceBelow {
			continue
		}
		// trigger_param 形如 energy:100
		parts := strings.Split(cfg.TriggerParam, ":")
		if len(parts) != 2 || parts[0] != "energy" {
			continue
		}
		threshold, err := strconv.Atoi(parts[1])
		if err != nil {
			continue
		}
		if energy < threshold {
			this.TryActivate(rid, cfg.StoryletId)
		}
	}
}

// OnLoginDay 登录后按开服天数触发 time_elapsed（day_3/day_6/day_9）
func (this *storyletMgr) OnLoginDay(rid int, day int) {
	this.OnEvent(rid, EvtTimeElapsed, "day_"+strconv.Itoa(day))
}

// OnSeasonEnd 赛季结算触发
func (this *storyletMgr) OnSeasonEnd(rid int) {
	this.OnEvent(rid, EvtTimeElapsed, "season_end")
}

// OnAllianceEvent 联盟级事件：给联盟全体成员触发（scope=alliance 广播）
func (this *storyletMgr) OnAllianceEvent(unionId int, evtParam string) {
	if unionId <= 0 {
		return
	}
	u, ok := UnionMgr.Get(unionId)
	if !ok {
		return
	}
	for _, rid := range u.MemberArray {
		this.OnEvent(rid, EvtAllianceFlag, evtParam)
	}
}

// TryActivate 尝试激活单个 storylet（幂等核心 + 日常限额）
func (this *storyletMgr) TryActivate(rid, storyletId int) bool {
	cfg := storylet.Storylet.Get(storyletId)
	if cfg == nil {
		return false
	}

	s, ok := this.getOrCreateState(rid, storyletId)
	if !ok {
		return false
	}

	// 日常可重复片段：按日限额，完成后可再次触发
	if this.isRepeatable(storyletId) {
		limit := this.dailyLimit(storyletId)
		if limit > 0 {
			used := WalletMgr.CounterGet(rid, TodayKey("storylet_"+strconv.Itoa(storyletId)))
			if used >= limit {
				return false
			}
		}
		if s.Status == model.StoryletTriggered {
			return false // 进行中不重复推送
		}
		// completed/skipped 的日常片段允许重置再触发
	} else if this.isDone(s) {
		// 幂等：一次性片段已处理过的不再触发
		return false
	}

	// 前置依赖
	if !this.prerequisiteMet(rid, cfg.PrerequisiteStorylet) {
		return false
	}

	// 标记已触发并落库
	s.MarkTriggered()
	s.SyncExecute()

	// 推送 storylet_activate
	this.pushActivate(rid, storyletId)
	return true
}

// pushActivate 构造并推送 storylet_activate 消息（出口=SLG界面内气泡/目标栏）
func (this *storyletMgr) pushActivate(rid int, storyletId int) {
	msg := storylet.Storylet.ActivateProto(storyletId)
	if msg == nil {
		return
	}
	net.ConnMgr.PushByRoleId(rid, "storylet.activate", msg)
}

// ============================================================================
// 目标完成 → 发奖 → 推进（奖励绑定任务链完成，非"看完"）
// ============================================================================
// Complete 客户端执行 objective_action 后回报
// 返回：是否成功、奖励、下一集ID、链是否完成、错误码
func (this *storyletMgr) Complete(rid, storyletId int) (bool, proto.StoryletReward, int, bool, int) {
	cfg := storylet.Storylet.Get(storyletId)
	if cfg == nil {
		return false, proto.StoryletReward{}, 0, false, 2 // DBError
	}

	s, ok := this.getState(rid, storyletId)
	if !ok {
		return false, proto.StoryletReward{}, 0, false, 2
	}

	// 必须已触发才能完成
	if s.Status != model.StoryletTriggered {
		return false, proto.StoryletReward{}, 0, false, 65 // 自定义：未触发或已完成
	}

	// ★真实发奖：统一走钱包（能量/抽卡券/赛季币/加速分钟）
	reward := storylet.Storylet.RewardProto(storyletId)
	WalletMgr.Grant(rid, reward.Energy, reward.GachaTicket, reward.SeasonCoin, reward.SpeedupMin, 0)

	// 日常片段：完成计数 +1（供每日限额）
	if this.isRepeatable(storyletId) {
		WalletMgr.CounterIncr(rid, TodayKey("storylet_"+strconv.Itoa(storyletId)), 1)
	}

	// 能量变动后检查 resource_below 阈值
	if reward.Energy > 0 {
		if w, ok := WalletMgr.GetOrCreate(rid); ok {
			this.OnEnergyChange(rid, w.Energy)
		}
	}

	// 标记完成
	s.MarkCompleted()
	s.SyncExecute()

	// 推进下一步
	next := storylet.Storylet.NextInChain(storyletId)
	chainDone := next == 0
	if next > 0 {
		this.TryActivate(rid, next)
	}

	// 推送完成消息
	_, _, _, flavor, _, _ := storylet.Storylet.Meta(storyletId)
	net.ConnMgr.PushByRoleId(rid, "storylet.complete", proto.StoryletComplete{
		StoryletId:   storyletId,
		ChainId:      cfg.ChainId,
		Reward:       reward,
		RewardFlavor: flavor,
		NextStorylet: next,
		ChainDone:    chainDone,
	})

	return true, reward, next, chainDone, 0
}

// SkipPerform 跳过演出（仍发奖，叙事信息已通过任务文本传达）
func (this *storyletMgr) SkipPerform(rid, storyletId int) bool {
	s, ok := this.getState(rid, storyletId)
	if !ok || s.Status != model.StoryletTriggered {
		return false
	}
	_, _, _, _, skipBehavior, _ := storylet.Storylet.Meta(storyletId)
	if skipBehavior != "give_reward" {
		return false
	}
	// 跳过演出仍走完成发奖流程
	ok, _, _, _, _ = this.Complete(rid, storyletId)
	return ok
}

// GetProgress 取玩家全部故事片段进度
func (this *storyletMgr) GetProgress(rid int) []proto.StoryletProgressItem {
	items := make([]proto.StoryletProgressItem, 0)
	for _, cfg := range storylet.Storylet.SArr {
		status := "untriggered"
		if s, ok := this.getState(rid, cfg.StoryletId); ok {
			switch s.Status {
			case model.StoryletTriggered:
				status = "triggered"
			case model.StoryletCompleted:
				status = "completed"
			case model.StoryletSkipped:
				status = "skipped"
			}
		}
		items = append(items, proto.StoryletProgressItem{
			StoryletId: cfg.StoryletId,
			Status:     status,
			ChainId:    cfg.ChainId,
		})
	}
	return items
}
