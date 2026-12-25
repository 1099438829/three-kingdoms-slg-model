package lifecycle

import (
	"errors"
	"io"
	"io/ioutil"
	"net/http"
	"strconv"
	"strings"

	"github.com/labstack/echo/v4"
)

type HTTPHandler struct {
	service *Service
}

func RegisterRoutes(group *echo.Group, service *Service) {
	h := &HTTPHandler{service: service}
	group.POST("/auth/register", h.register)
	group.POST("/auth/login", h.login)
	group.POST("/auth/logout", h.logout)
	group.GET("/me", h.me)
	group.GET("/shop", h.shop)
	group.POST("/shop/buy", h.buy)
	group.GET("/mail", h.mailList)
	group.POST("/mail/:id/claim", h.mailClaim)
	group.GET("/chat", h.chatList)
	group.POST("/chat", h.chatSend)
	group.POST("/checkout", h.checkout)
	group.GET("/orders/:orderNo", h.order)
	group.POST("/payments/webhook/:provider", h.paymentWebhook)
	group.POST("/checkout/mock/confirm", h.mockConfirm)
	group.GET("/gm/overview", h.gmOverview)
	group.GET("/gm/accounts", h.gmAccounts)
	group.GET("/gm/audit", h.gmAudit)
	group.POST("/gm/mail", h.gmSendMail)
	group.POST("/gm/grant", h.gmGrant)
}

func apiOK(ctx echo.Context, data interface{}) error {
	return ctx.JSON(http.StatusOK, map[string]interface{}{"code": 0, "data": data})
}

func apiError(ctx echo.Context, err error) error {
	status := http.StatusInternalServerError
	code := "internal_error"
	message := "服务器暂时不可用"
	switch {
	case errors.Is(err, ErrInvalid):
		status, code, message = http.StatusBadRequest, "invalid_parameter", err.Error()
	case errors.Is(err, ErrUnauthorized):
		status, code, message = http.StatusUnauthorized, "unauthorized", "登录状态无效或已过期"
	case errors.Is(err, ErrForbidden):
		status, code, message = http.StatusForbidden, "forbidden", "权限不足"
	case errors.Is(err, ErrNotFound):
		status, code, message = http.StatusNotFound, "not_found", "记录不存在"
	case errors.Is(err, ErrConflict):
		status, code, message = http.StatusConflict, "conflict", "记录已存在"
	case errors.Is(err, ErrInsufficientFunds):
		status, code, message = http.StatusBadRequest, "insufficient_funds", "余额不足"
	case errors.Is(err, ErrPayment):
		status, code, message = http.StatusBadGateway, "payment_error", err.Error()
	}
	return ctx.JSON(status, map[string]interface{}{"code": status, "error": code, "message": message})
}

func sessionToken(ctx echo.Context) string {
	token := strings.TrimSpace(ctx.Request().Header.Get("X-Session-Token"))
	if token != "" {
		return token
	}
	auth := strings.TrimSpace(ctx.Request().Header.Get("Authorization"))
	if strings.HasPrefix(strings.ToLower(auth), "bearer ") {
		return strings.TrimSpace(auth[len("bearer "):])
	}
	return auth
}

func bind(ctx echo.Context, target interface{}) error {
	if err := ctx.Bind(target); err != nil {
		return ErrInvalid
	}
	return nil
}

type authRequest struct {
	Username string `json:"username"`
	Password string `json:"password"`
	Nickname string `json:"nickname"`
}

func (h *HTTPHandler) register(ctx echo.Context) error {
	var req authRequest
	if err := bind(ctx, &req); err != nil {
		return apiError(ctx, err)
	}
	if req.Nickname == "" {
		req.Nickname = req.Username
	}
	response, err := h.service.Register(ctx.Request().Context(), req.Username, req.Password, req.Nickname)
	if err != nil {
		return apiError(ctx, err)
	}
	return apiOK(ctx, response)
}

