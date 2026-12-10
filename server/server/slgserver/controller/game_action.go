package controller

// ============================================================================
// game_action.go —— 叙事目标动作控制器（客户端 objective_action 的服务端落点）
// 位置：server/slgserver/controller/game_action.go
// 消息名：action.dimensionStrike / action.allianceFlag / action.allianceLink
//         / action.chooseTech / action.seasonSettle
//
// 设计：每个动作 = 真实游戏效果 + Storylet 事件 + 目标完成推进。
//       降维冲击复用 dimension 模块倍率；联盟动作校验联盟归属。
// ============================================================================

import (
	"fmt"

	"github.com/goinggo/mapstructure"
	"slgserver/constant"
	"slgserver/db"
	"slgserver/middleware"
	"slgserver/net"
	"slgserver/server/slgserver/logic/mgr"
	"slgserver/server/slgserver/logic/union"
	"slgserver/server/slgserver/model"
	"slgserver/server/slgserver/static_conf/storylet"
)

type GameAction struct{}

var DefaultGameAction = GameAction{}

func (this *GameAction) InitRouter(r *net.Router) {
	g := r.Group("action").Use(middleware.ElapsedTime(), middleware.Log(),
		middleware.CheckLogin(), middleware.CheckRole())

	g.AddRouter("dimensionStrike", this.dimensionStrike)
	g.AddRouter("allianceFlag", this.allianceFlag)
	g.AddRouter("allianceLink", this.allianceLink)
	g.AddRouter("chooseTech", this.chooseTech)
	g.AddRouter("seasonSettle", this.seasonSettle)
}

// ---------- 降维冲击：压平目标地块（3D→2D），敌军防御归零 ----------
type DimensionStrikeReq struct {
	X int `json:"x"`
	Y int `json:"y"`
}
type DimensionStrikeRsp struct {
	DimLevel  int     `json:"dimLevel"`  // 地块新维度态（1=2D）
	MultBoost float64 `json:"multBoost"` // 本次压制倍率
	Free      bool    `json:"free"`      // 首次免费
}

func (this *GameAction) dimensionStrike(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &DimensionStrikeReq{}
	rspObj := &DimensionStrikeRsp{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	rsp.Body.Msg = rspObj
	rsp.Body.Code = constant.OK

	role := roleOf(req)

	// 地块校验
	nm, ok := mgr.NMMgr.PositionBuild(reqObj.X, reqObj.Y)
	if !ok {
		rsp.Body.Code = constant.InvalidParam
		return
	}

	// 首次免费；后续消耗能量 50
	free := mgr.WalletMgr.CounterGet(role.RId, "strike_total") == 0
	if !free {
		if !mgr.WalletMgr.UseEnergy(role.RId, 50) {
			rsp.Body.Code = constant.ResNotEnough
			return
		}
	}
	mgr.WalletMgr.CounterIncr(role.RId, "strike_total", 1)

	// ★真实效果：地块维度态压平（NationalMap.DimensionLevel 扩展字段）
	nm.DimensionLevel = 1
	db.MasterDB.Table(&nm).Where("x=? and y=?", reqObj.X, reqObj.Y).
		Cols("dimension_level").Update(&nm)

	rspObj.DimLevel = 1
	rspObj.MultBoost = model.GetDimMultiplier(1, 0) // 2D对3D压制示意
	rspObj.Free = free

	// ★Storylet：降维冲击完成 → 推进 ST_0003 目标 + 地块事件
	mgr.SMgr.OnEvent(role.RId, mgr.EvtEnemyDefeated, "npc_wanderer_01")
	this.autoComplete(role.RId, fmt.Sprintf("dimension_strike:tile_%d_%d", reqObj.X, reqObj.Y))
}

// ---------- 联盟建旗 ----------
type AllianceFlagReq struct {
	X int `json:"x"`
	Y int `json:"y"`
}

func (this *GameAction) allianceFlag(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &AllianceFlagReq{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	rsp.Body.Code = constant.OK
	rsp.Body.Msg = map[string]bool{"ok": true}

	role := roleOf(req)
	unionId := union.GetUnionId(role.RId)
	if unionId == 0 {
		rsp.Body.Code = constant.InvalidParam
		return
	}

	first := mgr.WalletMgr.CounterGet(role.RId, "flag_total") == 0
	mgr.WalletMgr.CounterIncr(role.RId, "flag_total", 1)

	if first {
		// 首次建旗：全联盟可见叙事事件
		mgr.SMgr.OnAllianceEvent(unionId, "flag_first")
		this.autoComplete(role.RId, "alliance_flag_place:first")
	}
}

// ---------- 联盟维度连通（≥3塔互联） ----------
type AllianceLinkReq struct{}

func (this *GameAction) allianceLink(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	rsp.Body.Code = constant.OK
	rsp.Body.Msg = map[string]bool{"ok": true}

	role := roleOf(req)
	unionId := union.GetUnionId(role.RId)
	if unionId == 0 {
		rsp.Body.Code = constant.InvalidParam
		return
	}
	u, ok := mgr.UnionMgr.Get(unionId)
	if !ok || len(u.MemberArray) < 3 {
		rsp.Body.Code = constant.InvalidParam // 不足3名成员无法连通3塔
		return
	}

	mgr.SMgr.OnAllianceEvent(unionId, "flag_first")
	this.autoComplete(role.RId, "alliance_link:3")
}

// ---------- 赛季科技抉择（叙事化二选一） ----------
type ChooseTechReq struct {
	Choice string `json:"choice"` // observation/strike/rebuild/burn
}

func (this *GameAction) chooseTech(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &ChooseTechReq{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	rsp.Body.Code = constant.OK
	rsp.Body.Msg = map[string]string{"choice": reqObj.Choice}

	role := roleOf(req)
	valid := map[string]bool{"observation": true, "strike": true, "rebuild": true, "burn": true}
	if !valid[reqObj.Choice] {
		rsp.Body.Code = constant.InvalidParam
		return
	}

	// 记录抉择（赛季科技分支，影响后续数值/叙事）
	mgr.WalletMgr.CounterIncr(role.RId, "tech_"+reqObj.Choice, 1)

	this.autoComplete(role.RId, "choose_tech:observation|strike")
	this.autoComplete(role.RId, "choose_tech:rebuild|burn")
}

// ---------- 赛季结算 ----------
type SeasonSettleReq struct{}

func (this *GameAction) seasonSettle(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	rsp.Body.Code = constant.OK
	rsp.Body.Msg = map[string]bool{"ok": true}
	role := roleOf(req)
	mgr.SMgr.OnSeasonEnd(role.RId)
	this.autoComplete(role.RId, "season_settle:1")
}

// ---------- 目标自动完成：按 objective_action 匹配已触发片段 ----------
func (this *GameAction) autoComplete(rid int, action string) {
	for _, item := range mgr.SMgr.GetProgress(rid) {
		if item.Status != "triggered" {
			continue
		}
		cfgAction := storylet.Storylet.ActionOf(item.StoryletId)
		if cfgAction == action {
			mgr.SMgr.Complete(rid, item.StoryletId)
		}
	}
}
