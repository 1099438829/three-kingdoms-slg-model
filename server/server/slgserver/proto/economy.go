package proto

// ============================================================================
// economy.go —— 钱包/广告/支付 协议结构
// 位置：server/slgserver/proto/economy.go
// ============================================================================

// Wallet 维度钱包
type Wallet struct {
	Energy     int `json:"energy"`
	Tickets    int `json:"tickets"`
	SeasonCoin int `json:"seasonCoin"`
	SpeedupMin int `json:"speedupMin"`
}

// ---------- 广告 ----------

// AdWatchReq 广告观看完成上报（客户端SDK回调后携带token）
type AdWatchReq struct {
	Placement string `json:"placement"` // 广告位：speedup/energy/ticket/extra_draw
	Token     string `json:"token"`     // SDK侧唯一凭证（防重放）
}

type AdWatchRsp struct {
	Reward   Wallet `json:"reward"`   // 本次发放
	LeftToday int   `json:"leftToday"` // 今日剩余次数
}

// AdPlacementInfo 广告位状态
type AdPlacementInfo struct {
	Placement string `json:"placement"`
	Limit     int    `json:"limit"`
	Used      int    `json:"used"`
}

type AdListReq struct{}
type AdListRsp struct {
	Placements []AdPlacementInfo `json:"placements"`
}

// ---------- 支付 ----------

// PayCreateReq 创建订单
type PayCreateReq struct {
	ProductId string `json:"productId"`
	Channel   string `json:"channel"` // wechat/alipay/mock
}

type PayCreateRsp struct {
	OrderNo   string `json:"orderNo"`
	AmountFen int    `json:"amountFen"`
	ProductName string `json:"productName"`
	// 渠道拉起参数（mock渠道为空；真实渠道由服务端签名后下发）
	PayParams map[string]string `json:"payParams"`
}

// PayQueryReq 查询订单（客户端支付完成后主动查询发货结果）
type PayQueryReq struct {
	OrderNo string `json:"orderNo"`
}

type PayQueryRsp struct {
	Status  int    `json:"status"` // 0待支付 1已支付 2已发货 3关闭
	Wallet  Wallet `json:"wallet"`
	ProductName string `json:"productName"`
}

// PayProduct 商品
type PayProduct struct {
	ProductId   string `json:"productId"`
	Name        string `json:"name"`
	AmountFen   int    `json:"amountFen"`
	Energy      int    `json:"energy"`
	Tickets     int    `json:"tickets"`
	SeasonCoin  int    `json:"seasonCoin"`
	SpeedupMin  int    `json:"speedupMin"`
	Gold        int    `json:"gold"`
	FirstBonus  bool   `json:"firstBonus"` // 首充双倍
}

type PayListReq struct{}
type PayListRsp struct {
	Products []PayProduct `json:"products"`
}
