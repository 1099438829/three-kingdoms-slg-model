package mgr

// ============================================================================
// pay_mgr.go —— 支付管理：下单 / 回调验签 / 幂等发货
// 位置：server/slgserver/logic/mgr/pay_mgr.go
//
// 安全模型：
//   1. 金额以服务端配置为准，客户端只传 productId（防篡改价格）
//   2. 回调验签：ChannelVerifier 接口，微信/支付宝实现各自签名算法；
//      mock 渠道用于联调（上线禁用）
//   3. 幂等发货：订单状态机 created→paid→delivered，唯一交易号，
//      重复回调直接返回成功不重复发货
//   4. 发货走统一钱包 WalletMgr.Grant，首充双倍按计数器判定
// ============================================================================

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"math/rand"
	"os"
	"strings"
	"time"

	"go.uber.org/zap"
	"slgserver/db"
	"slgserver/log"
	"slgserver/server/slgserver/model"
	"slgserver/server/slgserver/proto"
	"slgserver/server/slgserver/static_conf/economy"
)

type payMgr struct{}

var PayMgr = &payMgr{}

// ============================================================================
// 渠道验签接口（生产实现微信V3/支付宝RSA2；此处提供 mock + 签名骨架）
// ============================================================================

type ChannelVerifier interface {
	// Verify 验证回调参数签名，返回渠道交易号
	Verify(params map[string]string) (tradeNo string, ok bool)
}

// MockVerifier is available only for explicit local integration tests. It is
// never enabled by a hardcoded secret or by simply selecting the mock channel.
type MockVerifier struct{ Secret string }

func mockPaymentConfig() (string, bool) {
	secret := strings.TrimSpace(os.Getenv("PAYMENT_MOCK_SECRET"))
	enabled := os.Getenv("PAYMENT_ALLOW_MOCK") == "1" ||
		strings.EqualFold(os.Getenv("PAYMENT_ALLOW_MOCK"), "true")
	return secret, enabled && secret != ""
}

func mockSignature(secret, orderNo, tradeNo string) string {
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = mac.Write([]byte(orderNo + "|" + tradeNo))
	return hex.EncodeToString(mac.Sum(nil))
}

func (v MockVerifier) Verify(p map[string]string) (string, bool) {
	if v.Secret == "" || p["order_no"] == "" || p["trade_no"] == "" ||
		p["amount_fen"] == "" || p["sign"] == "" {
		return "", false
	}
	expected := mockSignature(v.Secret, p["order_no"], p["trade_no"])
	if !hmac.Equal([]byte(expected), []byte(p["sign"])) {
		return "", false
	}
	return p["trade_no"], true
}

// WechatVerifier 微信支付V3占位：上线前实现平台证书验签+AES-GCM解密
type WechatVerifier struct{}

func (v WechatVerifier) Verify(p map[string]string) (string, bool) {
	// TODO(上线前): 微信支付V3 回调验签（Wechatpay-Signature + 平台证书）
	// 与 resource AES-256-GCM 解密，取 transaction_id 与 out_trade_no。
	log.DefaultLog.Warn("WechatVerifier 未配置，拒绝回调（上线前必须实现）")
	return "", false
}

// AlipayVerifier 支付宝占位：上线前实现 RSA2 验签
type AlipayVerifier struct{}

func (v AlipayVerifier) Verify(p map[string]string) (string, bool) {
	// TODO(上线前): 支付宝异步通知 RSA2 验签（支付宝公钥），
	// 校验 app_id/out_trade_no/total_amount/seller_id 四要素。
	log.DefaultLog.Warn("AlipayVerifier 未配置，拒绝回调（上线前必须实现）")
	return "", false
}

func verifierOf(channel string) ChannelVerifier {
	switch channel {
	case "mock":
		secret, enabled := mockPaymentConfig()
		if !enabled {
			return nil
		}
		return MockVerifier{Secret: secret}
	case "wechat":
		// The production certificate/decryption verifier is not implemented yet.
		// Do not create orders which can never be verified or delivered.
		return nil
	case "alipay":
		// The production RSA2 verifier is not implemented yet.
		return nil
	}
	return nil
}

// ============================================================================
// 下单
// ============================================================================

func (this *payMgr) CreateOrder(rid, serverId int, productId, channel string) (*proto.PayCreateRsp, error) {
	p := economy.Conf.Product(productId)
	if p == nil {
		return nil, errors.New("商品不存在")
	}
	mockSecret := ""
	if channel == "mock" {
		var enabled bool
		mockSecret, enabled = mockPaymentConfig()
		if !enabled {
			return nil, errors.New("模拟支付未配置或已关闭")
		}
	}
	if verifierOf(channel) == nil {
		return nil, errors.New("渠道不支持")
	}

	orderNo := fmt.Sprintf("DA%d_%d_%d_%04d", serverId, rid, time.Now().UnixNano()/1e6, rand.Intn(10000))
	o := &model.PayOrder{
		OrderNo:   orderNo,
		RId:       rid,
		ServerId:  serverId,
		ProductId: productId,
		Channel:   channel,
		AmountFen: p.AmountFen, // ★金额以服务端配置为准
		Status:    model.OrderCreated,
		CreatedAt: time.Now(),
	}
	if _, err := db.MasterDB.Table(o).Insert(o); err != nil {
		log.DefaultLog.Warn("pay order insert error", zap.Error(err))
		return nil, errors.New("下单失败")
	}

	params := map[string]string{"order_no": orderNo}
	if channel == "mock" {
		tradeNo := "MOCK_" + orderNo
		params["trade_no"] = tradeNo
		params["sign"] = mockSignature(mockSecret, orderNo, tradeNo)
	}
	// wechat/alipay: 此处调用渠道统一下单API，返回 prepay_id/payInfo（上线前实现）

	return &proto.PayCreateRsp{
		OrderNo:     orderNo,
		AmountFen:   p.AmountFen,
		ProductName: p.Name,
		PayParams:   params,
	}, nil
}

