package controller

// ============================================================================
// storylet.go —— Storylet 系统控制器（贴 slgserver controller 风格）
// 放到 server/slgserver/controller/storylet.go
// 客户端消息名：storylet.myProgress / storylet.complete / storylet.skipPerform
//
// 注意：无"观看"入口。complete 由客户端执行 objective_action 后回报，
//       奖励绑定任务链完成，而非"看完"。
// ============================================================================

import (
	"github.com/goinggo/mapstructure"
	"slgserver/constant"
	"slgserver/middleware"
	"slgserver/net"
	"slgserver/server/slgserver/logic/mgr"
	"slgserver/server/slgserver/model"
	"slgserver/server/slgserver/proto"
)

type Storylet struct{}

var DefaultStorylet = Storylet{}

func (this *Storylet) InitRouter(r *net.Router) {
	g := r.Group("storylet").Use(middleware.ElapsedTime(), middleware.Log(),
		middleware.CheckLogin(), middleware.CheckRole())

	g.AddRouter("myProgress", this.myProgress)
	g.AddRouter("complete", this.complete)
	g.AddRouter("skipPerform", this.skipPerform)
}

// myProgress 我的故事片段进度
func (this *Storylet) myProgress(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &proto.MyStoryletReq{}
	rspObj := &proto.MyStoryletRsp{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	rsp.Body.Msg = rspObj

	r, _ := req.Conn.GetProperty("role")
	role := r.(*model.Role)

	rspObj.Progress = mgr.SMgr.GetProgress(role.RId)
	rsp.Body.Code = constant.OK
}

// complete 完成当前故事片段目标（客户端执行 objective_action 后回报）
func (this *Storylet) complete(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &proto.CompleteStoryletReq{}
	rspObj := &proto.CompleteStoryletRsp{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	rsp.Body.Msg = rspObj

	r, _ := req.Conn.GetProperty("role")
	role := r.(*model.Role)

	ok, reward, next, chainDone, code := mgr.SMgr.Complete(role.RId, reqObj.StoryletId)
	if !ok {
		rsp.Body.Code = code
		return
	}

	rsp.Body.Code = constant.OK
	rspObj.Reward = reward
	rspObj.NextStorylet = next
	rspObj.ChainDone = chainDone
}

// skipPerform 跳过演出（仍发奖）
func (this *Storylet) skipPerform(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &proto.SkipPerformReq{}
	rspObj := &proto.SkipPerformRsp{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	rsp.Body.Msg = rspObj

	r, _ := req.Conn.GetProperty("role")
	role := r.(*model.Role)

	rspObj.Skipped = mgr.SMgr.SkipPerform(role.RId, reqObj.StoryletId)
	rsp.Body.Code = constant.OK
}
