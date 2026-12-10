package mgr

// ============================================================================
// drama_mgr.go —— 短剧系统逻辑管理器（贴 slgserver logic/mgr 风格）
// 放到 server/slgserver/logic/mgr/drama_mgr.go
//
// 核心职责：
//   1. 占领/击败/升维事件 → 检查并解锁对应短剧
//   2. 播放完成 → 校验时长 → 发奖
//   3. 短剧列表查询
// ============================================================================

import (
	"slgserver/db"
	"slgserver/server/slgserver/model"
	"slgserver/server/slgserver/static_conf/drama"
)

type dramaMgr struct{}

var DramaMgr = &dramaMgr{}

// 解锁条件类型（与配置表 stageType 对应）
const (
	StageTerritory = 1 // 占领地块
	StageNpc       = 2 // 击败NPC/领袖
	StageDimUp     = 3 // 升维
	StageAlliance  = 4 // 联盟事件
)

// GetOrCreate 取玩家某集短剧进度，不存在则创建
func (this *dramaMgr) GetOrCreate(rid, dramaId int) (*model.RoleDrama, bool) {
	d := &model.RoleDrama{RId: rid, DramaId: dramaId}
	ok, err := db.MasterDB.Table(d).Where("rid=? and drama_id=?", rid, dramaId).Get(d)
	if err != nil {
		return nil, false
	}
	if ok {
		return d, true
	}
	d = &model.RoleDrama{RId: rid, DramaId: dramaId}
	if _, err := db.MasterDB.Table(d).Insert(d); err != nil {
		return nil, false
	}
	return d, true
}

// OnStageCompleted 关卡事件触发短剧解锁（占领/击败/升维统一入口）
// stageType: StageTerritory/StageNpc/StageDimUp/StageAlliance
// refId: 关联节点ID
// 返回：解锁的短剧ID列表
func (this *dramaMgr) OnStageCompleted(rid, stageType, refId int) []int {
	unlocked := make([]int, 0)
	cfg := drama.Drama.GetByStage(stageType, refId)
	if cfg == nil {
		return unlocked
	}

	d, ok := this.GetOrCreate(rid, cfg.DramaId)
	if !ok {
		return unlocked
	}
	if !d.IsUnlocked {
		d.Unlock(refId)
		d.SyncExecute()
		unlocked = append(unlocked, cfg.DramaId)
	}
	return unlocked
}

// GetDramaList 取玩家全部短剧进度（按配置表全集返回）
func (this *dramaMgr) GetDramaList(rid int) map[int]*model.RoleDrama {
	result := make(map[int]*model.RoleDrama)
	for _, cfg := range drama.Drama.DArr {
		d, ok := this.GetOrCreate(rid, cfg.DramaId)
		if ok {
			result[cfg.DramaId] = d
		}
	}
	return result
}

// ClaimWatchReward 观看完成发奖
// watchDuration: 实际观看秒数
// 返回：是否成功、奖励、下一集ID(-1无)、下一集提示、错误码
func (this *dramaMgr) ClaimWatchReward(rid, dramaId, watchDuration int) (bool, *model.DramaRewardSnapshot, int, string, int) {
	cfg := drama.Drama.Get(dramaId)
	if cfg == nil {
		return false, nil, -1, "", 2 // DBError
	}

	d, ok := this.GetOrCreate(rid, dramaId)
	if !ok || !d.IsUnlocked {
		return false, nil, -1, "", 2
	}

	// 已领过奖（重看不重复发）
	if d.RewardClaimed {
		return false, nil, -1, "", 63 // 自定义：奖励已领取
	}

	// 观看时长校验：≥80%
	if watchDuration < cfg.Duration*80/100 {
		return false, nil, -1, "", 64 // 自定义：观看时长不足
	}

	// 构建奖励
	reward := &model.DramaRewardSnapshot{
		SpeedupMin:   cfg.SpeedupMin,
		Resources: map[string]int{
			"wood":  cfg.ResWood,
			"grain": cfg.ResGrain,
			"stone": cfg.ResStone,
			"gold":  cfg.ResGold,
		},
		GachaTickets: cfg.GachaTickets,
		DimEnergy:    cfg.DimEnergy,
	}

	// 实际发奖：资源走原 RoleRes，维度能量/抽卡券/加速走统一钱包。
	// 钱包 Grant 一次领取 energy(维度能量) / tickets(抽卡券) / seasonCoin / speedupMin / gold。
	if res, ok := RResMgr.Get(rid); ok {
		res.Wood += cfg.ResWood
		res.Stone += cfg.ResStone
		res.Grain += cfg.ResGrain
		res.Gold += cfg.ResGold
		res.SyncExecute()
	}
	WalletMgr.Grant(rid, cfg.DimEnergy, cfg.GachaTickets, 0, cfg.SpeedupMin, 0)

	// 标记已看已领
	d.MarkWatched()
	d.ClaimReward()
	d.SyncExecute()

	// 下一集提示（按 unlockOrder 顺序）
	nextId := -1
	nextHint := ""
	for _, v := range drama.Drama.DArr {
		if v.UnlockOrder == cfg.UnlockOrder+1 {
			nextId = v.DramaId
			nextHint = this.stageHint(v.StageType, v.StageRefId)
			break
		}
	}

	return true, reward, nextId, nextHint, 0
}

// stageHint 生成解锁提示文案
func (this *dramaMgr) stageHint(stageType, refId int) string {
	switch stageType {
	case StageTerritory:
		return "占领指定领地解锁"
	case StageNpc:
		return "击败指定领袖解锁"
	case StageDimUp:
		return "维度升阶解锁"
	case StageAlliance:
		return "联盟事件解锁"
	}
	return ""
}
