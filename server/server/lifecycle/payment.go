package lifecycle

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"io/ioutil"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

type Checkout struct {
	URL         string            `json:"url"`
	ProviderRef string            `json:"providerRef"`
	Payload     map[string]string `json:"payload"`
}

type PaymentEvent struct {
	OrderNo     string
	ProviderRef string
	AmountCents int64
	Status      string
}

type PaymentProvider interface {
	CreateCheckout(ctx context.Context, order *Order, product *Product, successURL, cancelURL string) (*Checkout, error)
	VerifyWebhook(ctx context.Context, body []byte, header map[string]string) (*PaymentEvent, error)
}

type PaymentManager struct {
	providers map[string]PaymentProvider
}

func NewPaymentManager(cfg Config) *PaymentManager {
	manager := &PaymentManager{providers: make(map[string]PaymentProvider)}
	if cfg.PaymentAllowMock && cfg.MockSecret != "" {
		// Mock payments are an explicit development opt-in. Never silently
		// generate a secret or enable the channel because it was requested
		// without deployment configuration.
		manager.providers["mock"] = NewMockProvider(cfg.MockSecret)
	}
	if cfg.StripeSecretKey != "" {
		manager.providers["stripe"] = NewStripeProvider(cfg.StripeSecretKey, cfg.StripeWebhookSecret, cfg.StripeBaseURL)
	}
	return manager
}

func (m *PaymentManager) CreateCheckout(ctx context.Context, order *Order, product *Product, successURL, cancelURL string) (*Checkout, error) {
	provider := m.providers[order.Channel]
	if provider == nil {
		return nil, fmt.Errorf("%w: payment channel %q is not configured", ErrPayment, order.Channel)
	}
	return provider.CreateCheckout(ctx, order, product, successURL, cancelURL)
}

func (m *PaymentManager) VerifyWebhook(ctx context.Context, name string, body []byte, header map[string]string) (*PaymentEvent, error) {
	provider := m.providers[name]
	if provider == nil {
		return nil, fmt.Errorf("%w: payment channel %q is not configured", ErrPayment, name)
	}
	return provider.VerifyWebhook(ctx, body, header)
}

// checkoutReturnURLs validates client-supplied return addresses before they
// are sent to a hosted payment page. APP_URL is the production allowlist; in
// local development an absolute HTTPS URL (or loopback HTTP) is accepted.
func (s *Service) checkoutReturnURLs(successURL, cancelURL string) (string, string, error) {
	if s.cfg.AppURL != "" {
		base, err := url.Parse(s.cfg.AppURL)
		if err != nil || base.Host == "" || (base.Scheme != "https" && base.Scheme != "http") {
			return "", "", fmt.Errorf("%w: invalid APP_URL", ErrInvalid)
		}
		if successURL == "" {
			successURL = strings.TrimRight(s.cfg.AppURL, "/") + "/?payment=success"
		}
		if cancelURL == "" {
			cancelURL = strings.TrimRight(s.cfg.AppURL, "/") + "/?payment=cancel"
		}
		for _, raw := range []string{successURL, cancelURL} {
			u, err := url.Parse(raw)
			if err != nil || u.Host == "" || u.User != nil || !strings.EqualFold(u.Scheme, base.Scheme) || !strings.EqualFold(u.Host, base.Host) {
				return "", "", fmt.Errorf("%w: payment return URL must match APP_URL", ErrInvalid)
			}
		}
		return successURL, cancelURL, nil
	}
	for _, raw := range []string{successURL, cancelURL} {
		if raw == "" {
			return "", "", fmt.Errorf("%w: Stripe success and cancel URLs are required", ErrInvalid)
		}
		u, err := url.Parse(raw)
		if err != nil || u.Host == "" || u.User != nil || (u.Scheme != "https" && u.Scheme != "http") {
			return "", "", fmt.Errorf("%w: invalid payment return URL", ErrInvalid)
		}
		if u.Scheme == "http" && u.Hostname() != "localhost" && u.Hostname() != "127.0.0.1" && u.Hostname() != "::1" {
			return "", "", fmt.Errorf("%w: payment return URL must use HTTPS", ErrInvalid)
		}
	}
	return successURL, cancelURL, nil
}

// MockProvider is only registered when PAYMENT_ALLOW_MOCK is explicitly true.
// It uses HMAC-SHA256 and a single-use random checkout token; it is not a real
// payment provider and must never be enabled in a production deployment.
type MockProvider struct {
	secret []byte
}

func NewMockProvider(secret string) *MockProvider {
	return &MockProvider{secret: []byte(secret)}
}

func (p *MockProvider) CreateCheckout(ctx context.Context, order *Order, product *Product, successURL, cancelURL string) (*Checkout, error) {
	buf := make([]byte, 24)
	if _, err := rand.Read(buf); err != nil {
		return nil, err
	}
	token := base64.RawURLEncoding.EncodeToString(buf)
	ref := "mock_" + order.OrderNo
	sign := HMACSHA256(p.secret, order.OrderNo+"|"+ref+"|"+strconv.FormatInt(order.AmountCents, 10))
	return &Checkout{
		URL:         "/mock/checkout?order_no=" + url.QueryEscape(order.OrderNo) + "&token=" + url.QueryEscape(token),
		ProviderRef: ref,
		Payload:     map[string]string{"mock_token": token, "sign": sign},
	}, nil
}

