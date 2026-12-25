package lifecycle

import (
	"context"
	"fmt"
	"sort"
	"sync"
	"time"
)

// MemoryStore is intentionally transactional at the Store boundary.  It is
// useful for local previews and tests, and makes accidental use of an
// unprotected read/modify/write sequence visible in service code.
type MemoryStore struct {
	mu sync.Mutex

	accounts    map[string]*Account
	sessions    map[string]*Session
	players     map[int64]*PlayerState
	chat        []ChatMessage
	orders      map[string]*Order
	audit       []AuditLog
	nextAccount int64
	nextChat    int64
	nextAudit   int64
}

func NewMemoryStore() *MemoryStore {
	return &MemoryStore{
		accounts:    make(map[string]*Account),
		sessions:    make(map[string]*Session),
		players:     make(map[int64]*PlayerState),
		chat:        make([]ChatMessage, 0),
		orders:      make(map[string]*Order),
		audit:       make([]AuditLog, 0),
		nextAccount: 1,
		nextChat:    1,
		nextAudit:   1,
	}
}

type memorySnapshot struct {
	accounts    map[string]*Account
	sessions    map[string]*Session
	players     map[int64]*PlayerState
	chat        []ChatMessage
	orders      map[string]*Order
	audit       []AuditLog
	nextAccount int64
	nextChat    int64
	nextAudit   int64
}

func (m *MemoryStore) snapshot() memorySnapshot {
	s := memorySnapshot{
		accounts: make(map[string]*Account, len(m.accounts)), sessions: make(map[string]*Session, len(m.sessions)),
		players: make(map[int64]*PlayerState, len(m.players)), chat: append([]ChatMessage(nil), m.chat...),
		orders: make(map[string]*Order, len(m.orders)), audit: append([]AuditLog(nil), m.audit...),
		nextAccount: m.nextAccount, nextChat: m.nextChat, nextAudit: m.nextAudit,
	}
	for key, value := range m.accounts {
		s.accounts[key] = cloneAccount(value)
	}
	for key, value := range m.sessions {
		s.sessions[key] = cloneSession(value)
	}
	for key, value := range m.players {
		s.players[key] = clonePlayer(value)
	}
	for key, value := range m.orders {
		s.orders[key] = cloneOrder(value)
	}
	return s
}

func (m *MemoryStore) restore(s memorySnapshot) {
	m.accounts, m.sessions, m.players = s.accounts, s.sessions, s.players
	m.chat, m.orders, m.audit = s.chat, s.orders, s.audit
	m.nextAccount, m.nextChat, m.nextAudit = s.nextAccount, s.nextChat, s.nextAudit
}

func (m *MemoryStore) WithTx(ctx context.Context, fn func(Store) error) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	snapshot := m.snapshot()
	committed := false
	// Restore on both errors and panics. A partially applied memory transaction
	// must never become visible to another request.
	defer func() {
		if !committed {
			m.restore(snapshot)
		}
	}()
	if err := fn(m); err != nil {
		return err
	}
	committed = true
	return nil
}

func cloneAccount(in *Account) *Account {
	if in == nil {
		return nil
	}
	out := *in
	return &out
}

func cloneSession(in *Session) *Session {
	if in == nil {
		return nil
	}
	out := *in
	return &out
}

func cloneMail(in Mail) Mail {
	out := in
	out.Rewards = cloneRewards(in.Rewards)
	return out
}

func cloneRewards(in map[string]int64) map[string]int64 {
	out := make(map[string]int64, len(in))
	for k, v := range in {
		out[k] = v
	}
	return out
}

func clonePlayer(in *PlayerState) *PlayerState {
	if in == nil {
		return nil
	}
	out := *in
	out.Inventory = cloneRewards(in.Inventory)
	out.Mail = make([]Mail, len(in.Mail))
	for i, m := range in.Mail {
		out.Mail[i] = cloneMail(m)
	}
	return &out
}

func cloneOrder(in *Order) *Order {
	if in == nil {
		return nil
	}
	out := *in
	out.Payload = make(map[string]string, len(in.Payload))
	for k, v := range in.Payload {
		out.Payload[k] = v
	}
	return &out
}

func (m *MemoryStore) CreateAccount(ctx context.Context, account *Account) error {
	if account == nil || account.Username == "" {
		return ErrInvalid
	}
	if _, ok := m.accounts[account.Username]; ok {
		return ErrConflict
	}
	out := cloneAccount(account)
	if out.ID == 0 {
		out.ID = m.nextAccount
		m.nextAccount++
	}
	for _, existing := range m.accounts {
		if existing.ID == out.ID {
			return ErrConflict
		}
	}
	if out.ID >= m.nextAccount {
		m.nextAccount = out.ID + 1
	}
	if out.CreatedAt.IsZero() {
		out.CreatedAt = time.Now()
	}
	// The service uses the generated ID immediately to create the player and
	// session, so write it back to the caller as SQLStore does.
	account.ID = out.ID
	account.CreatedAt = out.CreatedAt
	m.accounts[out.Username] = out
	return nil
}

func (m *MemoryStore) AccountByUsername(ctx context.Context, username string) (*Account, error) {
	account, ok := m.accounts[username]
	if !ok {
		return nil, ErrNotFound
	}
	return cloneAccount(account), nil
}

func (m *MemoryStore) AccountByID(ctx context.Context, id int64) (*Account, error) {
	for _, account := range m.accounts {
		if account.ID == id {
			return cloneAccount(account), nil
		}
	}
	return nil, ErrNotFound
}

func (m *MemoryStore) ListAccounts(ctx context.Context, limit int) ([]Account, error) {
	all := make([]Account, 0, len(m.accounts))
	for _, account := range m.accounts {
		all = append(all, *cloneAccount(account))
	}
	sort.Slice(all, func(i, j int) bool { return all[i].ID > all[j].ID })
	if limit > 0 && len(all) > limit {
		all = all[:limit]
	}
	return all, nil
}

