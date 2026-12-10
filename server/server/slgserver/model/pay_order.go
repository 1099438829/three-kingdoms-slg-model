package model

// ============================================================================
// pay_order.go —— 支付订单 + 广告奖励日志
// 位置：server/slgserver/model/pay_order.go
// 幂等：订单号唯一索引；广告按 (rid, placement, 日期, 次数) 限额，流水唯一 token。
// ============================================================================

import (
	"time"
)

// 订单状态
const (
	OrderCreated   = 0 // 已创建待支付
	OrderPaid      = 1 // 支付成功已发货
	OrderDelivered = 2 // 已发货确认
	OrderClosed    = 3 // 关闭/超时
)

// PayOrder 支付订单（全局表，不分服；rid+server_id 定位角色）
type PayOrder struct {
	Id         int64     `xorm:"id pk autoincr"`
	OrderNo    string    `xorm:"order_no unique"`     // 商户订单号（唯一）
	RId        int       `xorm:"rid"`
	ServerId   int       `xorm:"server_id"`
	ProductId  string    `xorm:"product_id"`          // 商品ID（配置表）
	Channel    string    `xorm:"channel"`             // wechat/alipay/mock
	AmountFen  int       `xorm:"amount_fen"`          // 金额（分）
	Status     int       `xorm:"status"`
	TradeNo    string    `xorm:"trade_no"`            // 渠道交易号（回调幂等键）
	CreatedAt  time.Time `xorm:"created_at"`
	PaidAt     time.Time `xorm:"paid_at"`
	DeliverAt  time.Time `xorm:"deliver_at"`
	NotifyRaw  string    `xorm:"notify_raw TEXT"`     // 回调原文（审计）
}

func (this *PayOrder) TableName() string { return "tb_pay_order" }

// AdRewardLog 激励广告发奖流水（token 唯一防重放）
type AdRewardLog struct {
	Id        int64     `xorm:"id pk autoincr"`
	Token     string    `xorm:"token unique"`      // 一次观看的唯一凭证
	RId       int       `xorm:"rid"`
	Placement string    `xorm:"placement"`         // 广告位ID
	Day       string    `xorm:"day"`               // YYYY-MM-DD（限额统计）
	Reward    string    `xorm:"reward"`            // 发奖快照JSON
	CreatedAt time.Time `xorm:"created_at"`
}

func (this *AdRewardLog) TableName() string { return "tb_ad_reward_log" }
