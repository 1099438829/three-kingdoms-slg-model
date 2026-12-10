package model

// ============================================================================
// drama.go —— 短剧系统数据模型（贴 slgserver 真实风格）
// 放到 server/slgserver/model/drama.go
// ============================================================================

import (
	"encoding/json"
	"fmt"
	"go.uber.org/zap"
	"slgserver/db"
	"slgserver/log"
	"slgserver/net"
	"slgserver/server/slgserver/proto"
	"time"
)

// ============================================================================
// 异步 DB 写入队列
// ============================================================================
var dbDramaMgr *dramaDBMgr

func init() {
	dbDramaMgr = &dramaDBMgr{dramas: make(chan *RoleDrama, 100)}
	go dbDramaMgr.running()
}

type dramaDBMgr struct {
	dramas chan *RoleDrama
}

func (this *dramaDBMgr) running() {
	for true {
		select {
		case d := <-this.dramas:
			if d.Id > 0 && d.RId > 0 {
				_, err := db.MasterDB.Table(d).ID(d.Id).Cols(
					"is_unlocked", "is_watched", "watched_at",
					"reward_claimed", "unlock_ref_id").Update(d)
				if err != nil {
					log.DefaultLog.Warn("db error", zap.Error(err))
				}
			} else {
				log.DefaultLog.Warn("update drama fail, because id <= 0")
			}
		}
	}
}

func (this *dramaDBMgr) push(d *RoleDrama) {
	this.dramas <- d
}

// ============================================================================
// RoleDrama 玩家短剧进度
// ============================================================================
type RoleDrama struct {
	Id            int       `xorm:"id pk autoincr"`
	RId           int       `xorm:"rid"`
	DramaId       int       `xorm:"drama_id"`       // 短剧集数ID（对应配置表）
	IsUnlocked    bool      `xorm:"is_unlocked"`    // 是否已解锁
	IsWatched     bool      `xorm:"is_watched"`     // 是否已观看
	WatchedAt     time.Time `xorm:"watched_at"`     // 观看时间
	RewardClaimed bool      `xorm:"reward_claimed"` // 奖励是否已领
	UnlockRefId   int       `xorm:"unlock_ref_id"`  // 解锁条件关联节点ID
}

func (this *RoleDrama) TableName() string {
	return "tb_drama_progress" + fmt.Sprintf("_%d", ServerId)
}

// ============================================================================
// 解锁触发（业务方法）
// ============================================================================
// Unlock 标记短剧已解锁
func (this *RoleDrama) Unlock(refId int) {
	this.IsUnlocked = true
	this.UnlockRefId = refId
}

// MarkWatched 标记已观看
func (this *RoleDrama) MarkWatched() {
	this.IsWatched = true
	this.WatchedAt = time.Now()
}

// ClaimReward 标记奖励已领
func (this *RoleDrama) ClaimReward() {
	this.RewardClaimed = true
}

// ============================================================================
// proto 转换
// ============================================================================
func (this *RoleDrama) ToProto() interface{} {
	p := proto.DramaProgress{}
	p.Id = this.Id
	p.RId = this.RId
	p.DramaId = this.DramaId
	p.IsUnlocked = this.IsUnlocked
	p.IsWatched = this.IsWatched
	p.RewardClaimed = this.RewardClaimed
	p.UnlockRefId = this.UnlockRefId
	return p
}

// ============================================================================
// 推送同步（实现 conn.PushSync 接口）
// ============================================================================
func (this *RoleDrama) IsCellView() bool { return false }
func (this *RoleDrama) IsCanView(rid, x, y int) bool { return false }
func (this *RoleDrama) BelongToRId() []int { return []int{this.RId} }
func (this *RoleDrama) Position() (int, int) { return -1, -1 }
func (this *RoleDrama) TPosition() (int, int) { return -1, -1 }

func (this *RoleDrama) PushMsgName() string {
	return "drama.progress.push"
}

func (this *RoleDrama) Push() {
	net.ConnMgr.Push(this)
}

func (this *RoleDrama) SyncExecute() {
	dbDramaMgr.push(this)
	this.Push()
}

// ============================================================================
// JSON 辅助（如需扩展存储奖励快照）
// ============================================================================
type DramaRewardSnapshot struct {
	SpeedupMin   int            `json:"speedupMin"`
	Resources    map[string]int `json:"resources"`
	GachaTickets int            `json:"gachaTickets"`
	DimEnergy    int            `json:"dimEnergy"`
}

func (this *RoleDrama) SnapshotReward(reward proto.DramaReward) string {
	s := DramaRewardSnapshot{
		SpeedupMin:   reward.SpeedupMin,
		Resources:    reward.Resources,
		GachaTickets: reward.GachaTickets,
		DimEnergy:    reward.DimEnergy,
	}
	data, _ := json.Marshal(s)
	return string(data)
}
