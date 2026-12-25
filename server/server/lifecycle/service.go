package lifecycle

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"os"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

type Config struct {
	SessionTTL          time.Duration
	PaymentProvider     string
	PaymentAllowMock    bool
	MockSecret          string
	GMToken             string
	StripeSecretKey     string
	StripeWebhookSecret string
	StripeBaseURL       string
	AppURL              string
}

func ConfigFromEnv() Config {
	ttl := 7 * 24 * time.Hour
	if raw := os.Getenv("SESSION_TTL_HOURS"); raw != "" {
		if hours, err := strconv.Atoi(raw); err == nil && hours > 0 {
			ttl = time.Duration(hours) * time.Hour
		}
	}
	allowMock := os.Getenv("PAYMENT_ALLOW_MOCK") == "true" || os.Getenv("PAYMENT_ALLOW_MOCK") == "1"
	provider := os.Getenv("PAYMENT_PROVIDER")
	if provider == "" {
		if os.Getenv("STRIPE_SECRET_KEY") != "" {
			provider = "stripe"
		} else if allowMock {
			provider = "mock"
		}
	}
	baseURL := os.Getenv("STRIPE_BASE_URL")
	if baseURL == "" {
		baseURL = "https://api.stripe.com"
	}
	return Config{
		SessionTTL:          ttl,
		PaymentProvider:     provider,
		PaymentAllowMock:    allowMock,
		MockSecret:          os.Getenv("PAYMENT_MOCK_SECRET"),
		GMToken:             os.Getenv("GM_ADMIN_TOKEN"),
		StripeSecretKey:     os.Getenv("STRIPE_SECRET_KEY"),
		StripeWebhookSecret: os.Getenv("STRIPE_WEBHOOK_SECRET"),
		StripeBaseURL:       strings.TrimRight(baseURL, "/"),
		AppURL:              strings.TrimRight(os.Getenv("APP_URL"), "/"),
	}
}

type Product struct {
	ID          string           `json:"id"`
	Name        string           `json:"name"`
	Description string           `json:"description"`
	Currency    string           `json:"currency"` // gems, points, cash
	Price       int64            `json:"price"`    // gems/points or fen for cash
	Rewards     map[string]int64 `json:"rewards"`
	Badge       string           `json:"badge"`
	Active      bool             `json:"active"`
}

func DefaultProducts() []Product {
	return []Product{
		{ID: "shop_food", Name: "补给粮草", Description: "食物 ×10,000", Currency: "gems", Price: 2, Rewards: map[string]int64{"food": 10000}, Badge: "热门", Active: true},
		{ID: "shop_wood", Name: "伐木工具", Description: "木材 ×10,000", Currency: "gems", Price: 2, Rewards: map[string]int64{"wood": 10000}, Badge: "实用", Active: true},
		{ID: "shop_iron", Name: "铁匠材料", Description: "铁锭 ×10", Currency: "gems", Price: 2, Rewards: map[string]int64{"item:mat_iron": 10}, Badge: "锻造", Active: true},
		{ID: "shop_speed", Name: "急速加速", Description: "通用加速 ×5 分钟", Currency: "gems", Price: 5, Rewards: map[string]int64{"speedupMin": 5}, Badge: "限时", Active: true},
		{ID: "points_food", Name: "积分粮草包", Description: "食物 ×20,000", Currency: "points", Price: 200, Rewards: map[string]int64{"food": 20000}, Badge: "积分", Active: true},
		{ID: "points_gold", Name: "积分金币包", Description: "金币 ×15,000", Currency: "points", Price: 300, Rewards: map[string]int64{"gold": 15000}, Badge: "积分", Active: true},
		{ID: "points_gems", Name: "积分宝石包", Description: "宝石 ×50", Currency: "points", Price: 400, Rewards: map[string]int64{"gems": 50}, Badge: "积分", Active: true},
		{ID: "points_speed", Name: "积分加速包", Description: "通用加速 ×15 分钟", Currency: "points", Price: 250, Rewards: map[string]int64{"speedupMin": 15}, Badge: "积分", Active: true},
		{ID: "pay_energy", Name: "维度能量包", Description: "能量 ×20", Currency: "cash", Price: 100, Rewards: map[string]int64{"energy": 20}, Badge: "首充推荐", Active: true},
		{ID: "pay_tickets", Name: "招募券礼包", Description: "抽卡券 ×10，赛季币 ×100", Currency: "cash", Price: 198, Rewards: map[string]int64{"tickets": 10, "seasonCoin": 100}, Badge: "超值", Active: true},
		{ID: "pay_speed", Name: "快速建设礼包", Description: "加速 ×60 分钟，金币 ×5,000", Currency: "cash", Price: 68, Rewards: map[string]int64{"speedupMin": 60, "gold": 5000}, Badge: "限时", Active: true},
	}
}