func (h *HTTPHandler) login(ctx echo.Context) error {
	var req authRequest
	if err := bind(ctx, &req); err != nil {
		return apiError(ctx, err)
	}
	response, err := h.service.Login(ctx.Request().Context(), req.Username, req.Password)
	if err != nil {
		return apiError(ctx, err)
	}
	return apiOK(ctx, response)
}

func (h *HTTPHandler) logout(ctx echo.Context) error {
	if err := h.service.Logout(ctx.Request().Context(), sessionToken(ctx)); err != nil {
		return apiError(ctx, err)
	}
	return apiOK(ctx, map[string]bool{"ok": true})
}

func (h *HTTPHandler) me(ctx echo.Context) error {
	player, err := h.service.Me(ctx.Request().Context(), sessionToken(ctx))
	if err != nil {
		return apiError(ctx, err)
	}
	return apiOK(ctx, player)
}

func (h *HTTPHandler) shop(ctx echo.Context) error {
	response, err := h.service.Shop(ctx.Request().Context(), sessionToken(ctx))
	if err != nil {
		return apiError(ctx, err)
	}
	return apiOK(ctx, response)
}

type productRequest struct {
	ProductID string `json:"productId"`
}

func (h *HTTPHandler) buy(ctx echo.Context) error {
	var req productRequest
	if err := bind(ctx, &req); err != nil {
		return apiError(ctx, err)
	}
	player, err := h.service.Buy(ctx.Request().Context(), sessionToken(ctx), req.ProductID)
	if err != nil {
		return apiError(ctx, err)
	}
	return apiOK(ctx, player)
}

func (h *HTTPHandler) mailList(ctx echo.Context) error {
	mails, err := h.service.ListMail(ctx.Request().Context(), sessionToken(ctx))
	if err != nil {
		return apiError(ctx, err)
	}
	return apiOK(ctx, mails)
}

func (h *HTTPHandler) mailClaim(ctx echo.Context) error {
	id, err := strconv.ParseInt(ctx.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		return apiError(ctx, ErrInvalid)
	}
	player, err := h.service.ClaimMail(ctx.Request().Context(), sessionToken(ctx), id)
	if err != nil {
		return apiError(ctx, err)
	}
	return apiOK(ctx, player)
}

func (h *HTTPHandler) chatList(ctx echo.Context) error {
	limit := 50
	if raw := ctx.QueryParam("limit"); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil {
			limit = parsed
		}
	}
	messages, err := h.service.ListChat(ctx.Request().Context(), sessionToken(ctx), ctx.QueryParam("channel"), limit)
	if err != nil {
		return apiError(ctx, err)
	}
	return apiOK(ctx, messages)
}

type chatRequest struct {
	Channel string `json:"channel"`
	Body    string `json:"body"`
}

func (h *HTTPHandler) chatSend(ctx echo.Context) error {
	var req chatRequest
	if err := bind(ctx, &req); err != nil {
		return apiError(ctx, err)
	}
	message, err := h.service.SendChat(ctx.Request().Context(), sessionToken(ctx), req.Channel, req.Body)
	if err != nil {
		return apiError(ctx, err)
	}
	return apiOK(ctx, message)
}

type checkoutRequest struct {
	ProductID  string `json:"productId"`
	Channel    string `json:"channel"`
	SuccessURL string `json:"successUrl"`
	CancelURL  string `json:"cancelUrl"`
}

func (h *HTTPHandler) checkout(ctx echo.Context) error {
	var req checkoutRequest
	if err := bind(ctx, &req); err != nil {
		return apiError(ctx, err)
	}
	response, err := h.service.CreateCheckout(ctx.Request().Context(), sessionToken(ctx), req.ProductID, req.Channel, req.SuccessURL, req.CancelURL)
	if err != nil {
		return apiError(ctx, err)
	}
	return apiOK(ctx, response)
}

func (h *HTTPHandler) order(ctx echo.Context) error {
	order, err := h.service.QueryOrder(ctx.Request().Context(), sessionToken(ctx), ctx.Param("orderNo"))
	if err != nil {
		return apiError(ctx, err)
	}
	return apiOK(ctx, order)
}

