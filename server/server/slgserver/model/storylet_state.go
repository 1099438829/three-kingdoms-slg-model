package model

// ============================================================================
// storylet_state.go —— 叙事状态机数据模型（player_storylet_state）
// 放到 server/slgserver/model/storylet_state.go
//
// 职责：记录每个玩家/联盟的 storylet_id → status，保证幂等与跨赛季持久化。
// 风格：与 general.go / role_attribute.go 一致（xorm 分表 + 异步 DB 队列）。
// ============================================================================

import (
	"fmt"
	"go.uber.org/zap"
	"slgserver/db"
	"slgserver/log"
	"time"
)

// 状态常量
const (
	StoryletUntriggered = 0 // 未触发
	StoryletTriggered   = 1 // 已触发（对话已推送，目标待完成）
	StoryletCompleted   = 2 // 已完成（目标达成，奖励已发）
	StoryletSkipped     = 3 // 已跳过演出（仍发奖）
)

// 异步 DB 写入队列
var dbStoryletStateMgr *storyletStateDBMgr

func init() {
	dbStoryletStateMgr = &storyletStateDBMgr{states: make(chan *PlayerStoryletState, 200)}
	go dbStoryletStateMgr.running()
}

type storyletStateDBMgr struct {
	states chan *PlayerStoryletState
}

func (this *storyletStateDBMgr) running() {
	for true {
		select {
		case s := <-this.states:
			if s.Id > 0 && s.RId > 0 {
				_, err := db.MasterDB.Table(s).ID(s.Id).Cols(
					"status", "triggered_at", "completed_at").Update(s)
				if err != nil {
					log.DefaultLog.Warn("db error", zap.Error(err))
				}
			} else {
				log.DefaultLog.Warn("update storylet state fail, because id <= 0")
			}
		}
	}
}

func (this *storyletStateDBMgr) push(s *PlayerStoryletState) {
	this.states <- s
}

// PlayerStoryletState 玩家故事片段状态（按服分表）
type PlayerStoryletState struct {
	Id          int       `xorm:"id pk autoincr"`
	RId         int       `xorm:"rid"`
	SeasonId    int       `xorm:"season_id"`
	StoryletId  int       `xorm:"storylet_id"`
	Status      int       `xorm:"status"`
	TriggeredAt time.Time `xorm:"triggered_at"`
	CompletedAt time.Time `xorm:"completed_at"`
}

func (this *PlayerStoryletState) TableName() string {
	return "tb_storylet_state" + fmt.Sprintf("_%d", ServerId)
}

// MarkTriggered 标记已触发
func (this *PlayerStoryletState) MarkTriggered() {
	this.Status = StoryletTriggered
	this.TriggeredAt = time.Now()
}

// MarkCompleted 标记已完成
func (this *PlayerStoryletState) MarkCompleted() {
	this.Status = StoryletCompleted
	this.CompletedAt = time.Now()
}

// MarkSkipped 标记跳过演出（仍发奖）
func (this *PlayerStoryletState) MarkSkipped() {
	this.Status = StoryletSkipped
	this.CompletedAt = time.Now()
}

// SyncExecute 异步落库
func (this *PlayerStoryletState) SyncExecute() {
	dbStoryletStateMgr.push(this)
}
