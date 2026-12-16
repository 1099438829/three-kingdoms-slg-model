package mgr

// ============================================================================
// city_queue_mgr.go —— 城内建造/升级队列管理器
// 位置：server/slgserver/logic/mgr/city_queue_mgr.go
//
// 主流 SLG 服务端常见做法：
//   1. 队列状态落库（Sync2 自动建表），启动时恢复进行中的任务；
//   2. 内存按角色 / 城池建索引，tick 时 O(活跃任务数) 扫描到期与进度；
//   3. 只做状态管理，不直接推送（推送在 logic/city 层，保持 mgr 无网络依赖）；
//   4. 同一城池同一目标只允许一个进行中任务，重复入队自动取消旧任务。
// ============================================================================

import (
	"sync"
	"time"

	"go.uber.org/zap"
	"slgserver/db"
	"slgserver/log"
	"slgserver/server/slgserver/model"
)

type cityQueueMgr struct {
	mutex sync.RWMutex
	jobs  map[int]*model.CityQueue   // key: job id
	byRId map[int][]*model.CityQueue // key: rid
	byCId map[int][]*model.CityQueue // key: cityId
}

var CityQueueMgr = &cityQueueMgr{
	jobs:  make(map[int]*model.CityQueue),
	byRId: make(map[int][]*model.CityQueue),
	byCId: make(map[int][]*model.CityQueue),
}

// Load 建表并恢复未完成任务
func (this *cityQueueMgr) Load() {
	if err := db.MasterDB.Sync2(new(model.CityQueue)); err != nil {
		log.DefaultLog.Warn("cityQueueMgr sync table error", zap.Error(err))
	}
	rows := make([]*model.CityQueue, 0)
	if err := db.MasterDB.Where("status = ?", model.CityQueueStatusRunning).Find(&rows); err != nil {
		log.DefaultLog.Warn("cityQueueMgr load queue error", zap.Error(err))
		return
	}
	this.mutex.Lock()
	defer this.mutex.Unlock()
	for _, j := range rows {
		this.addLocked(j)
	}
}

func (this *cityQueueMgr) addLocked(j *model.CityQueue) {
	this.jobs[j.Id] = j
	this.byRId[j.RId] = append(this.byRId[j.RId], j)
	this.byCId[j.CityId] = append(this.byCId[j.CityId], j)
}

func (this *cityQueueMgr) removeLocked(j *model.CityQueue) {
	delete(this.jobs, j.Id)
	this.byRId[j.RId] = removeQueueJob(this.byRId[j.RId], j.Id)
	this.byCId[j.CityId] = removeQueueJob(this.byCId[j.CityId], j.Id)
}

func removeQueueJob(list []*model.CityQueue, id int) []*model.CityQueue {
	for i, v := range list {
		if v.Id == id {
			return append(list[:i], list[i+1:]...)
		}
	}
	return list
}

// Enqueue 创建一条进行中的队列任务；同城同目标旧任务自动取消
func (this *cityQueueMgr) Enqueue(rid, cid int, kind int8, targetId, targetLv int16, startAt, endAt int64) *model.CityQueue {
	if endAt <= startAt {
		endAt = startAt + 1
	}
	job := &model.CityQueue{
		RId: rid, CityId: cid, Kind: kind,
		TargetId: targetId, TargetLv: targetLv,
		StartAt: startAt, EndAt: endAt,
		Status: model.CityQueueStatusRunning,
	}

	this.mutex.Lock()
	// 取消同城同目标的旧任务
	var stale []*model.CityQueue
	for _, j := range this.byCId[cid] {
		if j.Kind == kind && j.TargetId == targetId {
			stale = append(stale, j)
		}
	}
	for _, j := range stale {
		this.removeLocked(j)
		j.Status = model.CityQueueStatusCancel
	}
	this.mutex.Unlock()

	for _, j := range stale {
		db.MasterDB.Table(j).ID(j.Id).Cols("status").Update(j)
	}

	if _, err := db.MasterDB.Table(job).Insert(job); err != nil {
		log.DefaultLog.Warn("cityQueueMgr insert job error", zap.Error(err))
	}

	this.mutex.Lock()
	this.addLocked(job)
	this.mutex.Unlock()
	return job
}

// Complete 标记任务完成并从内存移除
func (this *cityQueueMgr) Complete(id int) {
	this.mutex.Lock()
	j, ok := this.jobs[id]
	if ok {
		this.removeLocked(j)
		j.Status = model.CityQueueStatusDone
	}
	this.mutex.Unlock()
	if ok {
		db.MasterDB.Table(j).ID(j.Id).Cols("status").Update(j)
	}
}

// ActiveByRole 角色进行中的队列任务
func (this *cityQueueMgr) ActiveByRole(rid int) []*model.CityQueue {
	this.mutex.RLock()
	defer this.mutex.RUnlock()
	src := this.byRId[rid]
	if len(src) == 0 {
		return nil
	}
	out := make([]*model.CityQueue, len(src))
	copy(out, src)
	return out
}

// ActiveByCity 城池进行中的队列任务
func (this *cityQueueMgr) ActiveByCity(cid int) []*model.CityQueue {
	this.mutex.RLock()
	defer this.mutex.RUnlock()
	src := this.byCId[cid]
	if len(src) == 0 {
		return nil
	}
	out := make([]*model.CityQueue, len(src))
	copy(out, src)
	return out
}

// ActiveRoles 当前有进行中任务的角色 id 列表
func (this *cityQueueMgr) ActiveRoles() []int {
	this.mutex.RLock()
	defer this.mutex.RUnlock()
	out := make([]int, 0, len(this.byRId))
	for rid, list := range this.byRId {
		if len(list) > 0 {
			out = append(out, rid)
		}
	}
	return out
}

// DueJobs 取出所有已到期的任务
func (this *cityQueueMgr) DueJobs(now int64) []*model.CityQueue {
	this.mutex.RLock()
	defer this.mutex.RUnlock()
	out := make([]*model.CityQueue, 0)
	for _, j := range this.jobs {
		if j.EndAt <= now {
			out = append(out, j)
		}
	}
	return out
}

// Progress 任务进度 0~1
func QueueProgress(j *model.CityQueue, now int64) float64 {
	if j == nil {
		return 0
	}
	total := j.EndAt - j.StartAt
	if total <= 0 {
		return 1
	}
	p := float64(now-j.StartAt) / float64(total)
	if p < 0 {
		return 0
	}
	if p > 1 {
		return 1
	}
	return p
}

// NowSec 便于测试注入的当前时间（秒）
func NowSec() int64 { return time.Now().Unix() }