func (h *HTTPHandler) paymentWebhook(ctx echo.Context) error {
	body, err := ioutil.ReadAll(io.LimitReader(ctx.Request().Body, 1024*1024))
	if err != nil {
		return apiError(ctx, ErrInvalid)
	}
	headers := make(map[string]string)
	for _, name := range []string{"Stripe-Signature", "Wechatpay-Signature", "Content-Type"} {
		if value := ctx.Request().Header.Get(name); value != "" {
			headers[name] = value
		}
	}
	if err := h.service.PaymentWebhook(ctx.Request().Context(), ctx.Param("provider"), body, headers); err != nil {
		return apiError(ctx, err)
	}
	return apiOK(ctx, map[string]bool{"received": true})
}

type mockConfirmRequest struct {
	OrderNo   string `json:"orderNo"`
	MockToken string `json:"mockToken"`
}

func (h *HTTPHandler) mockConfirm(ctx echo.Context) error {
	var req mockConfirmRequest
	if err := bind(ctx, &req); err != nil {
		return apiError(ctx, err)
	}
	order, player, err := h.service.ConfirmMock(ctx.Request().Context(), sessionToken(ctx), req.OrderNo, req.MockToken)
	if err != nil {
		return apiError(ctx, err)
	}
	return apiOK(ctx, map[string]interface{}{"order": order, "player": player})
}

func (h *HTTPHandler) requireGM(ctx echo.Context) bool {
	return h.service.GMAuthorized(ctx.Request().Header.Get("Authorization"))
}

func (h *HTTPHandler) gmOverview(ctx echo.Context) error {
	if !h.requireGM(ctx) {
		return apiError(ctx, ErrForbidden)
	}
	stats, err := h.service.GMOverview(ctx.Request().Context())
	if err != nil {
		return apiError(ctx, err)
	}
	return apiOK(ctx, stats)
}

func (h *HTTPHandler) gmAccounts(ctx echo.Context) error {
	if !h.requireGM(ctx) {
		return apiError(ctx, ErrForbidden)
	}
	accounts, err := h.service.GMAccounts(ctx.Request().Context(), 100)
	if err != nil {
		return apiError(ctx, err)
	}
	return apiOK(ctx, accounts)
}

func (h *HTTPHandler) gmAudit(ctx echo.Context) error {
	if !h.requireGM(ctx) {
		return apiError(ctx, ErrForbidden)
	}
	entries, err := h.service.GMAudit(ctx.Request().Context(), 100)
	if err != nil {
		return apiError(ctx, err)
	}
	return apiOK(ctx, entries)
}

type gmMailRequest struct {
	Username string           `json:"username"`
	Subject  string           `json:"subject"`
	Body     string           `json:"body"`
	Rewards  map[string]int64 `json:"rewards"`
}

func (h *HTTPHandler) gmSendMail(ctx echo.Context) error {
	if !h.requireGM(ctx) {
		return apiError(ctx, ErrForbidden)
	}
	var req gmMailRequest
	if err := bind(ctx, &req); err != nil {
		return apiError(ctx, err)
	}
	if err := h.service.GMSendMail(ctx.Request().Context(), req.Username, req.Subject, req.Body, req.Rewards); err != nil {
		return apiError(ctx, err)
	}
	return apiOK(ctx, map[string]bool{"ok": true})
}

type gmGrantRequest struct {
	Username string           `json:"username"`
	Rewards  map[string]int64 `json:"rewards"`
}

func (h *HTTPHandler) gmGrant(ctx echo.Context) error {
	if !h.requireGM(ctx) {
		return apiError(ctx, ErrForbidden)
	}
	var req gmGrantRequest
	if err := bind(ctx, &req); err != nil {
		return apiError(ctx, err)
	}
	if err := h.service.GMGrant(ctx.Request().Context(), req.Username, req.Rewards); err != nil {
		return apiError(ctx, err)
	}
	return apiOK(ctx, map[string]bool{"ok": true})
}
