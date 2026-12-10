package controller

// ============================================================================
// drama.go —— 短剧系统控制器（贴 slgserver controller 风格）
// 放到 server/slgserver/controller/drama.go
// 客户端消息名：drama.myList / drama.watch / drama.finish
// ============================================================================

import (
	"slgserver/constant"
	"slgserver/middleware"
	"slgserver/net"
	"slgserver/server/slgserver/logic/mgr"
	"slgserver/server/slgserver/model"
	"slgserver/server/slgserver/proto"
	"slgserver/server/slgserver/static_conf/drama"
	"github.com/goinggo/mapstructure"
)

type Drama struct{}

var DefaultDrama = Drama{}

func (this *Drama) InitRouter(r *net.Router) {
	g := r.Group("drama").Use(middleware.ElapsedTime(), middleware.Log(),
		middleware.CheckLogin(), middleware.CheckRole())

	g.AddRouter("myList", this.myList)
	g.AddRouter("watch", this.watch)
	g.AddRouter("finish", this.finish)
}

// myList 我的短剧列表
func (this *Drama) myList(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &proto.MyDramaListReq{}
	rspObj := &proto.MyDramaListRsp{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	rsp.Body.Msg = rspObj

	r, _ := req.Conn.GetProperty("role")
	role := r.(*model.Role)

	progressMap := mgr.DramaMgr.GetDramaList(role.RId)

	rspObj.Dramas = make([]proto.DramaInfo, 0)
	for _, cfg := range drama.Drama.DArr {
		info := proto.DramaInfo{
			DramaId:  cfg.DramaId,
			Title:    cfg.Title,
			Duration: cfg.Duration,
		}

		if p, exist := progressMap[cfg.DramaId]; exist {
			info.IsUnlocked = p.IsUnlocked
			info.IsWatched = p.IsWatched
			// 未看才返回奖励预览
			if p.IsUnlocked && !p.IsWatched {
				info.Reward = &proto.DramaReward{
					SpeedupMin: cfg.SpeedupMin,
					Resources: map[string]int{
						"wood":  cfg.ResWood,
						"grain": cfg.ResGrain,
						"stone": cfg.ResStone,
						"gold":  cfg.ResGold,
					},
					GachaTickets: cfg.GachaTickets,
					DimEnergy:    cfg.DimEnergy,
				}
			}
		}
		rspObj.Dramas = append(rspObj.Dramas, info)
	}
	rsp.Body.Code = constant.OK
}

// watch 开始观看（返回视频地址）
func (this *Drama) watch(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &proto.WatchDramaReq{}
	rspObj := &proto.WatchDramaRsp{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	rsp.Body.Msg = rspObj

	r, _ := req.Conn.GetProperty("role")
	role := r.(*model.Role)

	cfg := drama.Drama.Get(reqObj.DramaId)
	if cfg == nil {
		rsp.Body.Code = constant.DBError
		return
	}

	p, ok := mgr.DramaMgr.GetOrCreate(role.RId, reqObj.DramaId)
	if !ok || !p.IsUnlocked {
		rsp.Body.Code = constant.DBError
		return
	}

	rsp.Body.Code = constant.OK
	rspObj.VideoUrl = cfg.VideoUrl
	rspObj.Duration = cfg.Duration
	rspObj.Reward = proto.DramaReward{
		SpeedupMin: cfg.SpeedupMin,
		Resources: map[string]int{
			"wood":  cfg.ResWood,
			"grain": cfg.ResGrain,
			"stone": cfg.ResStone,
			"gold":  cfg.ResGold,
		},
		GachaTickets: cfg.GachaTickets,
		DimEnergy:    cfg.DimEnergy,
	}
}

// finish 完成观看领奖
func (this *Drama) finish(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &proto.FinishDramaReq{}
	rspObj := &proto.FinishDramaRsp{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	rsp.Body.Msg = rspObj

	r, _ := req.Conn.GetProperty("role")
	role := r.(*model.Role)

	ok, reward, nextId, nextHint, code := mgr.DramaMgr.ClaimWatchReward(
		role.RId, reqObj.DramaId, reqObj.WatchDuration)

	if !ok {
		rsp.Body.Code = code
		return
	}

	rsp.Body.Code = constant.OK
	rspObj.Reward = proto.DramaReward{
		SpeedupMin:   reward.SpeedupMin,
		Resources:    reward.Resources,
		GachaTickets: reward.GachaTickets,
		DimEnergy:    reward.DimEnergy,
	}
	rspObj.IsFirstWatch = true
	rspObj.NextDramaId = nextId
	rspObj.NextHint = nextHint
}
