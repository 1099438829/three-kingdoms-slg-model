package lifecycle

import (
	"context"
	"errors"
	"time"
)

// The lifecycle module deliberately has its own API models.  Keeping these
// models separate from the legacy xorm models makes the HTTP API usable by the
// web client without coupling it to a particular game-server shard.
const (
	OrderPending   = "pending"
	OrderPaid      = "paid"
	OrderDelivered = "delivered"
	OrderFailed    = "failed"
	OrderClosed    = "closed"
)

var (
	ErrNotFound          = errors.New("record not found")
	ErrConflict          = errors.New("record already exists")
	ErrUnauthorized      = errors.New("authentication required")
	ErrForbidden         = errors.New("permission denied")
	ErrInvalid           = errors.New("invalid parameter")
	ErrInsufficientFunds = errors.New("insufficient balance")
	ErrPayment           = errors.New("payment provider error")
)

type Account struct {
	ID           int64     `json:"id"`
	Username     string    `json:"username"`
	Nickname     string    `json:"nickname"`
	PasswordHash string    `json:"-"`
	Status       int       `json:"status"`
	CreatedAt    time.Time `json:"createdAt"`
}

type Session struct {
	TokenHash string    `json:"-"`
	AccountID int64     `json:"accountId"`
	CreatedAt time.Time `json:"createdAt"`
	ExpiresAt time.Time `json:"expiresAt"`
}

type Mail struct {
	ID        int64            `json:"id"`
	Sender    string           `json:"sender"`
	Subject   string           `json:"subject"`
	Body      string           `json:"body"`
	Rewards   map[string]int64 `json:"rewards"`
	Read      bool             `json:"read"`
	Claimed   bool             `json:"claimed"`
	CreatedAt time.Time        `json:"createdAt"`
}

// PlayerState is the durable aggregate used by the lifecycle API.  It contains
// the wallet and inventory as well as mail so a purchase, mail claim, or GM
// grant can be committed in one transaction.
type PlayerState struct {
	AccountID  int64            `json:"accountId"`
	Nickname   string           `json:"nickname"`
	Food       int64            `json:"food"`
	Wood       int64            `json:"wood"`
	Stone      int64            `json:"stone"`
	Gold       int64            `json:"gold"`
	Gems       int64            `json:"gems"`
	Points     int64            `json:"points"`
	Energy     int64            `json:"energy"`
	Tickets    int64            `json:"tickets"`
	SeasonCoin int64            `json:"seasonCoin"`
	SpeedupMin int64            `json:"speedupMin"`
	Inventory  map[string]int64 `json:"inventory"`
	Mail       []Mail           `json:"mail"`
	Version    int64            `json:"version"`
	UpdatedAt  time.Time        `json:"updatedAt"`
}

func NewPlayerState(account *Account) *PlayerState {
	now := time.Now()
	return &PlayerState{
		AccountID:  account.ID,
		Nickname:   account.Nickname,
		Food:       50000,
		Wood:       50000,
		Stone:      30000,
		Gold:       20000,
		Gems:       200,
		Points:     500,
		Energy:     100,
		Tickets:    5,
		SeasonCoin: 0,
		SpeedupMin: 30,
		Inventory: map[string]int64{
			"item_speedup_build": 3,
			"item_attack_boost":  2,
			"item_shield":        1,
		},
		Mail:      make([]Mail, 0),
		Version:   1,
		UpdatedAt: now,
	}
}

func (p *PlayerState) UnreadMail() int {
	n := 0
	for _, m := range p.Mail {
		if !m.Read {
			n++
		}
	}
	return n
}

type ChatMessage struct {
	ID        int64     `json:"id"`
	AccountID int64     `json:"accountId"`
	Nickname  string    `json:"nickname"`
	Channel   string    `json:"channel"`
	Body      string    `json:"body"`
	CreatedAt time.Time `json:"createdAt"`
}

type Order struct {
	OrderNo     string            `json:"orderNo"`
	AccountID   int64             `json:"accountId"`
	ProductID   string            `json:"productId"`
	Channel     string            `json:"channel"`
	AmountCents int64             `json:"amountCents"`
	Status      string            `json:"status"`
	ProviderRef string            `json:"providerRef"`
	Payload     map[string]string `json:"payload"`
	CreatedAt   time.Time         `json:"createdAt"`
	UpdatedAt   time.Time         `json:"updatedAt"`
}

type AuditLog struct {
	ID        int64     `json:"id"`
	Actor     string    `json:"actor"`
	Action    string    `json:"action"`
	Detail    string    `json:"detail"`
	CreatedAt time.Time `json:"createdAt"`
}

type Stats struct {
	Accounts        int `json:"accounts"`
	Players         int `json:"players"`
	Orders          int `json:"orders"`
	DeliveredOrders int `json:"deliveredOrders"`
	ChatMessages    int `json:"chatMessages"`
}

// Store is the persistence boundary for the lifecycle module.  All service
// operations that change state run inside WithTx.  MemoryStore provides the
// same transaction boundary for local development and tests; SQLStore provides
// the MySQL implementation used in deployed environments.
type Store interface {
	WithTx(ctx context.Context, fn func(Store) error) error

	CreateAccount(ctx context.Context, account *Account) error
	AccountByUsername(ctx context.Context, username string) (*Account, error)
	AccountByID(ctx context.Context, id int64) (*Account, error)
	ListAccounts(ctx context.Context, limit int) ([]Account, error)

	CreateSession(ctx context.Context, session *Session) error
	SessionByTokenHash(ctx context.Context, hash string) (*Session, error)
	DeleteSession(ctx context.Context, hash string) error
	DeleteSessionsForAccount(ctx context.Context, accountID int64) error

	GetPlayer(ctx context.Context, accountID int64) (*PlayerState, error)
	SavePlayer(ctx context.Context, player *PlayerState) error

	ListChat(ctx context.Context, channel string, limit int) ([]ChatMessage, error)
	AddChat(ctx context.Context, message *ChatMessage) error

	CreateOrder(ctx context.Context, order *Order) error
	OrderByNumber(ctx context.Context, orderNo string) (*Order, error)
	SaveOrder(ctx context.Context, order *Order) error
	ListOrders(ctx context.Context, accountID int64, limit int) ([]Order, error)

	AddAudit(ctx context.Context, entry *AuditLog) error
	ListAudit(ctx context.Context, limit int) ([]AuditLog, error)
	Stats(ctx context.Context) (Stats, error)
}
