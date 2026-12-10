package model

// ============================================================================
// kvk.go —— KVK 赛季 + 维度碎片（跨赛季保留）模型
// ============================================================================

import (
	"fmt"
	"time"
)

// KvkSeason 赛季（8国匹配/奇点归属）
type KvkSeason struct {
	Id                 int64     `xorm:"id pk autoincr"`
	SeasonNo           int       `xorm:"season_no"`
	Phase              string    `xorm:"phase"`
	Nations            string    `xorm:"nations"`
	SingularityUnionId int       `xorm:"singularity_union_id"`
	StartAt            time.Time `xorm:"start_at"`
	EndAt              time.Time `xorm:"end_at"`
}

func (this *KvkSeason) TableName() string {
	return "tb_kvk_season" + fmt.Sprintf("_%d", ServerId)
}

// DimensionShard 维度碎片（lifetime 跨赛季不清零 · 红线资产）
type DimensionShard struct {
	RId       int       `xorm:"rid pk"`
	Shards    int       `xorm:"shards"`
	Lifetime  int       `xorm:"lifetime"`
	UpdatedAt time.Time `xorm:"updated_at"`
}

func (this *DimensionShard) TableName() string {
	return "tb_dimension_shard" + fmt.Sprintf("_%d", ServerId)
}
