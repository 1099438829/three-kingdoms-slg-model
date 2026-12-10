package controller

// ============================================================================
// economy.go —— 钱包/广告/支付 WS 控制器
// 位置：server/slgserver/controller/economy.go
// 消息名：wallet.my / ad.list / ad.watch / pay.list / pay.create / pay.query
// ============================================================================

import (
	"github.com/goinggo/mapstructure"
	"slgserver/config"
	"slgserver/constant"
	"slgserver/middleware"
	"slgserver/net"
	"slgserver/server/slgserver/logic/mgr"
	"slgserver/server/slgserver/model"
	"slgserver/server/slgserver/proto"
)

type Economy struct{}

var DefaultEconomy = Economy{}

func (this *Economy) InitRouter(r *net.Router) {
	w := r.Group("wallet").Use(middleware.ElapsedTime(), middleware.Log(),
		middleware.CheckLogin(), middleware.CheckRole())
	w.AddRouter("my", this.myWallet)

	a := r.Group("ad").Use(middleware.ElapsedTime(), middleware.Log(),
		middleware.CheckLogin(), middleware.CheckRole())
	a.AddRouter("list", this.adList)
	a.AddRouter("watch", this.adWatch)

	p := r.Group("pay").Use(middleware.ElapsedTime(), middleware.Log(),
		middleware.CheckLogin(), middleware.CheckRole())
	p.AddRouter("list", this.payList)
	p.AddRouter("create", this.payCreate)
	p.AddRouter("query", this.payQuery)
}

func roleOf(req *net.WsMsgReq) *model.Role {
	r, _ := req.Conn.GetProperty("role")
	return r.(*model.Role)
}

func (this *Economy) myWallet(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	rsp.Body.Code = constant.OK
	role := roleOf(req)
	w, ok := mgr.WalletMgr.GetOrCreate(role.RId)
	if !ok {
		rsp.Body.Code = constant.DBError
		return
	}
	rsp.Body.Msg = w.ToProto()
}

func (this *Economy) adList(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	rspObj := &proto.AdListRsp{}
	rsp.Body.Msg = rspObj
	rsp.Body.Code = constant.OK
	role := roleOf(req)
	rspObj.Placements = mgr.AdMgr.List(role.RId)
}

func (this *Economy) adWatch(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &proto.AdWatchReq{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	rsp.Body.Code = constant.OK
	role := roleOf(req)

	out, err := mgr.AdMgr.Claim(role.RId, reqObj.Placement, reqObj.Token)
	if err != nil {
		rsp.Body.Code = constant.InvalidParam
		rsp.Body.Msg = map[string]string{"errmsg": err.Error()}
		return
	}
	rsp.Body.Msg = out
}

func (this *Economy) payList(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	rspObj := &proto.PayListRsp{}
	rsp.Body.Msg = rspObj
	rsp.Body.Code = constant.OK
	role := roleOf(req)
	rspObj.Products = mgr.PayMgr.Products(role.RId)
}

func (this *Economy) payCreate(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &proto.PayCreateReq{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	rsp.Body.Code = constant.OK
	role := roleOf(req)

	serverId := config.File.MustInt("logic", "server_id", 1)
	out, err := mgr.PayMgr.CreateOrder(role.RId, serverId, reqObj.ProductId, reqObj.Channel)
	if err != nil {
		rsp.Body.Code = constant.InvalidParam
		rsp.Body.Msg = map[string]string{"errmsg": err.Error()}
		return
	}
	rsp.Body.Msg = out
}

func (this *Economy) payQuery(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &proto.PayQueryReq{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	rsp.Body.Code = constant.OK
	role := roleOf(req)

	out, err := mgr.PayMgr.Query(role.RId, reqObj.OrderNo)
	if err != nil {
		rsp.Body.Code = constant.InvalidParam
		rsp.Body.Msg = map[string]string{"errmsg": err.Error()}
		return
	}
	rsp.Body.Msg = out
}
