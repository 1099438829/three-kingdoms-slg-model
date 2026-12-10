package controller

// ============================================================================
// dimension_action.go —— 基准 1.2/1.3 维度战术 WS 路由
// dimension.strike / dimension.resist / dimension.anchor / dimension.raise
// ============================================================================

import (
	"time"

	"github.com/goinggo/mapstructure"
	"slgserver/constant"
	"slgserver/middleware"
	"slgserver/net"
	"slgserver/server/slgserver/logic/mgr"
	"slgserver/server/slgserver/logic/union"
)

type DimensionAction struct{}

var DefaultDimensionAction = DimensionAction{}

func (this *DimensionAction) InitRouter(r *net.Router) {
	g := r.Group("dimension").Use(middleware.ElapsedTime(), middleware.Log(),
		middleware.CheckLogin(), middleware.CheckRole())
	g.AddRouter("strike", this.strike)
	g.AddRouter("resist", this.resist)
	g.AddRouter("anchor", this.anchor)
	g.AddRouter("raise", this.raise)
	g.AddRouter("tileInfo", this.tileInfo)
}

type dimXYReq struct {
	X int `json:"x"`
	Y int `json:"y"`
}

func (this *DimensionAction) strike(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &dimXYReq{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	rsp.Body.Code = constant.OK
	role := roleOf(req)
	ok, msg := mgr.DTMgr.Strike(role.RId, reqObj.X, reqObj.Y)
	if !ok {
		rsp.Body.Code = constant.InvalidParam
		rsp.Body.Msg = map[string]string{"errmsg": msg}
		return
	}
	rsp.Body.Msg = map[string]interface{}{"ok": true, "dimensionLevel": 2, "durationSec": 600}
}

type resistReq struct {
	X      int `json:"x"`
	Y      int `json:"y"`
	Energy int `json:"energy"`
}

func (this *DimensionAction) resist(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &resistReq{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	rsp.Body.Code = constant.OK
	role := roleOf(req)
	ok, s := mgr.DTMgr.Resist(role.RId, reqObj.X, reqObj.Y, reqObj.Energy)
	if !ok {
		rsp.Body.Code = constant.InvalidParam
		return
	}
	rsp.Body.Msg = map[string]interface{}{"ok": true, "suppression": s}
}

func (this *DimensionAction) anchor(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &dimXYReq{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	rsp.Body.Code = constant.OK
	role := roleOf(req)
	unionId := union.GetUnionId(role.RId)
	if !mgr.DTMgr.Anchor(unionId, role.RId, reqObj.X, reqObj.Y) {
		rsp.Body.Code = constant.InvalidParam
		return
	}
	rsp.Body.Msg = map[string]interface{}{"ok": true, "durationSec": 1800}
}

func (this *DimensionAction) raise(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &dimXYReq{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	rsp.Body.Code = constant.OK
	role := roleOf(req)
	if !mgr.DTMgr.Raise(role.RId, reqObj.X, reqObj.Y) {
		rsp.Body.Code = constant.InvalidParam
		return
	}
	rsp.Body.Msg = map[string]interface{}{"ok": true, "dimensionLevel": 4}
}

func (this *DimensionAction) tileInfo(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &dimXYReq{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	rsp.Body.Code = constant.OK
	t := mgr.DTMgr.Get(reqObj.X, reqObj.Y)
	rsp.Body.Msg = map[string]interface{}{
		"dimensionLevel": t.DimensionLevel,
		"yieldMult":      mgr.DTMgr.YieldMult(reqObj.X, reqObj.Y),
		"marchMult":      mgr.DTMgr.MarchMult(reqObj.X, reqObj.Y),
		"visionAdd":      mgr.DTMgr.VisionAdd(reqObj.X, reqObj.Y),
		"anchored":       t.IsAnchored(time.Now()),
	}
}