func (m *MemoryStore) CreateSession(ctx context.Context, session *Session) error {
	if session == nil || session.TokenHash == "" || session.AccountID <= 0 {
		return ErrInvalid
	}
	if _, ok := m.sessions[session.TokenHash]; ok {
		return ErrConflict
	}
	out := cloneSession(session)
	if out.CreatedAt.IsZero() {
		out.CreatedAt = time.Now()
	}
	m.sessions[out.TokenHash] = out
	return nil
}

func (m *MemoryStore) SessionByTokenHash(ctx context.Context, hash string) (*Session, error) {
	session, ok := m.sessions[hash]
	if !ok {
		return nil, ErrNotFound
	}
	return cloneSession(session), nil
}

func (m *MemoryStore) DeleteSession(ctx context.Context, hash string) error {
	delete(m.sessions, hash)
	return nil
}

func (m *MemoryStore) DeleteSessionsForAccount(ctx context.Context, accountID int64) error {
	for hash, session := range m.sessions {
		if session.AccountID == accountID {
			delete(m.sessions, hash)
		}
	}
	return nil
}

func (m *MemoryStore) GetPlayer(ctx context.Context, accountID int64) (*PlayerState, error) {
	player, ok := m.players[accountID]
	if !ok {
		return nil, ErrNotFound
	}
	return clonePlayer(player), nil
}

func (m *MemoryStore) SavePlayer(ctx context.Context, player *PlayerState) error {
	if player == nil || player.AccountID <= 0 {
		return ErrInvalid
	}
	out := clonePlayer(player)
	if out.Version == 0 {
		out.Version = 1
	}
	if out.UpdatedAt.IsZero() {
		out.UpdatedAt = time.Now()
	}
	m.players[out.AccountID] = out
	return nil
}

func (m *MemoryStore) ListChat(ctx context.Context, channel string, limit int) ([]ChatMessage, error) {
	messages := make([]ChatMessage, 0)
	for _, message := range m.chat {
		if channel == "" || message.Channel == channel {
			messages = append(messages, message)
		}
	}
	sort.Slice(messages, func(i, j int) bool { return messages[i].ID < messages[j].ID })
	if limit > 0 && len(messages) > limit {
		messages = messages[len(messages)-limit:]
	}
	return append([]ChatMessage(nil), messages...), nil
}

func (m *MemoryStore) AddChat(ctx context.Context, message *ChatMessage) error {
	if message == nil || message.AccountID <= 0 || message.Body == "" {
		return ErrInvalid
	}
	out := *message
	out.ID = m.nextChat
	m.nextChat++
	if out.CreatedAt.IsZero() {
		out.CreatedAt = time.Now()
	}
	m.chat = append(m.chat, out)
	message.ID = out.ID
	message.CreatedAt = out.CreatedAt
	return nil
}

func (m *MemoryStore) CreateOrder(ctx context.Context, order *Order) error {
	if order == nil || order.OrderNo == "" {
		return ErrInvalid
	}
	if _, ok := m.orders[order.OrderNo]; ok {
		return ErrConflict
	}
	m.orders[order.OrderNo] = cloneOrder(order)
	return nil
}

func (m *MemoryStore) OrderByNumber(ctx context.Context, orderNo string) (*Order, error) {
	order, ok := m.orders[orderNo]
	if !ok {
		return nil, ErrNotFound
	}
	return cloneOrder(order), nil
}

func (m *MemoryStore) SaveOrder(ctx context.Context, order *Order) error {
	if order == nil || order.OrderNo == "" {
		return ErrInvalid
	}
	if _, ok := m.orders[order.OrderNo]; !ok {
		return ErrNotFound
	}
	m.orders[order.OrderNo] = cloneOrder(order)
	return nil
}

func (m *MemoryStore) ListOrders(ctx context.Context, accountID int64, limit int) ([]Order, error) {
	orders := make([]Order, 0)
	for _, order := range m.orders {
		if accountID == 0 || order.AccountID == accountID {
			orders = append(orders, *cloneOrder(order))
		}
	}
	sort.Slice(orders, func(i, j int) bool { return orders[i].CreatedAt.After(orders[j].CreatedAt) })
	if limit > 0 && len(orders) > limit {
		orders = orders[:limit]
	}
	return orders, nil
}

func (m *MemoryStore) AddAudit(ctx context.Context, entry *AuditLog) error {
	if entry == nil {
		return ErrInvalid
	}
	out := *entry
	out.ID = m.nextAudit
	m.nextAudit++
	if out.CreatedAt.IsZero() {
		out.CreatedAt = time.Now()
	}
	m.audit = append(m.audit, out)
	entry.ID = out.ID
	entry.CreatedAt = out.CreatedAt
	return nil
}

func (m *MemoryStore) ListAudit(ctx context.Context, limit int) ([]AuditLog, error) {
	out := append([]AuditLog(nil), m.audit...)
	sort.Slice(out, func(i, j int) bool { return out[i].ID > out[j].ID })
	if limit > 0 && len(out) > limit {
		out = out[:limit]
	}
	return out, nil
}

func (m *MemoryStore) Stats(ctx context.Context) (Stats, error) {
	stats := Stats{Accounts: len(m.accounts), Players: len(m.players), Orders: len(m.orders), ChatMessages: len(m.chat)}
	for _, order := range m.orders {
		if order.Status == OrderDelivered {
			stats.DeliveredOrders++
		}
	}
	return stats, nil
}

func (m *MemoryStore) String() string {
	return fmt.Sprintf("memory lifecycle store: %d accounts", len(m.accounts))
}