func ProductByID(id string) *Product {
	for _, product := range DefaultProducts() {
		if product.ID == id {
			p := product
			return &p
		}
	}
	return nil
}

type AuthResponse struct {
	Token   string       `json:"token"`
	Account Account      `json:"account"`
	Player  *PlayerState `json:"player"`
}

type ShopResponse struct {
	Products []Product    `json:"products"`
	Player   *PlayerState `json:"player"`
}

type CheckoutResponse struct {
	Order    *Order    `json:"order"`
	Checkout *Checkout `json:"checkout"`
}

type Service struct {
	store    Store
	cfg      Config
	payments *PaymentManager
	now      func() time.Time
}

func NewService(store Store, cfg Config) *Service {
	if store == nil {
		store = NewMemoryStore()
	}
	if cfg.SessionTTL <= 0 {
		cfg.SessionTTL = 7 * 24 * time.Hour
	}
	return &Service{store: store, cfg: cfg, payments: NewPaymentManager(cfg), now: time.Now}
}

func publicAccount(account *Account) Account {
	if account == nil {
		return Account{}
	}
	out := *account
	out.PasswordHash = ""
	return out
}

func validUsername(username string) bool {
	if len(username) < 4 || len(username) > 32 {
		return false
	}
	for _, r := range username {
		if !((r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '_') {
			return false
		}
	}
	return true
}

func validatePassword(password string) error {
	if len(password) < 8 || len(password) > 128 {
		return fmt.Errorf("%w: password must be 8-128 characters", ErrInvalid)
	}
	return nil
}

func (s *Service) ensurePlayerTx(ctx context.Context, tx Store, account *Account) (*PlayerState, error) {
	player, err := tx.GetPlayer(ctx, account.ID)
	if err == nil {
		if player.Nickname == "" {
			player.Nickname = account.Nickname
		}
		return player, nil
	}
	if err != ErrNotFound {
		return nil, err
	}
	player = NewPlayerState(account)
	if err := tx.SavePlayer(ctx, player); err != nil {
		return nil, err
	}
	return player, nil
}

func (s *Service) authenticateTx(ctx context.Context, tx Store, token string) (*Account, *PlayerState, error) {
	if token == "" {
		return nil, nil, ErrUnauthorized
	}
	session, err := tx.SessionByTokenHash(ctx, HashToken(token))
	if err != nil {
		return nil, nil, ErrUnauthorized
	}
	if !session.ExpiresAt.After(s.now()) {
		_ = tx.DeleteSession(ctx, session.TokenHash)
		return nil, nil, ErrUnauthorized
	}
	account, err := tx.AccountByID(ctx, session.AccountID)
	if err != nil || account.Status != 0 {
		return nil, nil, ErrUnauthorized
	}
	player, err := s.ensurePlayerTx(ctx, tx, account)
	if err != nil {
		return nil, nil, err
	}
	return account, player, nil
}

func (s *Service) withAuth(ctx context.Context, token string, fn func(Store, *Account, *PlayerState) error) error {
	return s.store.WithTx(ctx, func(tx Store) error {
		account, player, err := s.authenticateTx(ctx, tx, token)
		if err != nil {
			return err
		}
		return fn(tx, account, player)
	})
}

func (s *Service) newSessionTx(ctx context.Context, tx Store, accountID int64) (string, error) {
	raw, hash, err := NewSessionToken()
	if err != nil {
		return "", err
	}
	session := &Session{TokenHash: hash, AccountID: accountID, CreatedAt: s.now(), ExpiresAt: s.now().Add(s.cfg.SessionTTL)}
	if err := tx.CreateSession(ctx, session); err != nil {
		return "", err
	}
	return raw, nil
}

func nextMailID(player *PlayerState) int64 {
	var maxID int64
	for _, mail := range player.Mail {
		if mail.ID > maxID {
			maxID = mail.ID
		}
	}
	return maxID + 1
}

func (s *Service) Register(ctx context.Context, username, password, nickname string) (*AuthResponse, error) {
	username = strings.TrimSpace(username)
	nickname = strings.TrimSpace(nickname)
	if !validUsername(username) || nickname == "" || utf8.RuneCountInString(nickname) > 32 {
		return nil, fmt.Errorf("%w: invalid username or nickname", ErrInvalid)
	}
	if err := validatePassword(password); err != nil {
		return nil, err
	}
	passwordHash, err := HashPassword(password)
	if err != nil {
		return nil, err
	}
	var response *AuthResponse
	err = s.store.WithTx(ctx, func(tx Store) error {
		if _, err := tx.AccountByUsername(ctx, username); err == nil {
			return ErrConflict
		} else if err != ErrNotFound {
			return err
		}
		account := &Account{Username: username, Nickname: nickname, PasswordHash: passwordHash, CreatedAt: s.now()}
		if err := tx.CreateAccount(ctx, account); err != nil {
			return err
		}
		player := NewPlayerState(account)
		player.Mail = append(player.Mail, Mail{
			ID: 1, Sender: "系统", Subject: "欢迎来到维度觉醒",
			Body:    "这是你的第一封邮件。点击领取可获得新手积分和加速道具。",
			Rewards: map[string]int64{"points": 50, "item:item_speedup_build": 1}, CreatedAt: s.now(),
		})
		if err := tx.SavePlayer(ctx, player); err != nil {
			return err
		}
		token, err := s.newSessionTx(ctx, tx, account.ID)
		if err != nil {
			return err
		}
		response = &AuthResponse{Token: token, Account: publicAccount(account), Player: player}
		return nil
	})
	return response, err
}

func (s *Service) Login(ctx context.Context, username, password string) (*AuthResponse, error) {
	username = strings.TrimSpace(username)
	var response *AuthResponse
	err := s.store.WithTx(ctx, func(tx Store) error {
		account, err := tx.AccountByUsername(ctx, username)
		if err != nil {
			if err == ErrNotFound {
				return ErrUnauthorized
			}
			return err
		}
		if account.Status != 0 || !VerifyPassword(password, account.PasswordHash) {
			return ErrUnauthorized
		}
		player, err := s.ensurePlayerTx(ctx, tx, account)
		if err != nil {
			return err
		}
		token, err := s.newSessionTx(ctx, tx, account.ID)
		if err != nil {
			return err
		}
		response = &AuthResponse{Token: token, Account: publicAccount(account), Player: player}
		return nil
	})
	return response, err
}

func (s *Service) Logout(ctx context.Context, token string) error {
	if token == "" {
		return ErrUnauthorized
	}
	return s.store.WithTx(ctx, func(tx Store) error {
		return tx.DeleteSession(ctx, HashToken(token))
	})
}

func (s *Service) Me(ctx context.Context, token string) (*PlayerState, error) {
	var player *PlayerState
	err := s.withAuth(ctx, token, func(_ Store, _ *Account, p *PlayerState) error {
		player = p
		return nil
	})
	return player, err
}

func (s *Service) Shop(ctx context.Context, token string) (*ShopResponse, error) {
	var response *ShopResponse
	err := s.withAuth(ctx, token, func(_ Store, _ *Account, player *PlayerState) error {
		response = &ShopResponse{Products: DefaultProducts(), Player: player}
		return nil
	})
	return response, err
}

const maxRewardInt64 = int64(9223372036854775807)

func addReward(current *int64, amount int64) error {
	if amount < 0 || *current < 0 || amount > maxRewardInt64-*current {
		return fmt.Errorf("%w: reward overflow", ErrInvalid)
	}
	*current += amount
	return nil
}

func applyRewards(player *PlayerState, rewards map[string]int64) error {
	for key, amount := range rewards {
		if amount < 0 {
			return fmt.Errorf("%w: rewards cannot be negative", ErrInvalid)
		}
		var current *int64
		switch key {
		case "food":
			current = &player.Food
		case "wood":
			current = &player.Wood
		case "stone":
			current = &player.Stone
		case "gold":
			current = &player.Gold
		case "gems":
			current = &player.Gems
		case "points":
			current = &player.Points
		case "energy":
			current = &player.Energy
		case "tickets":
			current = &player.Tickets
		case "seasonCoin":
			current = &player.SeasonCoin
		case "speedupMin":
			current = &player.SpeedupMin
		default:
			if !strings.HasPrefix(key, "item:") || len(key) <= len("item:") {
				return fmt.Errorf("%w: unknown reward %s", ErrInvalid, key)
			}
			if player.Inventory == nil {
				player.Inventory = make(map[string]int64)
			}
			item := strings.TrimPrefix(key, "item:")
			value := player.Inventory[item]
			if err := addReward(&value, amount); err != nil {
				return err
			}
			player.Inventory[item] = value
			continue
		}
		if err := addReward(current, amount); err != nil {
			return err
		}
	}
	return nil
}

func saveChangedPlayer(ctx context.Context, tx Store, player *PlayerState) error {
	player.Version++
	player.UpdatedAt = time.Now()
	return tx.SavePlayer(ctx, player)
}

func (s *Service) addAuditTx(ctx context.Context, tx Store, actor, action, detail string) error {
	return tx.AddAudit(ctx, &AuditLog{Actor: actor, Action: action, Detail: detail, CreatedAt: s.now()})
}

func (s *Service) Buy(ctx context.Context, token, productID string) (*PlayerState, error) {
	product := ProductByID(productID)
	if product == nil || !product.Active || (product.Currency != "gems" && product.Currency != "points") {
		return nil, ErrInvalid
	}
	var player *PlayerState
	err := s.withAuth(ctx, token, func(tx Store, account *Account, p *PlayerState) error {
		if product.Currency == "gems" {
			if p.Gems < product.Price {
				return ErrInsufficientFunds
			}
			p.Gems -= product.Price
		} else {
			if p.Points < product.Price {
				return ErrInsufficientFunds
			}
			p.Points -= product.Price
		}
		if err := applyRewards(p, product.Rewards); err != nil {
			return err
		}
		if err := saveChangedPlayer(ctx, tx, p); err != nil {
			return err
		}
		if err := s.addAuditTx(ctx, tx, account.Username, "shop.buy", productID); err != nil {
			return err
		}
		player = p
		return nil
	})
	return player, err
}

func (s *Service) ListMail(ctx context.Context, token string) ([]Mail, error) {
	var mails []Mail
	err := s.withAuth(ctx, token, func(_ Store, _ *Account, player *PlayerState) error {
		mails = append(mails, player.Mail...)
		sort.Slice(mails, func(i, j int) bool { return mails[i].ID > mails[j].ID })
		return nil
	})
	return mails, err
}

func (s *Service) ClaimMail(ctx context.Context, token string, mailID int64) (*PlayerState, error) {
	var player *PlayerState
	err := s.withAuth(ctx, token, func(tx Store, account *Account, p *PlayerState) error {
		index := -1
		for i := range p.Mail {
			if p.Mail[i].ID == mailID {
				index = i
				break
			}
		}
		if index < 0 {
			return ErrNotFound
		}
		mail := &p.Mail[index]
		wasRead := mail.Read
		mail.Read = true
		if !mail.Claimed {
			if err := applyRewards(p, mail.Rewards); err != nil {
				return err
			}
			mail.Claimed = true
			if err := saveChangedPlayer(ctx, tx, p); err != nil {
				return err
			}
			if err := s.addAuditTx(ctx, tx, account.Username, "mail.claim", fmt.Sprintf("mail=%d", mailID)); err != nil {
				return err
			}
		} else if !wasRead {
			// Marking an already-claimed mail as read is still a state change.
			if err := saveChangedPlayer(ctx, tx, p); err != nil {
				return err
			}
		}
		player = p
		return nil
	})
	return player, err
}

func (s *Service) ListChat(ctx context.Context, token, channel string, limit int) ([]ChatMessage, error) {
	channel = strings.TrimSpace(channel)
	if channel != "" && channel != "world" && channel != "alliance" {
		return nil, ErrInvalid
	}
	if limit <= 0 {
		limit = 50
	} else if limit > 100 {
		limit = 100
	}
	var messages []ChatMessage
	err := s.withAuth(ctx, token, func(tx Store, _ *Account, _ *PlayerState) error {
		var err error
		messages, err = tx.ListChat(ctx, channel, limit)
		return err
	})
	return messages, err
}

func (s *Service) SendChat(ctx context.Context, token, channel, body string) (*ChatMessage, error) {
	channel = strings.TrimSpace(channel)
	body = strings.TrimSpace(body)
	if (channel != "world" && channel != "alliance") || body == "" || utf8.RuneCountInString(body) > 200 || strings.ContainsRune(body, '\x00') {
		return nil, ErrInvalid
	}
	var message *ChatMessage
	err := s.withAuth(ctx, token, func(tx Store, account *Account, player *PlayerState) error {
		message = &ChatMessage{AccountID: account.ID, Nickname: player.Nickname, Channel: channel, Body: body, CreatedAt: s.now()}
		return tx.AddChat(ctx, message)
	})
	return message, err
}

func newOrderNo() (string, error) {
	buf := make([]byte, 8)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return fmt.Sprintf("LC%d_%s", time.Now().UnixNano()/1e6, hex.EncodeToString(buf)), nil
}

func (s *Service) CreateCheckout(ctx context.Context, token, productID, channel, successURL, cancelURL string) (*CheckoutResponse, error) {
	product := ProductByID(productID)
	if product == nil || !product.Active || product.Currency != "cash" {
		return nil, ErrInvalid
	}
	if channel == "" {
		channel = s.cfg.PaymentProvider
	}
	channel = strings.ToLower(strings.TrimSpace(channel))
	if channel == "" {
		return nil, fmt.Errorf("%w: no payment provider configured", ErrPayment)
	}
	if channel == "stripe" {
		var err error
		successURL, cancelURL, err = s.checkoutReturnURLs(successURL, cancelURL)
		if err != nil {
			return nil, err
		}
	}
	orderNo, err := newOrderNo()
	if err != nil {
		return nil, err
	}
	var order *Order
	err = s.withAuth(ctx, token, func(tx Store, account *Account, _ *PlayerState) error {
		order = &Order{OrderNo: orderNo, AccountID: account.ID, ProductID: product.ID, Channel: channel,
			AmountCents: product.Price, Status: OrderPending, Payload: make(map[string]string), CreatedAt: s.now(), UpdatedAt: s.now()}
		return tx.CreateOrder(ctx, order)
	})
	if err != nil {
		return nil, err
	}
	checkout, err := s.payments.CreateCheckout(ctx, order, product, successURL, cancelURL)
	if err != nil {
		_ = s.store.WithTx(ctx, func(tx Store) error {
			current, err := tx.OrderByNumber(ctx, order.OrderNo)
			if err != nil {
				return err
			}
			current.Status = OrderFailed
			current.UpdatedAt = s.now()
			return tx.SaveOrder(ctx, current)
		})
		return nil, err
	}
	order.ProviderRef = checkout.ProviderRef
	order.Payload = checkout.Payload
	if err := s.store.WithTx(ctx, func(tx Store) error {
		return tx.SaveOrder(ctx, order)
	}); err != nil {
		return nil, err
	}
	return &CheckoutResponse{Order: order, Checkout: checkout}, nil
}

func (s *Service) QueryOrder(ctx context.Context, token, orderNo string) (*Order, error) {
	var order *Order
	err := s.withAuth(ctx, token, func(tx Store, account *Account, _ *PlayerState) error {
		candidate, err := tx.OrderByNumber(ctx, orderNo)
		if err != nil {
			return err
		}
		if candidate.AccountID != account.ID {
			return ErrNotFound
		}
		order = candidate
		return nil
	})
	return order, err
}

func (s *Service) ConfirmMock(ctx context.Context, token, orderNo, mockToken string) (*Order, *PlayerState, error) {
	var order *Order
	var player *PlayerState
	err := s.withAuth(ctx, token, func(tx Store, account *Account, p *PlayerState) error {
		candidate, err := tx.OrderByNumber(ctx, orderNo)
		if err != nil {
			return err
		}
		storedToken := candidate.Payload["mock_token"]
		if candidate.AccountID != account.ID || candidate.Channel != "mock" || mockToken == "" || storedToken == "" || !SecureEqual(storedToken, mockToken) {
			return ErrUnauthorized
		}
		if err := s.applyOrderPaidTx(ctx, tx, candidate, candidate.AmountCents, "mock_"+candidate.OrderNo); err != nil {
			return err
		}
		updatedPlayer, err := s.ensurePlayerTx(ctx, tx, account)
		if err != nil {
			return err
		}
		order = candidate
		player = updatedPlayer
		return nil
	})
	return order, player, err
}

func (s *Service) applyOrderPaidTx(ctx context.Context, tx Store, order *Order, amountCents int64, providerRef string) error {
	if order.Status == OrderDelivered {
		return nil
	}
	if (order.Status != OrderPending && order.Status != OrderPaid) || amountCents != order.AmountCents {
		return ErrPayment
	}
	product := ProductByID(order.ProductID)
	if product == nil || !product.Active || product.Currency != "cash" || product.Price != order.AmountCents {
		return ErrPayment
	}
	account, err := tx.AccountByID(ctx, order.AccountID)
	if err != nil {
		return err
	}
	player, err := s.ensurePlayerTx(ctx, tx, account)
	if err != nil {
		return err
	}
	if err := applyRewards(player, product.Rewards); err != nil {
		return err
	}
	if err := saveChangedPlayer(ctx, tx, player); err != nil {
		return err
	}
	order.Status = OrderDelivered
	order.ProviderRef = providerRef
	order.UpdatedAt = s.now()
	if order.Payload == nil {
		order.Payload = make(map[string]string)
	}
	order.Payload["paid_at"] = s.now().UTC().Format(time.RFC3339)
	if err := tx.SaveOrder(ctx, order); err != nil {
		return err
	}
	if err := s.addAuditTx(ctx, tx, account.Username, "payment.delivered", order.OrderNo); err != nil {
		return err
	}
	return nil
}

func (s *Service) PaymentWebhook(ctx context.Context, providerName string, body []byte, header map[string]string) error {
	event, err := s.payments.VerifyWebhook(ctx, providerName, body, header)
	if err != nil {
		return err
	}
	if event.Status == "ignored" {
		return nil
	}
	if event.Status != "paid" {
		return ErrPayment
	}
	return s.store.WithTx(ctx, func(tx Store) error {
		order, err := tx.OrderByNumber(ctx, event.OrderNo)
		if err != nil {
			return err
		}
		if order.Channel != providerName || order.AmountCents != event.AmountCents || event.ProviderRef == "" {
			return ErrPayment
		}
		if order.ProviderRef != "" && order.ProviderRef != event.ProviderRef {
			return ErrPayment
		}
		return s.applyOrderPaidTx(ctx, tx, order, event.AmountCents, event.ProviderRef)
	})
}

func (s *Service) GMAuthorized(authorization string) bool {
	if s.cfg.GMToken == "" {
		return false
	}
	token := strings.TrimSpace(authorization)
	if strings.HasPrefix(strings.ToLower(token), "bearer ") {
		token = strings.TrimSpace(token[len("bearer "):])
	}
	return SecureEqual(token, s.cfg.GMToken)
}

func (s *Service) GMOverview(ctx context.Context) (Stats, error) {
	var stats Stats
	err := s.store.WithTx(ctx, func(tx Store) error {
		var err error
		stats, err = tx.Stats(ctx)
		return err
	})
	return stats, err
}

func (s *Service) GMAccounts(ctx context.Context, limit int) ([]Account, error) {
	var accounts []Account
	err := s.store.WithTx(ctx, func(tx Store) error {
		var err error
		accounts, err = tx.ListAccounts(ctx, limit)
		return err
	})
	return accounts, err
}

func (s *Service) GMSendMail(ctx context.Context, username, subject, body string, rewards map[string]int64) error {
	username = strings.TrimSpace(username)
	subject = strings.TrimSpace(subject)
	body = strings.TrimSpace(body)
	if username == "" || subject == "" || body == "" || utf8.RuneCountInString(subject) > 100 || utf8.RuneCountInString(body) > 2000 {
		return ErrInvalid
	}
	return s.store.WithTx(ctx, func(tx Store) error {
		account, err := tx.AccountByUsername(ctx, username)
		if err != nil {
			return err
		}
		player, err := s.ensurePlayerTx(ctx, tx, account)
		if err != nil {
			return err
		}
		// Validate rewards on a copy: mail rewards are applied only when claimed.
		validationPlayer := *player
		validationPlayer.Inventory = cloneRewards(player.Inventory)
		if err := applyRewards(&validationPlayer, rewards); err != nil {
			return err
		}
		player.Mail = append(player.Mail, Mail{ID: nextMailID(player), Sender: "GM", Subject: subject, Body: body,
			Rewards: cloneRewards(rewards), CreatedAt: s.now()})
		if err := saveChangedPlayer(ctx, tx, player); err != nil {
			return err
		}
		if err := s.addAuditTx(ctx, tx, "gm", "mail.send", username+"/"+subject); err != nil {
			return err
		}
		return nil
	})
}

func (s *Service) GMGrant(ctx context.Context, username string, rewards map[string]int64) error {
	username = strings.TrimSpace(username)
	if username == "" || len(rewards) == 0 {
		return ErrInvalid
	}
	return s.store.WithTx(ctx, func(tx Store) error {
		account, err := tx.AccountByUsername(ctx, username)
		if err != nil {
			return err
		}
		player, err := s.ensurePlayerTx(ctx, tx, account)
		if err != nil {
			return err
		}
		if err := applyRewards(player, rewards); err != nil {
			return err
		}
		if err := saveChangedPlayer(ctx, tx, player); err != nil {
			return err
		}
		if err := s.addAuditTx(ctx, tx, "gm", "wallet.grant", username); err != nil {
			return err
		}
		return nil
	})
}

func (s *Service) GMAudit(ctx context.Context, limit int) ([]AuditLog, error) {
	var entries []AuditLog
	err := s.store.WithTx(ctx, func(tx Store) error {
		var err error
		entries, err = tx.ListAudit(ctx, limit)
		return err
	})
	return entries, err
}
