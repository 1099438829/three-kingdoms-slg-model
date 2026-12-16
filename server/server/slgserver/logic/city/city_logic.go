package city

// ============================================================================
// city_logic.go —— 城内建造/升级实时逻辑（服务端权威推进 + WebSocket 推送）
// 位置：server/slgserver/logic/city/city_logic.go
//
// 流程：
//   1. upFacility 请求通过后，RFMgr.UpFacility 写 UpTime 并把任务放入 CityQueueMgr；
//   2. Tick(now) 每秒执行：
//      - 到期任务：RFMgr.Settle 推进等级并落库 → 推送 city.facility.update + city.queue.push；
//      - 进行中任务：推送 city.queue.push（含 progress / serverTime），客户端局部刷新进度；
//   3. 推送只发给在线角色（ConnMgr.PushByRoleId 离线返回 false，不做额外存储）。
// ============================================================================

import (
	"slgserver/net"
	"slgserver/server/slgserver/logic/mgr"
	"slgserver/server/slgserver/model"
	"slgserver/server/slgserver/proto"
	"slgserver/server/slgserver/static_conf/facility"
)

type CityLogic struct{}

var Default = &CityLogic{}

// ---------- 快照构造 ----------

// FacilityToProto 模型设施 → 协议设施（补齐 EndTime/Cost 便于客户端本地倒计时）
func FacilityToProto(f model.Facility) proto.Facility {
	p := proto.Facility{
		Name:   f.Name,
		Level:  f.GetLevel(),
		Type:   f.Type,
		UpTime: f.UpTime,
	}
	if p.UpTime > 0 {
		p.Cost = facility.FConf.CostTime(f.Type, p.Level+1)
		if p.Cost < 1 {
			p.Cost = 1
		}
		p.EndTime = p.UpTime + int64(p.Cost)
	}
	return p
}

// BuildFacilities 结算并返回城池设施快照
func (this *CityLogic) BuildFacilities(cid int) ([]proto.Facility, bool) {
	facs, ok := mgr.RFMgr.Snapshot(cid)
	if !ok {
		return nil, false
	}
	out := make([]proto.Facility, len(facs))
	for i, f := range facs {
		out[i] = FacilityToProto(f)
	}
	return out, true
}

// BuildQueue 构造角色队列协议项（只保留未到期或刚到期未结算的进行中任务）
func (this *CityLogic) BuildQueue(rid int, now int64) []proto.CityQueueItem {
	jobs := mgr.CityQueueMgr.ActiveByRole(rid)
	out := make([]proto.CityQueueItem, 0, len(jobs))
	for _, j := range jobs {
		out = append(out, QueueToProto(j, now))
	}
	return out
}

func QueueToProto(j *model.CityQueue, now int64) proto.CityQueueItem {
	return proto.CityQueueItem{
		Id:       j.Id,
		CityId:   j.CityId,
		Kind:     j.Kind,
		TargetId: j.TargetId,
		TargetLv: j.TargetLv,
		StartAt:  j.StartAt,
		EndAt:    j.EndAt,
		Progress: mgr.QueueProgress(j, now),
	}
}

// ---------- 推送 ----------

// PushQueue 向在线角色推送队列进度
func (this *CityLogic) PushQueue(rid int, now int64) {
	if rid <= 0 {
		return
	}
	items := this.BuildQueue(rid, now)
	net.ConnMgr.PushByRoleId(rid, "city.queue.push", &proto.CityQueuePush{
		Queue:      items,
		ServerTime: now,
	})
}

// PushFacility 推送设施等级变化
func (this *CityLogic) PushFacility(rid, cid int, fac proto.Facility, now int64) {
	if rid <= 0 {
		return
	}
	facs, _ := this.BuildFacilities(cid)
	net.ConnMgr.PushByRoleId(rid, "city.facility.update", &proto.CityFacilityUpdatePush{
		CityId:     cid,
		Facility:   fac,
		Facilities: facs,
		ServerTime: now,
	})
}

// ---------- Tick 推进 ----------

// Tick 每秒推进：先结算到期任务，再向有进行中任务的角色推送进度
func (this *CityLogic) Tick(now int64) {
	// 1) 到期任务：推进等级 + 推送完成
	due := mgr.CityQueueMgr.DueJobs(now)
	for _, job := range due {
		if job.Kind != model.CityQueueKindFacilityUp {
			mgr.CityQueueMgr.Complete(job.Id)
			continue
		}
		facs, _ := mgr.RFMgr.Settle(job.CityId)
		mgr.CityQueueMgr.Complete(job.Id)

		var facProto proto.Facility
		for _, f := range facs {
			if int16(f.Type) == job.TargetId {
				facProto = FacilityToProto(f)
				break
			}
		}
		this.PushFacility(job.RId, job.CityId, facProto, now)
		this.PushQueue(job.RId, now)
	}

	// 2) 进行中任务：实时推送进度（只推在线角色）
	for _, rid := range mgr.CityQueueMgr.ActiveRoles() {
		this.PushQueue(rid, now)
	}
}
