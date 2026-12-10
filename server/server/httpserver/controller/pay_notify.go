package controller

// ============================================================================
// pay_notify.go —— 支付回调 HTTP 控制器（echo）
// 位置：server/httpserver/controller/pay_notify.go
// 路由：POST /pay/notify/:channel  （wechat/alipay/mock）
//
// 说明：回调统一进 PayMgr.HandleNotify（验签→金额校验→幂等发货）。
//       发货写入共享 MySQL（钱包表按 server_id 分表），游戏服推送由客户端
//       pay.query 轮询兜底；如需实时推送可加 RPC 通知游戏服（见补丁说明）。
// ============================================================================

import (
	"net/http"

	"github.com/labstack/echo/v4"
	"go.uber.org/zap"
	"slgserver/config"
	"slgserver/constant"
	"slgserver/log"
	"slgserver/server/httpserver/middleware"
	"slgserver/server/slgserver/logic/mgr"
	"slgserver/server/slgserver/model"
)

type PayNotifyController struct{}

func (self PayNotifyController) RegisterRoutes(g *echo.Group) {
	g.Use(middleware.Cors())
	// httpserver 进程独立部署：初始化分表 ServerId（钱包/计数器表按服分表）
	model.ServerId = config.File.MustInt("logic", "server_id", 1)
	g.POST("/pay/notify/:channel", self.notify)
	g.GET("/pay/products", self.products)
}

// notify 渠道异步回调
// mock 渠道参数：order_no, trade_no, amount_fen, sign
// wechat/alipay：按渠道规范解析后映射为同名参数（上线前在 Verifier 内实现）
func (self PayNotifyController) notify(ctx echo.Context) error {
	channel := ctx.Param("channel")

	params := map[string]string{
		"order_no":   ctx.FormValue("order_no"),
		"trade_no":   ctx.FormValue("trade_no"),
		"amount_fen": ctx.FormValue("amount_fen"),
		"sign":       ctx.FormValue("sign"),
	}

	// 微信V3/支付宝的原始报文透传（供 Verifier 生产实现使用）
	params["raw_body"] = ctx.FormValue("raw_body")
	params["wechat_signature"] = ctx.Request().Header.Get("Wechatpay-Signature")
	params["alipay_sign"] = ctx.FormValue("sign")

	orderNo, ok := mgr.PayMgr.HandleNotify(channel, params)
	log.DefaultLog.Info("pay notify",
		zap.String("channel", channel), zap.String("order", orderNo), zap.Bool("ok", ok))

	data := map[string]interface{}{}
	if ok {
		data["code"] = constant.OK
		// 渠道应答格式：微信要求 {"code":"SUCCESS"}；支付宝要求纯文本 success
		switch channel {
		case "wechat":
			return ctx.JSON(http.StatusOK, map[string]string{"code": "SUCCESS", "message": "成功"})
		case "alipay":
			return ctx.String(http.StatusOK, "success")
		}
	} else {
		data["code"] = constant.InvalidParam
		if channel == "alipay" {
			return ctx.String(http.StatusOK, "failure")
		}
	}
	return ctx.JSON(http.StatusOK, data)
}

// products 商品列表（H5/小程序支付页可用；金额以服务端为准）
func (self PayNotifyController) products(ctx echo.Context) error {
	out := make([]map[string]interface{}, 0)
	for _, p := range mgr.PayMgr.Products(0) {
		out = append(out, map[string]interface{}{
			"productId": p.ProductId, "name": p.Name, "amountFen": p.AmountFen,
			"energy": p.Energy, "tickets": p.Tickets, "seasonCoin": p.SeasonCoin,
			"speedupMin": p.SpeedupMin, "gold": p.Gold,
		})
	}
	return ctx.JSON(http.StatusOK, map[string]interface{}{"code": constant.OK, "products": out})
}

// 确保 model 引用（订单状态常量文档用）
var _ = model.OrderDelivered
