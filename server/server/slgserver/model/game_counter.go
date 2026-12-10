package model

// ============================================================================
// game_counter.go —— 通用计数器 + 联盟叙事目标
// 位置：server/slgserver/model/game_counter.go
// 用途：野怪击杀数/广告日次数/首充标记/联盟级 storylet 目标进度。
// ============================================================================

import (
	"fmt"
	"time"
)

// GameCounter 通用计数（rid=0 表示全局；scope 区分用途）
// key 例：kill_total / kill_day:2026-11-19 / ad:speedup:2026-11-19 / first_pay
type GameCounter struct {
	Id        int64     `xorm:"id pk autoincr"`
	RId       int       `xorm:"rid"`
	Scope     string    `xorm:"scope varchar(64)"`
	Val       int       `xorm:"val"`
	UpdatedAt time.Time `xorm:"updated_at"`
}

func (this *GameCounter) TableName() string {
	return "tb_game_counter" + fmt.Sprintf("_%d", ServerId)
}

// AllianceObjective 联盟叙事目标进度（scope=alliance 的 storylet）
type AllianceObjective struct {
	Id         int64     `xorm:"id pk autoincr"`
	UnionId    int       `xorm:"union_id"`
	StoryletId int       `xorm:"storylet_id"`
	Progress   int       `xorm:"progress"`    // 当前进度（如已互联塔数）
	Status     int       `xorm:"status"`      // 0进行中 1已完成已发奖
	UpdatedAt  time.Time `xorm:"updated_at"`
}

func (this *AllianceObjective) TableName() string {
	return "tb_alliance_objective" + fmt.Sprintf("_%d", ServerId)
}