// ============================================================================
// 回调发货（幂等核心）
// ============================================================================

// HandleNotify 支付回调：验签 → 校验金额 → 状态机推进 → 发货
// 返回 (orderNo, 是否处理成功)。重复回调返回成功但不重复发货。
func (this *payMgr) HandleNotify(channel string, params map[string]string) (string, bool) {
	v := verifierOf(channel)
	if v == nil {
		return "", false
	}
	tradeNo, ok := v.Verify(params)
	if !ok {
		log.DefaultLog.Warn("pay notify verify fail", zap.String("channel", channel))
		return "", false
	}

	orderNo := params["order_no"]
	o := &model.PayOrder{}
	has, err := db.MasterDB.Table(o).Where("order_no=?", orderNo).Get(o)
	if err != nil || !has {
		return orderNo, false
	}
	if o.Channel != channel {
		return orderNo, false
	}

	// 金额校验（防低价篡改或缺少金额的回调）
	if params["amount_fen"] == "" || params["amount_fen"] != fmt.Sprintf("%d", o.AmountFen) {
		log.DefaultLog.Warn("pay notify amount mismatch", zap.String("order", orderNo))
		return orderNo, false
	}

	// 幂等：已支付/已发货的订单直接返回成功
	if o.Status == model.OrderPaid || o.Status == model.OrderDelivered {
		return orderNo, true
	}
	if o.Status != model.OrderCreated {
		return orderNo, false
	}

	// 状态推进 + 发货（同一函数内完成，状态落库失败则不发奖）
	o.Status = model.OrderPaid
	o.TradeNo = tradeNo
	o.PaidAt = time.Now()
	o.NotifyRaw = fmt.Sprintf("%v", params)
	if _, err := db.MasterDB.Table(o).ID(o.Id).Cols("status", "trade_no", "paid_at", "notify_raw").Update(o); err != nil {
		log.DefaultLog.Warn("pay order update error", zap.Error(err))
		return orderNo, false
	}

	this.deliver(o)
	return orderNo, true
}

// deliver 发货：商品内容 → 统一钱包；首充双倍
func (this *payMgr) deliver(o *model.PayOrder) {
	p := economy.Conf.Product(o.ProductId)
	if p == nil {
		return
	}

	mult := 1
	if p.FirstBonus && WalletMgr.CounterGet(o.RId, "first_pay") == 0 {
		mult = 2
		WalletMgr.CounterIncr(o.RId, "first_pay", 1)
	}

	WalletMgr.Grant(o.RId,
		p.Energy*mult, p.Tickets*mult, p.SeasonCoin*mult, p.SpeedupMin*mult, p.Gold*mult)

	o.Status = model.OrderDelivered
	o.DeliverAt = time.Now()
	db.MasterDB.Table(o).ID(o.Id).Cols("status", "deliver_at").Update(o)

	log.DefaultLog.Info("pay delivered",
		zap.String("order", o.OrderNo), zap.Int("rid", o.RId), zap.Int("mult", mult))
}

// ============================================================================
// 查询 / 商品列表
// ============================================================================

func (this *payMgr) Query(rid int, orderNo string) (*proto.PayQueryRsp, error) {
	o := &model.PayOrder{}
	has, err := db.MasterDB.Table(o).Where("order_no=? and rid=?", orderNo, rid).Get(o)
	if err != nil || !has {
		return nil, errors.New("订单不存在")
	}
	w, _ := WalletMgr.GetOrCreate(rid)
	rsp := &proto.PayQueryRsp{Status: o.Status, ProductName: o.ProductId}
	if p := economy.Conf.Product(o.ProductId); p != nil {
		rsp.ProductName = p.Name
	}
	if w != nil {
		rsp.Wallet = proto.Wallet{Energy: w.Energy, Tickets: w.Tickets, SeasonCoin: w.SeasonCoin, SpeedupMin: w.SpeedupMin}
	}
	return rsp, nil
}

func (this *payMgr) Products(rid int) []proto.PayProduct {
	out := make([]proto.PayProduct, 0)
	firstDone := WalletMgr.CounterGet(rid, "first_pay") > 0
	for _, p := range economy.Conf.Products {
		out = append(out, proto.PayProduct{
			ProductId:  p.ProductId,
			Name:       p.Name,
			AmountFen:  p.AmountFen,
			Energy:     p.Energy,
			Tickets:    p.Tickets,
			SeasonCoin: p.SeasonCoin,
			SpeedupMin: p.SpeedupMin,
			Gold:       p.Gold,
			FirstBonus: p.FirstBonus && !firstDone,
		})
	}
	return out
}
