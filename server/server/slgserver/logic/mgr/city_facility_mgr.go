package mgr

import (
	"encoding/json"
	"go.uber.org/zap"
	"slgserver/constant"
	"slgserver/db"
	"slgserver/log"
	"slgserver/server/slgserver/model"
	"slgserver/server/slgserver/static_conf/facility"
	"sync"
	"time"
)

var RFMgr = facilityMgr{
	facilities: make(map[int]*model.CityFacility),
	facilitiesByRId: make(map[int][]*model.CityFacility),
}

type facilityMgr struct {
	mutex sync.RWMutex
	upMutex sync.Mutex // 串行化升级操作（不阻塞读取类接口，避免与 RResMgr 互相调用死锁）
	facilities map[int]*model.CityFacility
	facilitiesByRId map[int][]*model.CityFacility	//key:rid
}

func (this*facilityMgr) Load() {

	err := db.MasterDB.Find(this.facilities)
	if err != nil {
		log.DefaultLog.Error("facilityMgr load city_facility table error")
	}

	for _, cityFacility := range this.facilities {
		rid := cityFacility.RId
		_, ok := this.facilitiesByRId[rid]
		if ok == false {
			this.facilitiesByRId[rid] = make([]*model.CityFacility, 0)
		}
		this.facilitiesByRId[rid] = append(this.facilitiesByRId[rid], cityFacility)
	}

}
func (this*facilityMgr) GetByRId(rid int) ([]*model.CityFacility, bool){
	this.mutex.RLock()
	r, ok := this.facilitiesByRId[rid]
	this.mutex.RUnlock()
	return r, ok
}

func (this*facilityMgr) Get(cid int) (*model.CityFacility, bool){
	this.mutex.RLock()
	r, ok := this.facilities[cid]
	this.mutex.RUnlock()

	if ok {
		return r, true
	}

	r = &model.CityFacility{}
	ok, err := db.MasterDB.Table(r).Where("cityId=?", cid).Get(r)
	if err != nil{
		log.DefaultLog.Warn("db error", zap.Error(err))
	}

	if ok {
		this.mutex.Lock()
		this.facilities[cid] = r
		this.facilitiesByRId[r.RId] = append(this.facilitiesByRId[r.RId], r)
		this.mutex.Unlock()
		return r, true
	}else{
		return nil, false
	}
}

func (this*facilityMgr) GetFacility(cid int, fType int8) (*model.Facility, bool){
	cf, ok := this.Get(cid)
	if ok == false{
		return nil, false
	}

	facilities := cf.Facility()
	for _, v := range facilities {
		if v.Type == fType{
			return &v, true
		}
	}
	return nil, false
}

func (this*facilityMgr) GetFacilityLv(cid int, fType int8) int8{
	f, ok := this.GetFacility(cid, fType)
	if ok {
		return f.GetLevel()
	}else{
		return 0
	}
}

/*
获取城内设施加成
*/
func (this*facilityMgr) GetAdditions(cid int, additionType... int8 ) []int{
	cf, ok := this.Get(cid)
	ret := make([]int, len(additionType))
	if ok == false{
		return ret
	}

	for i, at := range additionType {
		total := 0
		facilities := cf.Facility()
		for _, f := range facilities {
			if f.GetLevel() > 0{
				adds := facility.FConf.GetAdditions(f.Type)
				values := facility.FConf.GetValues(f.Type, f.GetLevel())

				for i, add := range adds {
					if add == at {
						total += values[i]
					}
				}
			}
		}
		ret[i] = total
	}

	return ret
}
/*
如果不存在尝试去创建
*/
func (this*facilityMgr) GetAndTryCreate(cid, rid int) (*model.CityFacility, bool){
	r, ok := this.Get(cid)
	if ok {
		return r, true
	}else{
		if _, ok:= RCMgr.Get(cid); ok {
			//创建
			fs := make([]model.Facility, len(facility.FConf.List))

			for i, v := range facility.FConf.List {
				f := model.Facility{Type: v.Type, PrivateLevel: 0, Name: v.Name}
				fs[i] = f
			}

			sdata, _ := json.Marshal(fs)
			cf := &model.CityFacility{CityId: cid, RId: rid, Facilities: string(sdata)}
			db.MasterDB.Table(cf).Insert(cf)

			this.mutex.Lock()
			this.facilities[cid] = cf
			this.facilitiesByRId[rid] = append(this.facilitiesByRId[rid], cf)
			this.mutex.Unlock()

			return cf, true
		}else{
			log.DefaultLog.Warn("cid not found", zap.Int("cid", cid))
			return nil, false
		}
	}
}

// Settle 结算指定城池的设施：把到期的升级推进到下一级并持久化。
// 返回最新设施快照与是否有状态变化。
func (this *facilityMgr) Settle(cid int) ([]model.Facility, bool) {
	if _, ok := this.Get(cid); !ok {
		return nil, false
	}
	this.mutex.Lock()
	cf, ok := this.facilities[cid]
	if !ok {
		this.mutex.Unlock()
		return nil, false
	}
	facs := cf.Facility()
	changed := false
	for i := range facs {
		oldLv, oldUp := facs[i].PrivateLevel, facs[i].UpTime
		facs[i].GetLevel()
		if facs[i].PrivateLevel != oldLv || facs[i].UpTime != oldUp {
			changed = true
		}
	}
	if changed {
		if b, err := json.Marshal(facs); err == nil {
			cf.Facilities = string(b)
			cf.SyncExecute()
		}
	}
	this.mutex.Unlock()
	return facs, changed
}

// Snapshot 获取城池设施最新快照（会先结算到期升级）
func (this *facilityMgr) Snapshot(cid int) ([]model.Facility, bool) {
	return this.Settle(cid)
}

