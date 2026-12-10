package controller

// ============================================================================
// dimension.go —— 维度系统控制器（贴 slgserver controller 风格）
// 放到 server/slgserver/controller/dimension.go
// 客户端消息名：dimension.myDimension / dimension.upgrade
// ============================================================================

import (
	"slgserver/constant"
	"slgserver/middleware"
	"slgserver/net"
	"slgserver/server/slgserver/logic/mgr"
	"slgserver/server/slgserver/model"
	"slgserver/server/slgserver/proto"
	"github.com/goinggo/mapstructure"
)

type Dimension struct{}

var DefaultDimension = Dimension{}

func (this *Dimension) InitRouter(r *net.Router) {
	g := r.Group("dimension").Use(middleware.ElapsedTime(), middleware.Log(),
		middleware.CheckLogin(), middleware.CheckRole())

	g.AddRouter("myDimension", this.myDimension)
	g.AddRouter("upgrade", this.upgrade)
	g.AddRouter("addExp", this.addExp) // 测试用，线上应内部触发
}

// myDimension 我的维度信息
func (this *Dimension) myDimension(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &proto.MyDimensionReq{}
	rspObj := &proto.MyDimensionRsp{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	rsp.Body.Msg = rspObj

	r, _ := req.Conn.GetProperty("role")
	role := r.(*model.Role)

	d, ok := mgr.DMgr.GetOrCreateByRId(role.RId)
	if !ok {
		rsp.Body.Code = constant.DBError
		return
	}
	rsp.Body.Code = constant.OK
	rspObj.Dimension = d.ToProto().(proto.RoleDimension)
}

// upgrade 升维
func (this *Dimension) upgrade(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &proto.UpgradeDimensionReq{}
	rspObj := &proto.UpgradeDimensionRsp{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	rsp.Body.Msg = rspObj

	r, _ := req.Conn.GetProperty("role")
	role := r.(*model.Role)

	ok, newLv, code := mgr.DMgr.TryUpgrade(role.RId)
	if !ok {
		rsp.Body.Code = code
		return
	}

	rsp.Body.Code = constant.OK
	rspObj.NewDimLv = newLv

	// 新倍率
	cfg := proto.GetDimConfig(newLv)
	if cfg != nil {
		rspObj.MultBoost = cfg.MultBoost
	}

	// 升维解锁 stageType=3 的短剧（维度阶跃剧情）
	rspObj.DramaIds = mgr.DramaMgr.OnStageCompleted(role.RId, mgr.StageDimUp, newLv)
}

// addExp 增加维度经验（占领/战斗胜利后由 war 逻辑内部调用，这里暴露测试接口）
func (this *Dimension) addExp(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &struct {
		Exp int `json:"exp"`
	}{}
	rspObj := &struct {
		Ok bool `json:"ok"`
	}{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	rsp.Body.Msg = rspObj

	r, _ := req.Conn.GetProperty("role")
	role := r.(*model.Role)

	mgr.DMgr.AddExp(role.RId, reqObj.Exp)
	rsp.Body.Code = constant.OK
	rspObj.Ok = true
}
