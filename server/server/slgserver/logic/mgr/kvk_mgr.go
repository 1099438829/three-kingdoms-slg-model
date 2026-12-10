package mgr

// ============================================================================
// kvk_mgr.go —— 基准 1.4 KVK 赛季框架
// 8国匹配 / 失落之地 / 中央维度奇点 / 赛季重置 / 维度碎片跨赛季保留
// ============================================================================

import (
	"encoding/json"
	"time"

	"go.uber.org/zap"
	"slgserver/db"
	"slgserver/log"
	"slgserver/server/slgserver/model"
)

type kvkMgr struct{}

var KvkMgr = &kvkMgr{}

// Match8 开启赛季：8国匹配（demo 以8个联盟ID占位，生产接跨服匹配）
func (this *kvkMgr) Match8(seasonNo int, unionIds []int) bool {
	if len(unionIds) != 8 {
		return false
	}
	s := &model.KvkSeason{}
	has, _ := db.MasterDB.Table(s).Where("season_no=?", seasonNo).Get(s)
	if has {
		return false
	}
	nations, _ := jsonMarshal(unionIds)
	s = &model.KvkSeason{
		SeasonNo: seasonNo, Phase: "prep", Nations: nations,
		StartAt: time.Now(), EndAt: time.Now().AddDate(0, 0, 90),
	}
	if _, err := db.MasterDB.Table(s).Insert(s); err != nil {
		log.DefaultLog.Warn("kvk insert error", zap.Error(err))
		return false
	}
	for _, uid := range unionIds {
		SMgr.OnAllianceEvent(uid, "kvk_match8")
	}
	return true
}

// CaptureSingularity 中央奇点占领 → 联盟级 storylet 118
func (this *kvkMgr) CaptureSingularity(unionId int) {
	s := &model.KvkSeason{}
	has, _ := db.MasterDB.Table(s).Where("phase=?", "kvk").Desc("id").Get(s)
	if has {
		s.SingularityUnionId = unionId
		db.MasterDB.Table(s).ID(s.Id).Cols("singularity_union_id").Update(s)
	}
	SMgr.OnAllianceEvent(unionId, "singularity_first")
}

// CaptureLostLand 失落之地首占 → storylet 219
func (this *kvkMgr) CaptureLostLand(rid, unionId int) {
	SMgr.OnEvent(rid, EvtTileCapture, "lost_land_first")
}

// AddShards 维度碎片累加（lifetime 跨赛季不清零）
func (this *kvkMgr) AddShards(rid, n int) {
	sh := &model.DimensionShard{}
	has, _ := db.MasterDB.Table(sh).Where("rid=?", rid).Get(sh)
	if !has {
		sh = &model.DimensionShard{RId: rid}
		db.MasterDB.Table(sh).Insert(sh)
	}
	sh.Shards += n
	sh.Lifetime += n
	sh.UpdatedAt = time.Now()
	db.MasterDB.Table(sh).ID(sh.RId).Cols("shards", "lifetime", "updated_at").Update(sh)
}

// SeasonEnd 赛季重置：科技/领地/排行重置；碎片保留（红线）
func (this *kvkMgr) SeasonEnd(seasonNo int) {
	s := &model.KvkSeason{}
	has, _ := db.MasterDB.Table(s).Where("season_no=?", seasonNo).Get(s)
	if !has {
		return
	}
	s.Phase = "end"
	db.MasterDB.Table(s).ID(s.Id).Cols("phase").Update(s)
	// 碎片不清零：仅提示 storylet 221；shards 余额保留，lifetime 累加不变
	for _, rid := range allRIds() {
		SMgr.OnEvent(rid, EvtTimeElapsed, "season_end")
	}
}

func allRIds() []int {
	roles := make([]model.Role, 0)
	db.MasterDB.Table(&model.Role{}).Cols("rid").Find(&roles)
	out := make([]int, 0, len(roles))
	for _, r := range roles {
		out = append(out, r.RId)
	}
	return out
}

func jsonMarshal(v interface{}) (string, error) {
	b, err := json.Marshal(v)
	return string(b), err
}
