package controller

import (
	"time"

	"github.com/goinggo/mapstructure"
	"slgserver/constant"
	"slgserver/middleware"
	"slgserver/net"
	"slgserver/server/slgserver/logic/city"
	"slgserver/server/slgserver/logic/mgr"
	"slgserver/server/slgserver/model"
	"slgserver/server/slgserver/proto"
)

var DefaultCity = City{}

type City struct {
}

func (this *City) InitRouter(r *net.Router) {
	g := r.Group("city").Use(middleware.ElapsedTime(), middleware.Log(),
		middleware.CheckLogin(), middleware.CheckRole())

	g.AddRouter("facilities", this.facilities)
	g.AddRouter("upFacility", this.upFacility)
	g.AddRouter("queue", this.queue)
}

// facilities 拉取城池设施 + 队列权威快照（同时结算到期升级）
func (this *City) facilities(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &proto.FacilitiesReq{}
	rspObj := &proto.FacilitiesRsp{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	rsp.Body.Msg = rspObj
	rspObj.CityId = reqObj.CityId
	rsp.Body.Code = constant.OK

	r, _ := req.Conn.GetProperty("role")
	c, ok := mgr.RCMgr.Get(reqObj.CityId)
	if ok == false {
		rsp.Body.Code = constant.CityNotExist
		return
	}

	role := r.(*model.Role)
	if c.RId != role.RId {
		rsp.Body.Code = constant.CityNotMe
		return
	}

	if _, ok := mgr.RFMgr.Get(reqObj.CityId); ok == false {
		rsp.Body.Code = constant.CityNotExist
		return
	}

	now := time.Now().Unix()
	facs, ok := city.Default.BuildFacilities(reqObj.CityId)
	if !ok {
		rsp.Body.Code = constant.CityNotExist
		return
	}
	rspObj.Facilities = facs
	rspObj.Queue = city.Default.BuildQueue(role.RId, now)
	rspObj.ServerTime = now
}

// queue 仅拉取队列进度
func (this *City) queue(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &proto.CityQueueReq{}
	rspObj := &proto.CityQueueRsp{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	rsp.Body.Msg = rspObj
	rspObj.CityId = reqObj.CityId
	rsp.Body.Code = constant.OK

	role := roleOf(req)
	now := time.Now().Unix()
	rspObj.Queue = city.Default.BuildQueue(role.RId, now)
	rspObj.ServerTime = now
}

// upFacility 发起设施升级：校验 + 扣资源 + 入队，并立即推送队列与设施状态
func (this *City) upFacility(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &proto.UpFacilityReq{}
	rspObj := &proto.UpFacilityRsp{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	rsp.Body.Msg = rspObj
	rspObj.CityId = reqObj.CityId
	rsp.Body.Code = constant.OK

	r, _ := req.Conn.GetProperty("role")
	c, ok := mgr.RCMgr.Get(reqObj.CityId)
	if ok == false {
		rsp.Body.Code = constant.CityNotExist
		return
	}

	role := r.(*model.Role)
	if c.RId != role.RId {
		rsp.Body.Code = constant.CityNotMe
		return
	}

	if _, ok = mgr.RFMgr.Get(reqObj.CityId); ok == false {
		rsp.Body.Code = constant.CityNotExist
		return
	}

	out, errCode := mgr.RFMgr.UpFacility(role.RId, reqObj.CityId, reqObj.FType)
	rsp.Body.Code = errCode
	if errCode != constant.OK {
		return
	}

	now := time.Now().Unix()
	rspObj.Facility = city.FacilityToProto(*out)
	rspObj.Queue = city.Default.BuildQueue(role.RId, now)
	rspObj.ServerTime = now
	if roleRes, ok := mgr.RResMgr.Get(role.RId); ok {
		rspObj.RoleRes = roleRes.ToProto().(proto.RoleRes)
	}

	// 实时推送：队列变化 + 设施状态（其他端/重连也能立即同步）
	city.Default.PushQueue(role.RId, now)
	city.Default.PushFacility(role.RId, reqObj.CityId, rspObj.Facility, now)
}
