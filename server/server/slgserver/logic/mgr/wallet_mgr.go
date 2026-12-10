package mgr

// ============================================================================
// wallet_mgr.go —— 钱包管理器：统一发奖入口 + 通用计数器
// 位置：server/slgserver/logic/mgr/wallet_mgr.go
// storylet 发奖 / 广告发奖 / 支付发货 全部走这里，保证口径一致。
// ============================================================================

import (
	"sync"
	"time"

	"go.uber.org/zap"
	"slgserver/db"
	"slgserver/log"
	"slgserver/server/slgserver/model"
	"slgserver/server/slgserver/proto"
)

type walletMgr struct {
	mutex sync.RWMutex
}

var WalletMgr = &walletMgr{}

// GetOrCreate 取钱包，不存在则建
func (this *walletMgr) GetOrCreate(rid int) (*model.RoleWallet, bool) {
	this.mutex.Lock()
	defer this.mutex.Unlock()

	w := &model.RoleWallet{}
	ok, err := db.MasterDB.Table(w).Where("rid=?", rid).Get(w)
	if err != nil {
		log.DefaultLog.Warn("wallet get error", zap.Error(err))
		return nil, false
	}
	if ok {
		return w, true
	}
	w = &model.RoleWallet{RId: rid}
	if _, err := db.MasterDB.Table(w).Insert(w); err != nil {
		log.DefaultLog.Warn("wallet insert error", zap.Error(err))
		return nil, false
	}
	return w, true
}

// Grant 统一发奖：钱包四项 + 可选金币（走原 RoleRes）
// 返回发放后的钱包快照
func (this *walletMgr) Grant(rid int, energy, tickets, seasonCoin, speedupMin, gold int) *proto.Wallet {
	w, ok := this.GetOrCreate(rid)
	if !ok {
		return nil
	}
	w.Energy += energy
	w.Tickets += tickets
	w.SeasonCoin += seasonCoin
	w.SpeedupMin += speedupMin
	w.SyncExecute()

	// 金币走原资源系统
	if gold > 0 {
		if res, ok := RResMgr.Get(rid); ok {
			res.Gold += gold
			res.SyncExecute()
		}
	}

	return &proto.Wallet{
		Energy:     w.Energy,
		Tickets:    w.Tickets,
		SeasonCoin: w.SeasonCoin,
		SpeedupMin: w.SpeedupMin,
	}
}

// UseTickets 消耗抽卡券（抽卡系统对接点）
func (this *walletMgr) UseTickets(rid, n int) bool {
	w, ok := this.GetOrCreate(rid)
	if !ok || w.Tickets < n {
		return false
	}
	w.Tickets -= n
	w.SyncExecute()
	return true
}

// UseEnergy 消耗维度能量（升维对接点）
func (this *walletMgr) UseEnergy(rid, n int) bool {
	w, ok := this.GetOrCreate(rid)
	if !ok || w.Energy < n {
		return false
	}
	w.Energy -= n
	w.SyncExecute()
	return true
}

// ============================================================================
// 通用计数器（DB持久，重启不丢；广告日限/击杀数/首充标记共用）
// ============================================================================

func (this *walletMgr) CounterGet(rid int, scope string) int {
	c := &model.GameCounter{}
	ok, err := db.MasterDB.Table(c).Where("rid=? and scope=?", rid, scope).Get(c)
	if err != nil || !ok {
		return 0
	}
	return c.Val
}

func (this *walletMgr) CounterIncr(rid int, scope string, delta int) int {
	this.mutex.Lock()
	defer this.mutex.Unlock()

	c := &model.GameCounter{}
	ok, err := db.MasterDB.Table(c).Where("rid=? and scope=?", rid, scope).Get(c)
	if err != nil {
		return 0
	}
	if !ok {
		c = &model.GameCounter{RId: rid, Scope: scope, Val: delta, UpdatedAt: time.Now()}
		if _, err := db.MasterDB.Table(c).Insert(c); err != nil {
			return 0
		}
		return c.Val
	}
	c.Val += delta
	c.UpdatedAt = time.Now()
	db.MasterDB.Table(c).ID(c.Id).Cols("val", "updated_at").Update(c)
	return c.Val
}

// TodayKey 拼当日计数键
func TodayKey(prefix string) string {
	return prefix + ":" + time.Now().Format("2006-01-02")
}