func (this *facilityMgr) UpFacility(rid, cid int, fType int8) (*model.Facility, int) {
	this.upMutex.Lock()
	defer this.upMutex.Unlock()

	this.mutex.RLock()
	cf, ok := this.facilities[cid]
	this.mutex.RUnlock()
	if ok == false {
		if c, loaded := this.Get(cid); loaded {
			cf, ok = c, true
		}
	}
	if ok == false {
		log.DefaultLog.Warn("UpFacility cityId not found",
			zap.Int("cityId", cid),
			zap.Int("type", int(fType)))
		return nil, constant.CityNotExist
	}

	facs := cf.Facility()
	var target *model.Facility
	for i := range facs {
		if facs[i].Type == fType {
			target = &facs[i]
			break
		}
	}
	if target == nil {
		log.DefaultLog.Warn("UpFacility error not found type",
			zap.Int("cityId", cid),
			zap.Int("type", int(fType)))
		return nil, constant.UpError
	}

	maxLevel := facility.FConf.MaxLevel(fType)
	if target.CanLV() == false {
		//正在升级中了
		log.DefaultLog.Warn("UpFacility error because already in up",
			zap.Int("curLevel", int(target.GetLevel())),
			zap.Int("maxLevel", int(maxLevel)),
			zap.Int("cityId", cid),
			zap.Int("type", int(fType)))
		return nil, constant.UpError
	}
	curLevel := target.GetLevel()
	if curLevel >= maxLevel {
		log.DefaultLog.Warn("UpFacility error",
			zap.Int("curLevel", int(curLevel)),
			zap.Int("maxLevel", int(maxLevel)),
			zap.Int("cityId", cid),
			zap.Int("type", int(fType)))
		return nil, constant.UpError
	}

	need, okNeed := facility.FConf.Need(fType, curLevel+1)
	if okNeed == false {
		log.DefaultLog.Warn("UpFacility Need config error",
			zap.Int("curLevel", int(curLevel)),
			zap.Int("cityId", cid),
			zap.Int("type", int(fType)))
		return nil, constant.UpError
	}

	code := RResMgr.TryUseNeed(rid, *need)
	if code != constant.OK {
		log.DefaultLog.Warn("UpFacility Need Res Not Enough",
			zap.Int("curLevel", int(curLevel)),
			zap.Int("cityId", cid),
			zap.Int("type", int(fType)))
		return nil, code
	}

	now := time.Now().Unix()
	cost := facility.FConf.CostTime(fType, curLevel+1)
	if cost < 1 {
		cost = 1
	}
	target.UpTime = now
	b, err := json.Marshal(facs)
	if err != nil {
		return nil, constant.UpError
	}
	this.mutex.Lock()
	cf.Facilities = string(b)
	this.mutex.Unlock()
	cf.SyncExecute()

	// 入队：由 tick 调度器推进完成并推送，客户端不再依赖被动读触发
	CityQueueMgr.Enqueue(rid, cid, model.CityQueueKindFacilityUp,
		int16(fType), int16(curLevel+1), now, now+int64(cost))

	out := *target
	return &out, constant.OK
}


func (this*facilityMgr) GetYield(rid int)model.Yield{
	cfs, ok := this.GetByRId(rid)
	var y model.Yield
	if ok {
		for _, cf := range cfs {
			for _, f := range cf.Facility() {
				if f.GetLevel() > 0{
					values := facility.FConf.GetValues(f.Type, f.GetLevel())
					additions := facility.FConf.GetAdditions(f.Type)
					for i, aType := range additions {
						if aType == facility.TypeWood {
							y.Wood += values[i]
						}else if aType == facility.TypeGrain {
							y.Grain += values[i]
						}else if aType == facility.TypeIron {
							y.Iron += values[i]
						}else if aType == facility.TypeStone {
							y.Stone += values[i]
						}else if aType == facility.TypeTax {
							y.Gold += values[i]
						}
					}
				}
			}
		}
	}
	return y
}

func (this*facilityMgr) GetDepotCapacity(rid int)int{
	cfs, ok := this.GetByRId(rid)
	limit := 0
	if ok {
		for _, cf := range cfs {
			for _, f := range cf.Facility() {
				if f.GetLevel() > 0{
					values := facility.FConf.GetValues(f.Type, f.GetLevel())
					additions := facility.FConf.GetAdditions(f.Type)
					for i, aType := range additions {
						if aType == facility.TypeWarehouseLimit {
							limit += values[i]
						}
					}
				}
			}
		}
	}
	return limit
}

func (this*facilityMgr) GetCost(cid int) int8{
	cf, ok := this.Get(cid)
	limit := 0
	if ok {
		for _, f := range cf.Facility() {
			if f.GetLevel() > 0{
				values := facility.FConf.GetValues(f.Type, f.GetLevel())
				additions := facility.FConf.GetAdditions(f.Type)
				for i, aType := range additions {
					if aType == facility.TypeCost {
						limit += values[i]
					}
				}
			}
		}
	}
	return int8(limit)
}

func (this*facilityMgr) GetMaxDurable(cid int) int{
	cf, ok := this.Get(cid)
	limit := 0
	if ok {
		for _, f := range cf.Facility() {
			if f.GetLevel() > 0{
				values := facility.FConf.GetValues(f.Type, f.GetLevel())
				additions := facility.FConf.GetAdditions(f.Type)
				for i, aType := range additions {
					if aType == facility.TypeDurable {
						limit += values[i]
					}
				}
			}
		}
	}
	return limit
}

func (this*facilityMgr) GetCityLV(cid int) int8{
	return this.GetFacilityLv(cid, facility.Main)
}