func (p *MockProvider) VerifyWebhook(ctx context.Context, body []byte, header map[string]string) (*PaymentEvent, error) {
	var payload struct {
		OrderNo string `json:"order_no"`
		TradeNo string `json:"trade_no"`
		Amount  int64  `json:"amount_fen"`
		Sign    string `json:"sign"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return nil, ErrInvalid
	}
	if payload.OrderNo == "" || payload.TradeNo == "" || payload.Amount <= 0 {
		return nil, ErrInvalid
	}
	expected := HMACSHA256(p.secret, payload.OrderNo+"|"+payload.TradeNo+"|"+strconv.FormatInt(payload.Amount, 10))
	if !SecureEqual(expected, payload.Sign) {
		return nil, ErrUnauthorized
	}
	return &PaymentEvent{OrderNo: payload.OrderNo, ProviderRef: payload.TradeNo, AmountCents: payload.Amount, Status: "paid"}, nil
}

// StripeProvider implements Checkout Sessions using the Stripe HTTP API and
// verifies webhook signatures locally.  It intentionally uses no SDK so the
// existing Go module does not need a large dependency upgrade just to add the
// integration.
type StripeProvider struct {
	secretKey     string
	webhookSecret string
	baseURL       string
	client        *http.Client
}

func NewStripeProvider(secretKey, webhookSecret, baseURL string) *StripeProvider {
	if baseURL == "" {
		baseURL = "https://api.stripe.com"
	}
	return &StripeProvider{secretKey: secretKey, webhookSecret: webhookSecret,
		baseURL: strings.TrimRight(baseURL, "/"), client: &http.Client{Timeout: 15 * time.Second}}
}

func (p *StripeProvider) CreateCheckout(ctx context.Context, order *Order, product *Product, successURL, cancelURL string) (*Checkout, error) {
	if p.secretKey == "" {
		return nil, fmt.Errorf("%w: Stripe secret key is not configured", ErrPayment)
	}
	if successURL == "" || cancelURL == "" {
		return nil, fmt.Errorf("%w: Stripe success and cancel URLs are required", ErrInvalid)
	}
	form := url.Values{}
	form.Set("mode", "payment")
	form.Set("success_url", successURL)
	form.Set("cancel_url", cancelURL)
	form.Set("client_reference_id", order.OrderNo)
	form.Set("metadata[order_no]", order.OrderNo)
	form.Set("line_items[0][quantity]", "1")
	form.Set("line_items[0][price_data][currency]", "cny")
	form.Set("line_items[0][price_data][unit_amount]", strconv.FormatInt(order.AmountCents, 10))
	form.Set("line_items[0][price_data][product_data][name]", product.Name)
	form.Set("line_items[0][price_data][product_data][description]", product.Description)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, p.baseURL+"/v1/checkout/sessions", strings.NewReader(form.Encode()))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.SetBasicAuth(p.secretKey, "")
	resp, err := p.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrPayment, err)
	}
	defer resp.Body.Close()
	raw, err := ioutil.ReadAll(io.LimitReader(resp.Body, 1024*1024))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("%w: Stripe returned HTTP %d", ErrPayment, resp.StatusCode)
	}
	var session struct {
		ID  string `json:"id"`
		URL string `json:"url"`
	}
	if err := json.Unmarshal(raw, &session); err != nil || session.ID == "" || session.URL == "" {
		return nil, fmt.Errorf("%w: invalid Stripe checkout response", ErrPayment)
	}
	return &Checkout{URL: session.URL, ProviderRef: session.ID, Payload: map[string]string{"sessionId": session.ID}}, nil
}

func headerValue(header map[string]string, name string) string {
	for key, value := range header {
		if strings.EqualFold(key, name) {
			return value
		}
	}
	return ""
}

func (p *StripeProvider) VerifyWebhook(ctx context.Context, body []byte, header map[string]string) (*PaymentEvent, error) {
	if p.webhookSecret == "" {
		return nil, fmt.Errorf("%w: Stripe webhook secret is not configured", ErrPayment)
	}
	signature := headerValue(header, "Stripe-Signature")
	if signature == "" {
		return nil, ErrUnauthorized
	}
	var timestamp string
	signatures := make([]string, 0)
	for _, part := range strings.Split(signature, ",") {
		pieces := strings.SplitN(strings.TrimSpace(part), "=", 2)
		if len(pieces) != 2 {
			continue
		}
		if pieces[0] == "t" {
			timestamp = pieces[1]
		} else if pieces[0] == "v1" {
			signatures = append(signatures, pieces[1])
		}
	}
	seconds, err := strconv.ParseInt(timestamp, 10, 64)
	if err != nil || len(signatures) == 0 {
		return nil, ErrUnauthorized
	}
	if delta := time.Since(time.Unix(seconds, 0)); delta < -300*time.Second || delta > 300*time.Second {
		return nil, ErrUnauthorized
	}
	expected := HMACSHA256([]byte(p.webhookSecret), timestamp+"."+string(body))
	valid := false
	for _, candidate := range signatures {
		if SecureEqual(expected, candidate) {
			valid = true
			break
		}
	}
	if !valid {
		return nil, ErrUnauthorized
	}
	var event struct {
		Type string `json:"type"`
		Data struct {
			Object struct {
				ID              string `json:"id"`
				ClientReference string `json:"client_reference_id"`
				AmountTotal     int64  `json:"amount_total"`
				PaymentStatus   string `json:"payment_status"`
			} `json:"object"`
		} `json:"data"`
	}
	if err := json.Unmarshal(body, &event); err != nil {
		return nil, ErrInvalid
	}
	object := event.Data.Object
	if (event.Type == "checkout.session.completed" || event.Type == "checkout.session.async_payment_succeeded") && object.PaymentStatus == "paid" {
		return &PaymentEvent{OrderNo: object.ClientReference, ProviderRef: object.ID, AmountCents: object.AmountTotal, Status: "paid"}, nil
	}
	return &PaymentEvent{Status: "ignored"}, nil
}
