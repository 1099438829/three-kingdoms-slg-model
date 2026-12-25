package lifecycle

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"time"

	mysqlDriver "github.com/go-sql-driver/mysql"
)

// SQLStore persists lifecycle data in MySQL.  A SQLStore with tx != nil is a
// transaction-scoped Store; all methods therefore use the same connection and
// commit/rollback boundary as the service operation.
type SQLStore struct {
	db *sql.DB
	tx *sql.Tx
}

func NewSQLStore(database *sql.DB) (*SQLStore, error) {
	if database == nil {
		return nil, fmt.Errorf("nil SQL database")
	}
	s := &SQLStore{db: database}
	if err := s.initSchema(); err != nil {
		return nil, err
	}
	return s, nil
}

func (s *SQLStore) initSchema() error {
	statements := []string{
		`CREATE TABLE IF NOT EXISTS lifecycle_accounts (
			id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
			username VARCHAR(64) NOT NULL,
			nickname VARCHAR(64) NOT NULL,
			password_hash VARCHAR(256) NOT NULL,
			status TINYINT NOT NULL DEFAULT 0,
			created_at DATETIME(6) NOT NULL,
			PRIMARY KEY (id), UNIQUE KEY uk_lifecycle_username (username)
		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
		`CREATE TABLE IF NOT EXISTS lifecycle_sessions (
			token_hash CHAR(64) NOT NULL,
			account_id BIGINT UNSIGNED NOT NULL,
			created_at DATETIME(6) NOT NULL,
			expires_at DATETIME(6) NOT NULL,
			PRIMARY KEY (token_hash), KEY idx_lifecycle_session_account (account_id)
		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
		`CREATE TABLE IF NOT EXISTS lifecycle_players (
			account_id BIGINT UNSIGNED NOT NULL,
			nickname VARCHAR(64) NOT NULL,
			state_json LONGTEXT NOT NULL,
			version BIGINT NOT NULL DEFAULT 1,
			updated_at DATETIME(6) NOT NULL,
			PRIMARY KEY (account_id)
		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
		`CREATE TABLE IF NOT EXISTS lifecycle_chat (
			id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
			account_id BIGINT UNSIGNED NOT NULL,
			nickname VARCHAR(64) NOT NULL,
			channel VARCHAR(16) NOT NULL,
			body VARCHAR(500) NOT NULL,
			created_at DATETIME(6) NOT NULL,
			PRIMARY KEY (id), KEY idx_lifecycle_chat_channel (channel, id)
		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
		`CREATE TABLE IF NOT EXISTS lifecycle_orders (
			order_no VARCHAR(80) NOT NULL,
			account_id BIGINT UNSIGNED NOT NULL,
			product_id VARCHAR(64) NOT NULL,
			channel VARCHAR(24) NOT NULL,
			amount_cents BIGINT NOT NULL,
			status VARCHAR(24) NOT NULL,
			provider_ref VARCHAR(128) NOT NULL DEFAULT '',
			payload_json LONGTEXT,
			created_at DATETIME(6) NOT NULL,
			updated_at DATETIME(6) NOT NULL,
			PRIMARY KEY (order_no), KEY idx_lifecycle_order_account (account_id, created_at)
		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
		`CREATE TABLE IF NOT EXISTS lifecycle_audit (
			id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
			actor VARCHAR(128) NOT NULL,
			action VARCHAR(80) NOT NULL,
			detail TEXT,
			created_at DATETIME(6) NOT NULL,
			PRIMARY KEY (id)
		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
	}
	for _, statement := range statements {
		if _, err := s.db.Exec(statement); err != nil {
			return fmt.Errorf("initialize lifecycle schema: %w", err)
		}
	}
	return nil
}

func (s *SQLStore) WithTx(ctx context.Context, fn func(Store) error) error {
	if s.tx != nil {
		return fn(s)
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	committed := false
	defer func() {
		if !committed {
			_ = tx.Rollback()
		}
	}()
	if err := fn(&SQLStore{tx: tx}); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	committed = true
	return nil
}

func (s *SQLStore) execContext(ctx context.Context, query string, args ...interface{}) (sql.Result, error) {
	if s.tx != nil {
		return s.tx.ExecContext(ctx, query, args...)
	}
	return s.db.ExecContext(ctx, query, args...)
}

func (s *SQLStore) queryContext(ctx context.Context, query string, args ...interface{}) (*sql.Rows, error) {
	if s.tx != nil {
		return s.tx.QueryContext(ctx, query, args...)
	}
	return s.db.QueryContext(ctx, query, args...)
}

func (s *SQLStore) queryRowContext(ctx context.Context, query string, args ...interface{}) *sql.Row {
	if s.tx != nil {
		return s.tx.QueryRowContext(ctx, query, args...)
	}
	return s.db.QueryRowContext(ctx, query, args...)
}

func notFound(err error) error {
	if err == sql.ErrNoRows {
		return ErrNotFound
	}
	return err
}

func mapSQLError(err error) error {
	var mysqlErr *mysqlDriver.MySQLError
	if errors.As(err, &mysqlErr) && mysqlErr.Number == 1062 {
		return ErrConflict
	}
	return err
}

func limitValue(limit int) int {
	if limit <= 0 {
		return 100
	}
	if limit > 1000 {
		return 1000
	}
	return limit
}

func (s *SQLStore) CreateAccount(ctx context.Context, account *Account) error {
	if account == nil || account.Username == "" {
		return ErrInvalid
	}
	if account.CreatedAt.IsZero() {
		account.CreatedAt = time.Now()
	}
	var result sql.Result
	var err error
	if account.ID == 0 {
		result, err = s.execContext(ctx,
			`INSERT INTO lifecycle_accounts (username, nickname, password_hash, status, created_at) VALUES (?, ?, ?, ?, ?)`,
			account.Username, account.Nickname, account.PasswordHash, account.Status, account.CreatedAt)
		if err == nil {
			account.ID, err = result.LastInsertId()
		}
	} else {
		result, err = s.execContext(ctx,
			`INSERT INTO lifecycle_accounts (id, username, nickname, password_hash, status, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
			account.ID, account.Username, account.Nickname, account.PasswordHash, account.Status, account.CreatedAt)
	}
	if err != nil {
		return mapSQLError(err)
	}
	_ = result
	return nil
}

type rowScanner interface {
	Scan(dest ...interface{}) error
}

func scanAccount(row rowScanner) (*Account, error) {
	account := &Account{}
	err := row.Scan(&account.ID, &account.Username, &account.Nickname, &account.PasswordHash, &account.Status, &account.CreatedAt)
	return account, notFound(err)
}

func (s *SQLStore) AccountByUsername(ctx context.Context, username string) (*Account, error) {
	return scanAccount(s.queryRowContext(ctx,
		`SELECT id, username, nickname, password_hash, status, created_at FROM lifecycle_accounts WHERE username = ?`, username))
}

func (s *SQLStore) AccountByID(ctx context.Context, id int64) (*Account, error) {
	return scanAccount(s.queryRowContext(ctx,
		`SELECT id, username, nickname, password_hash, status, created_at FROM lifecycle_accounts WHERE id = ?`, id))
}

func (s *SQLStore) ListAccounts(ctx context.Context, limit int) ([]Account, error) {
	rows, err := s.queryContext(ctx,
		`SELECT id, username, nickname, password_hash, status, created_at FROM lifecycle_accounts ORDER BY id DESC LIMIT ?`, limitValue(limit))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]Account, 0)
	for rows.Next() {
		var account Account
		if err := rows.Scan(&account.ID, &account.Username, &account.Nickname, &account.PasswordHash, &account.Status, &account.CreatedAt); err != nil {
			return nil, err
		}
		account.PasswordHash = ""
		out = append(out, account)
	}
	return out, rows.Err()
}

func (s *SQLStore) CreateSession(ctx context.Context, session *Session) error {
	if session == nil || session.TokenHash == "" || session.AccountID <= 0 {
		return ErrInvalid
	}
	if session.CreatedAt.IsZero() {
		session.CreatedAt = time.Now()
	}
	_, err := s.execContext(ctx,
		`INSERT INTO lifecycle_sessions (token_hash, account_id, created_at, expires_at) VALUES (?, ?, ?, ?)`,
		session.TokenHash, session.AccountID, session.CreatedAt, session.ExpiresAt)
	return mapSQLError(err)
}

func (s *SQLStore) SessionByTokenHash(ctx context.Context, hash string) (*Session, error) {
	session := &Session{}
	err := s.queryRowContext(ctx,
		`SELECT token_hash, account_id, created_at, expires_at FROM lifecycle_sessions WHERE token_hash = ?`, hash).
		Scan(&session.TokenHash, &session.AccountID, &session.CreatedAt, &session.ExpiresAt)
	return session, notFound(err)
}

func (s *SQLStore) DeleteSession(ctx context.Context, hash string) error {
	_, err := s.execContext(ctx, `DELETE FROM lifecycle_sessions WHERE token_hash = ?`, hash)
	return err
}

func (s *SQLStore) DeleteSessionsForAccount(ctx context.Context, accountID int64) error {
	_, err := s.execContext(ctx, `DELETE FROM lifecycle_sessions WHERE account_id = ?`, accountID)
	return err
}

func (s *SQLStore) GetPlayer(ctx context.Context, accountID int64) (*PlayerState, error) {
	query := `SELECT state_json, version, updated_at FROM lifecycle_players WHERE account_id = ?`
	if s.tx != nil {
		query += ` FOR UPDATE`
	}
	var raw []byte
	player := &PlayerState{}
	var version int64
	var updated time.Time
	err := s.queryRowContext(ctx, query, accountID).Scan(&raw, &version, &updated)
	if err != nil {
		return nil, notFound(err)
	}
	if err := json.Unmarshal(raw, player); err != nil {
		return nil, err
	}
	player.AccountID = accountID
	player.Version = version
	player.UpdatedAt = updated
	if player.Inventory == nil {
		player.Inventory = make(map[string]int64)
	}
	if player.Mail == nil {
		player.Mail = make([]Mail, 0)
	}
	return player, nil
}

func (s *SQLStore) SavePlayer(ctx context.Context, player *PlayerState) error {
	if player == nil || player.AccountID <= 0 {
		return ErrInvalid
	}
	if player.UpdatedAt.IsZero() {
		player.UpdatedAt = time.Now()
	}
	raw, err := json.Marshal(player)
	if err != nil {
		return err
	}
	_, err = s.execContext(ctx,
		`INSERT INTO lifecycle_players (account_id, nickname, state_json, version, updated_at)
		 VALUES (?, ?, ?, ?, ?)
		 ON DUPLICATE KEY UPDATE nickname = VALUES(nickname), state_json = VALUES(state_json), version = VALUES(version), updated_at = VALUES(updated_at)`,
		player.AccountID, player.Nickname, raw, player.Version, player.UpdatedAt)
	return err
}

func (s *SQLStore) ListChat(ctx context.Context, channel string, limit int) ([]ChatMessage, error) {
	query := `SELECT id, account_id, nickname, channel, body, created_at FROM lifecycle_chat`
	args := make([]interface{}, 0, 2)
	if channel != "" {
		query += ` WHERE channel = ?`
		args = append(args, channel)
	}
	query += ` ORDER BY id DESC LIMIT ?`
	args = append(args, limitValue(limit))
	rows, err := s.queryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	messages := make([]ChatMessage, 0)
	for rows.Next() {
		var message ChatMessage
		if err := rows.Scan(&message.ID, &message.AccountID, &message.Nickname, &message.Channel, &message.Body, &message.CreatedAt); err != nil {
			return nil, err
		}
		messages = append(messages, message)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	sort.Slice(messages, func(i, j int) bool { return messages[i].ID < messages[j].ID })
	return messages, nil
}

func (s *SQLStore) AddChat(ctx context.Context, message *ChatMessage) error {
	if message == nil || message.AccountID <= 0 || message.Body == "" {
		return ErrInvalid
	}
	if message.CreatedAt.IsZero() {
		message.CreatedAt = time.Now()
	}
	result, err := s.execContext(ctx,
		`INSERT INTO lifecycle_chat (account_id, nickname, channel, body, created_at) VALUES (?, ?, ?, ?, ?)`,
		message.AccountID, message.Nickname, message.Channel, message.Body, message.CreatedAt)
	if err != nil {
		return err
	}
	message.ID, err = result.LastInsertId()
	return err
}

func (s *SQLStore) CreateOrder(ctx context.Context, order *Order) error {
	if order == nil || order.OrderNo == "" {
		return ErrInvalid
	}
	if order.CreatedAt.IsZero() {
		order.CreatedAt = time.Now()
	}
	if order.UpdatedAt.IsZero() {
		order.UpdatedAt = order.CreatedAt
	}
	raw, err := json.Marshal(order.Payload)
	if err != nil {
		return err
	}
	_, err = s.execContext(ctx,
		`INSERT INTO lifecycle_orders (order_no, account_id, product_id, channel, amount_cents, status, provider_ref, payload_json, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		order.OrderNo, order.AccountID, order.ProductID, order.Channel, order.AmountCents, order.Status, order.ProviderRef, raw, order.CreatedAt, order.UpdatedAt)
	return mapSQLError(err)
}

func scanOrder(row rowScanner) (*Order, error) {
	order := &Order{}
	var payload []byte
	err := row.Scan(&order.OrderNo, &order.AccountID, &order.ProductID, &order.Channel, &order.AmountCents,
		&order.Status, &order.ProviderRef, &payload, &order.CreatedAt, &order.UpdatedAt)
	if err != nil {
		return nil, notFound(err)
	}
	order.Payload = make(map[string]string)
	if len(payload) > 0 {
		if err := json.Unmarshal(payload, &order.Payload); err != nil {
			return nil, err
		}
	}
	return order, nil
}

func (s *SQLStore) OrderByNumber(ctx context.Context, orderNo string) (*Order, error) {
	query := `SELECT order_no, account_id, product_id, channel, amount_cents, status, provider_ref, payload_json, created_at, updated_at
		FROM lifecycle_orders WHERE order_no = ?`
	if s.tx != nil {
		query += ` FOR UPDATE`
	}
	return scanOrder(s.queryRowContext(ctx, query, orderNo))
}

func (s *SQLStore) SaveOrder(ctx context.Context, order *Order) error {
	if order == nil || order.OrderNo == "" {
		return ErrInvalid
	}
	if order.UpdatedAt.IsZero() {
		order.UpdatedAt = time.Now()
	}
	raw, err := json.Marshal(order.Payload)
	if err != nil {
		return err
	}
	result, err := s.execContext(ctx,
		`UPDATE lifecycle_orders SET account_id = ?, product_id = ?, channel = ?, amount_cents = ?, status = ?, provider_ref = ?, payload_json = ?, updated_at = ? WHERE order_no = ?`,
		order.AccountID, order.ProductID, order.Channel, order.AmountCents, order.Status, order.ProviderRef, raw, order.UpdatedAt, order.OrderNo)
	if err != nil {
		return err
	}
	affected, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if affected == 0 {
		// MySQL reports zero affected rows when the UPDATE writes identical
		// values. Distinguish that idempotent case from a missing order.
		_, err = s.OrderByNumber(ctx, order.OrderNo)
		return err
	}
	return nil
}

func (s *SQLStore) ListOrders(ctx context.Context, accountID int64, limit int) ([]Order, error) {
	query := `SELECT order_no, account_id, product_id, channel, amount_cents, status, provider_ref, payload_json, created_at, updated_at FROM lifecycle_orders`
	args := make([]interface{}, 0, 2)
	if accountID > 0 {
		query += ` WHERE account_id = ?`
		args = append(args, accountID)
	}
	query += ` ORDER BY created_at DESC LIMIT ?`
	args = append(args, limitValue(limit))
	rows, err := s.queryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	orders := make([]Order, 0)
	for rows.Next() {
		order, err := scanOrder(rows)
		if err != nil {
			return nil, err
		}
		orders = append(orders, *order)
	}
	return orders, rows.Err()
}

func (s *SQLStore) AddAudit(ctx context.Context, entry *AuditLog) error {
	if entry == nil {
		return ErrInvalid
	}
	if entry.CreatedAt.IsZero() {
		entry.CreatedAt = time.Now()
	}
	result, err := s.execContext(ctx,
		`INSERT INTO lifecycle_audit (actor, action, detail, created_at) VALUES (?, ?, ?, ?)`,
		entry.Actor, entry.Action, entry.Detail, entry.CreatedAt)
	if err != nil {
		return err
	}
	entry.ID, err = result.LastInsertId()
	return err
}

func (s *SQLStore) ListAudit(ctx context.Context, limit int) ([]AuditLog, error) {
	rows, err := s.queryContext(ctx,
		`SELECT id, actor, action, detail, created_at FROM lifecycle_audit ORDER BY id DESC LIMIT ?`, limitValue(limit))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	entries := make([]AuditLog, 0)
	for rows.Next() {
		var entry AuditLog
		if err := rows.Scan(&entry.ID, &entry.Actor, &entry.Action, &entry.Detail, &entry.CreatedAt); err != nil {
			return nil, err
		}
		entries = append(entries, entry)
	}
	return entries, rows.Err()
}

func (s *SQLStore) count(ctx context.Context, query string, args ...interface{}) (int, error) {
	var n int
	err := s.queryRowContext(ctx, query, args...).Scan(&n)
	return n, err
}

func (s *SQLStore) Stats(ctx context.Context) (Stats, error) {
	var stats Stats
	var err error
	if stats.Accounts, err = s.count(ctx, `SELECT COUNT(*) FROM lifecycle_accounts`); err != nil {
		return stats, err
	}
	if stats.Players, err = s.count(ctx, `SELECT COUNT(*) FROM lifecycle_players`); err != nil {
		return stats, err
	}
	if stats.Orders, err = s.count(ctx, `SELECT COUNT(*) FROM lifecycle_orders`); err != nil {
		return stats, err
	}
	if stats.DeliveredOrders, err = s.count(ctx, `SELECT COUNT(*) FROM lifecycle_orders WHERE status = ?`, OrderDelivered); err != nil {
		return stats, err
	}
	if stats.ChatMessages, err = s.count(ctx, `SELECT COUNT(*) FROM lifecycle_chat`); err != nil {
		return stats, err
	}
	return stats, nil
}
