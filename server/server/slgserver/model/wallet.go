package model

// ============================================================================
// wallet.go —— 维度钱包（能量/抽卡券/赛季币/加速分钟）
// 位置：server/slgserver/model/wallet.go
// 说明：独立表 tb_wallet_%d，不动原 RoleRes 表结构；异步落库与 role_res.go 同款。
// ============================================================================

import (
	"fmt"
	"go.uber.org/zap"
	"slgserver/db"
	"slgserver/log"
	"slgserver/net"
	"slgserver/server/slgserver/proto"
)

var dbWalletMgr *walletDBMgr

func init() {
	dbWalletMgr = &walletDBMgr{ws: make(chan *RoleWallet, 200)}
	go dbWalletMgr.running()
}

type walletDBMgr struct {
	ws chan *RoleWallet
}

func (this *walletDBMgr) running() {
	for {
		select {
		case w := <-this.ws:
			if w.Id > 0 {
				_, err := db.MasterDB.Table(w).ID(w.Id).Cols(
					"energy", "tickets", "season_coin", "speedup_min").Update(w)
				if err != nil {
					log.DefaultLog.Warn("db error", zap.Error(err))
				}
			} else {
				log.DefaultLog.Warn("update wallet fail, because id <= 0")
			}
		}
	}
}

func (this *walletDBMgr) push(w *RoleWallet) { this.ws <- w }

type RoleWallet struct {
	Id         int `xorm:"id pk autoincr"`
	RId        int `xorm:"rid"`
	Energy     int `xorm:"energy"`      // 维度能量
	Tickets    int `xorm:"tickets"`     // 抽卡券
	SeasonCoin int `xorm:"season_coin"` // 赛季币
	SpeedupMin int `xorm:"speedup_min"` // 加速分钟（存量）
}

func (this *RoleWallet) TableName() string {
	return "tb_wallet" + fmt.Sprintf("_%d", ServerId)
}

/* 推送同步（实现 conn.PushSync） */
func (this *RoleWallet) IsCellView() bool              { return false }
func (this *RoleWallet) IsCanView(rid, x, y int) bool  { return false }
func (this *RoleWallet) BelongToRId() []int            { return []int{this.RId} }
func (this *RoleWallet) Position() (int, int)          { return -1, -1 }
func (this *RoleWallet) TPosition() (int, int)         { return -1, -1 }
func (this *RoleWallet) PushMsgName() string           { return "wallet.push" }
func (this *RoleWallet) Push()                         { net.ConnMgr.Push(this) }

func (this *RoleWallet) ToProto() interface{} {
	return proto.Wallet{
		Energy:     this.Energy,
		Tickets:    this.Tickets,
		SeasonCoin: this.SeasonCoin,
		SpeedupMin: this.SpeedupMin,
	}
}

func (this *RoleWallet) SyncExecute() {
	dbWalletMgr.push(this)
	this.Push()
}
