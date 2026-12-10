package model

// ============================================================================
// dimension_energy.go —— 维度能量数据模型
// 放到 server/slgserver/model/dimension_energy.go
//
// 说明：维度能量独立成表 tb_dimension_energy_%d，避免改动原 RoleRes 表结构；
//       若你更倾向合并进 RoleRes，可把 Energy 字段加到 role_res.go 并去掉本文件。
// ============================================================================

import (
	"fmt"
	"go.uber.org/zap"
	"slgserver/db"
	"slgserver/log"
	"slgserver/net"
	"time"
)

// 异步 DB 写入队列（与 role_res.go 同款）
var dbDimEnergyMgr *dimEnergyDBMgr

func init() {
	dbDimEnergyMgr = &dimEnergyDBMgr{es: make(chan *RoleDimensionEnergy, 100)}
	go dbDimEnergyMgr.running()
}

type dimEnergyDBMgr struct {
	es chan *RoleDimensionEnergy
}

func (this *dimEnergyDBMgr) running() {
	for true {
		select {
		case e := <-this.es:
			if e.Id > 0 {
				_, err := db.MasterDB.Table(e).ID(e.Id).Cols(
					"energy", "last_recover_time").Update(e)
				if err != nil {
					log.DefaultLog.Warn("db error", zap.Error(err))
				}
			} else {
				log.DefaultLog.Warn("update dimension energy fail, because id <= 0")
			}
		}
	}
}

func (this *dimEnergyDBMgr) push(e *RoleDimensionEnergy) {
	this.es <- e
}

type RoleDimensionEnergy struct {
	Id              int       `xorm:"id pk autoincr"`
	RId             int       `xorm:"rid"`
	Energy          int       `xorm:"energy"`
	LastRecoverTime time.Time `xorm:"last_recover_time"`
}

func (this *RoleDimensionEnergy) TableName() string {
	return "tb_dimension_energy" + fmt.Sprintf("_%d", ServerId)
}

// 推送同步（实现 conn.PushSync 接口）
func (this *RoleDimensionEnergy) IsCellView() bool { return false }
func (this *RoleDimensionEnergy) IsCanView(rid, x, y int) bool { return false }
func (this *RoleDimensionEnergy) BelongToRId() []int { return []int{this.RId} }
func (this *RoleDimensionEnergy) Position() (int, int) { return -1, -1 }
func (this *RoleDimensionEnergy) TPosition() (int, int) { return -1, -1 }
func (this *RoleDimensionEnergy) ToProto() interface{} {
	return struct {
		Energy int `json:"energy"`
	}{Energy: this.Energy}
}

func (this *RoleDimensionEnergy) PushMsgName() string {
	return "dimension.energy.push"
}

func (this *RoleDimensionEnergy) Push() {
	net.ConnMgr.Push(this)
}

func (this *RoleDimensionEnergy) SyncExecute() {
	dbDimEnergyMgr.push(this)
	this.Push()
}

// AddEnergy 增加能量（领奖/采集调用）
func (this *RoleDimensionEnergy) AddEnergy(amount int) {
	this.Energy += amount
}
