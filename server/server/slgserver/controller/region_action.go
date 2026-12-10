package controller

// ============================================================================
// region_action.go —— v2 连续自由沙盘 WS 路由
// region.march / region.retarget / region.garrison / region.retreat / region.join
// region.capture / region.moveCity / region.strike / region.resist / region.anchor / region.raise
// 全部坐标为连续浮点（无格子）
// ============================================================================

import (
	"github.com/goinggo/mapstructure"
	"slgserver/constant"
	"slgserver/db"
	"slgserver/middleware"
	"slgserver/net"
	"slgserver/server/slgserver/logic/mgr"
	"slgserver/server/slgserver/logic/union"
	"slgserver/server/slgserver/model"
)

// mgrGetMarch 取行军记录
func mgrGetMarch(id int64, m *model.March) (bool, error) {
	return db.MasterDB.Table(m).ID(id).Get(m)
}

type RegionAction struct{}

var DefaultRegionAction = RegionAction{}

func (this *RegionAction) InitRouter(r *net.Router) {
	g := r.Group("region").Use(middleware.ElapsedTime(), middleware.Log(),
		middleware.CheckLogin(), middleware.CheckRole())
	g.AddRouter("march", this.march)
	g.AddRouter("retarget", this.retarget)
	g.AddRouter("garrison", this.garrison)
	g.AddRouter("retreat", this.retreat)
	g.AddRouter("capture", this.capture)
	g.AddRouter("moveCity", this.moveCity)
	g.AddRouter("strike", this.strike)
	g.AddRouter("resist", this.resist)
	g.AddRouter("anchor", this.anchor)
	g.AddRouter("raise", this.raise)
	g.AddRouter("info", this.info)
}

type marchReq struct {
	ArmyId int64   `json:"armyId"`
	FromX  float64 `json:"fromX"`
	FromY  float64 `json:"fromY"`
	ToX    float64 `json:"toX"`
	ToY    float64 `json:"toY"`
}

func (this *RegionAction) march(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &marchReq{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	rsp.Body.Code = constant.OK
	role := roleOf(req)
	m := mgr.RMgrV2.March(role.RId, reqObj.ArmyId,
		model.Vec2{X: reqObj.FromX, Y: reqObj.FromY},
		model.Vec2{X: reqObj.ToX, Y: reqObj.ToY})
	rsp.Body.Msg = map[string]interface{}{"marchId": m.Id, "path": m.PathArr, "speed": m.Speed}
}

type marchIdReq struct {
	MarchId int64   `json:"marchId"`
	ToX     float64 `json:"toX"`
	ToY     float64 `json:"toY"`
}

func (this *RegionAction) retarget(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &marchIdReq{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	rsp.Body.Code = constant.OK
	m := &model.March{}
	has, _ := mgrGetMarch(reqObj.MarchId, m)
	if !has {
		rsp.Body.Code = constant.InvalidParam
		return
	}
	mgr.RMgrV2.Retarget(m, model.Vec2{X: reqObj.ToX, Y: reqObj.ToY})
	rsp.Body.Msg = map[string]bool{"ok": true}
}

func (this *RegionAction) garrison(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &marchIdReq{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	rsp.Body.Code = constant.OK
	m := &model.March{}
	if has, _ := mgrGetMarch(reqObj.MarchId, m); has {
		mgr.RMgrV2.SetState(m, "garrisoned")
	}
	rsp.Body.Msg = map[string]bool{"ok": true}
}

func (this *RegionAction) retreat(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &marchIdReq{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	rsp.Body.Code = constant.OK
	m := &model.March{}
	if has, _ := mgrGetMarch(reqObj.MarchId, m); has {
		mgr.RMgrV2.SetState(m, "retreating")
	}
	rsp.Body.Msg = map[string]bool{"ok": true}
}

type regionIdReq struct {
	RegionId string `json:"regionId"`
}

func (this *RegionAction) capture(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &regionIdReq{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	rsp.Body.Code = constant.OK
	role := roleOf(req)
	unionId := union.GetUnionId(role.RId)
	if !mgr.RMgrV2.Capture(role.RId, unionId, reqObj.RegionId) {
		rsp.Body.Code = constant.InvalidParam
		return
	}
	rsp.Body.Msg = map[string]bool{"ok": true}
}

// moveCity 迁城：目标须在己方区域邻接连通范围内
func (this *RegionAction) moveCity(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &regionIdReq{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	rsp.Body.Code = constant.OK
	role := roleOf(req)
	unionId := union.GetUnionId(role.RId)
	if !mgr.RMgrV2.IsConnected(unionId, reqObj.RegionId) {
		rsp.Body.Code = constant.InvalidParam
		rsp.Body.Msg = map[string]string{"errmsg": "目标不在己方领地连通范围内"}
		return
	}
	rsp.Body.Msg = map[string]bool{"ok": true}
}

func (this *RegionAction) strike(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &regionIdReq{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	rsp.Body.Code = constant.OK
	role := roleOf(req)
	ok, msg := mgr.DRMgrV2.Strike(role.RId, reqObj.RegionId)
	if !ok {
		rsp.Body.Code = constant.InvalidParam
		rsp.Body.Msg = map[string]string{"errmsg": msg}
		return
	}
	rsp.Body.Msg = map[string]interface{}{"ok": true, "dimensionLevel": 2, "durationSec": 600, "suppression": 1.0}
}

type regionResistReq struct {
	RegionId string `json:"regionId"`
	Energy   int    `json:"energy"`
}

func (this *RegionAction) resist(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &regionResistReq{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	rsp.Body.Code = constant.OK
	role := roleOf(req)
	ok, s := mgr.DRMgrV2.Resist(role.RId, reqObj.RegionId, reqObj.Energy)
	if !ok {
		rsp.Body.Code = constant.InvalidParam
		return
	}
	rsp.Body.Msg = map[string]interface{}{"ok": true, "suppression": s}
}

func (this *RegionAction) anchor(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &regionIdReq{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	rsp.Body.Code = constant.OK
	role := roleOf(req)
	unionId := union.GetUnionId(role.RId)
	if !mgr.DRMgrV2.Anchor(unionId, role.RId, reqObj.RegionId) {
		rsp.Body.Code = constant.InvalidParam
		return
	}
	rsp.Body.Msg = map[string]interface{}{"ok": true, "durationSec": 7200}
}

func (this *RegionAction) raise(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &regionIdReq{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	rsp.Body.Code = constant.OK
	role := roleOf(req)
	if !mgr.DRMgrV2.Raise(role.RId, reqObj.RegionId) {
		rsp.Body.Code = constant.InvalidParam
		return
	}
	rsp.Body.Msg = map[string]interface{}{"ok": true, "dimensionLevel": 4, "upkeepPerHr": 15}
}

func (this *RegionAction) info(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &regionIdReq{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	rsp.Body.Code = constant.OK
	r := mgr.RMgrV2.Get(reqObj.RegionId)
	if r == nil {
		rsp.Body.Code = constant.InvalidParam
		return
	}
	d := mgr.DRMgrV2.Get(reqObj.RegionId)
	rsp.Body.Msg = map[string]interface{}{
		"regionId": r.RegionId, "boundary": r.BoundaryArr, "terrain": r.TerrainType,
		"dimensionLevel": d.DimensionLevel, "suppression": d.Suppression,
		"yieldMult": mgr.DRMgrV2.YieldMult(reqObj.RegionId),
		"visionAdd": mgr.DRMgrV2.VisionAdd(reqObj.RegionId),
		"flankBonus": mgr.RMgrV2.FlankBonus(reqObj.RegionId),
	}
}
