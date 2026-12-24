package lifecycle

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"testing"
	"time"
)

func testService(t *testing.T, cfg Config) *Service {
	t.Helper()
	if cfg.SessionTTL == 0 {
		cfg.SessionTTL = time.Hour
	}
	return NewService(NewMemoryStore(), cfg)
}

func registerTestUser(t *testing.T, service *Service, username string) *AuthResponse {
	t.Helper()
	response, err := service.Register(context.Background(), username, "password123", username)
	if err != nil {
		t.Fatalf("register %s: %v", username, err)
	}
	if response.Account.ID <= 0 || response.Player.AccountID != response.Account.ID {
		t.Fatalf("account/player IDs were not assigned: %+v", response)
	}
	return response
}

func TestRegisterLoginShopAndMailAreTransactional(t *testing.T) {
	service := testService(t, Config{})
	ctx := context.Background()
	response := registerTestUser(t, service, "player_one")
	if _, err := service.Login(ctx, "player_one", "wrong-password"); err != ErrUnauthorized {
		t.Fatalf("wrong password should be unauthorized, got %v", err)
	}

	player, err := service.Buy(ctx, response.Token, "shop_food")
	if err != nil {
		t.Fatalf("buy: %v", err)
	}
	if player.Gems != 198 || player.Food != 60000 {
		t.Fatalf("unexpected shop balances: gems=%d food=%d", player.Gems, player.Food)
	}

	pointsBefore := player.Points
	player, err = service.ClaimMail(ctx, response.Token, 1)
	if err != nil {
		t.Fatalf("claim mail: %v", err)
	}
	if player.Points != pointsBefore+50 || player.Inventory["item_speedup_build"] != 4 {
		t.Fatalf("mail reward was not applied exactly once: %+v", player)
	}
	player, err = service.ClaimMail(ctx, response.Token, 1)
	if err != nil {
		t.Fatalf("second claim should be idempotent: %v", err)
	}
	if player.Points != pointsBefore+50 || player.Inventory["item_speedup_build"] != 4 {
		t.Fatalf("second claim duplicated rewards: %+v", player)
	}

	if err := service.Logout(ctx, response.Token); err != nil {
		t.Fatalf("logout: %v", err)
	}
	if _, err := service.Me(ctx, response.Token); err != ErrUnauthorized {
		t.Fatalf("logged-out token should be unauthorized, got %v", err)
	}
}

func TestMockCheckoutIsIdempotentAndOwned(t *testing.T) {
	service := testService(t, Config{PaymentAllowMock: true, PaymentProvider: "mock", MockSecret: "test-secret"})
	ctx := context.Background()
	first := registerTestUser(t, service, "buyer_one")
	second := registerTestUser(t, service, "buyer_two")

	checkout, err := service.CreateCheckout(ctx, first.Token, "pay_energy", "mock", "", "")
	if err != nil {
		t.Fatalf("create checkout: %v", err)
	}
	token := checkout.Checkout.Payload["mock_token"]
	if token == "" {
		t.Fatal("mock checkout token is empty")
	}
	if _, err := service.QueryOrder(ctx, second.Token, checkout.Order.OrderNo); err != ErrNotFound {
		t.Fatalf("another account must not read this order, got %v", err)
	}

	_, player, err := service.ConfirmMock(ctx, first.Token, checkout.Order.OrderNo, token)
	if err != nil {
		t.Fatalf("confirm mock payment: %v", err)
	}
	if player.Energy != 120 {
		t.Fatalf("payment reward missing: energy=%d", player.Energy)
	}
	_, player, err = service.ConfirmMock(ctx, first.Token, checkout.Order.OrderNo, token)
	if err != nil {
		t.Fatalf("second confirmation should be idempotent: %v", err)
	}
	if player.Energy != 120 {
		t.Fatalf("payment reward was duplicated: energy=%d", player.Energy)
	}
	order, err := service.QueryOrder(ctx, first.Token, checkout.Order.OrderNo)
	if err != nil || order.Status != OrderDelivered {
		t.Fatalf("order should be delivered: order=%+v err=%v", order, err)
	}
}

func TestGMMailDoesNotGrantBeforeClaim(t *testing.T) {
	service := testService(t, Config{})
	ctx := context.Background()
	response := registerTestUser(t, service, "mail_target")
	before, err := service.Me(ctx, response.Token)
	if err != nil {
		t.Fatal(err)
	}
	if err := service.GMSendMail(ctx, "mail_target", "活动奖励", "请点击领取", map[string]int64{"points": 100}); err != nil {
		t.Fatalf("send GM mail: %v", err)
	}
	after, err := service.Me(ctx, response.Token)
	if err != nil {
		t.Fatal(err)
	}
	if after.Points != before.Points {
		t.Fatalf("mail reward applied before claim: before=%d after=%d", before.Points, after.Points)
	}
	if err := service.GMSendMail(ctx, "mail_target", "非法奖励", "不应写入", map[string]int64{"points": -1}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("negative reward should be rejected, got %v", err)
	}
}

func TestMemoryStoreRollsBackFailedTransaction(t *testing.T) {
	store := NewMemoryStore()
	ctx := context.Background()
	err := store.WithTx(ctx, func(tx Store) error {
		if err := tx.CreateAccount(ctx, &Account{Username: "rollback_user", Nickname: "rollback", PasswordHash: "hash"}); err != nil {
			return err
		}
		return ErrInvalid
	})
	if err != ErrInvalid {
		t.Fatalf("expected rollback error, got %v", err)
	}
	if _, err := store.AccountByUsername(ctx, "rollback_user"); err != ErrNotFound {
		t.Fatalf("failed transaction was not rolled back: %v", err)
	}
}

func TestStripeWebhookSignature(t *testing.T) {
	provider := NewStripeProvider("sk_test", "whsec_test", "https://api.stripe.com")
	payload := []byte(`{"type":"checkout.session.completed","data":{"object":{"id":"cs_123","client_reference_id":"LC_1","amount_total":100,"payment_status":"paid"}}}`)
	timestamp := fmt.Sprintf("%d", time.Now().Unix())
	signature := HMACSHA256([]byte("whsec_test"), timestamp+"."+string(payload))
	event, err := provider.VerifyWebhook(context.Background(), payload, map[string]string{"Stripe-Signature": "t=" + timestamp + ",v1=" + signature})
	if err != nil {
		t.Fatalf("valid Stripe signature rejected: %v", err)
	}
	if event.OrderNo != "LC_1" || event.AmountCents != 100 || event.Status != "paid" {
		t.Fatalf("unexpected Stripe event: %+v", event)
	}
	if _, err := provider.VerifyWebhook(context.Background(), payload, map[string]string{"Stripe-Signature": "t=" + timestamp + ",v1=bad"}); err != ErrUnauthorized {
		t.Fatalf("invalid signature should be rejected, got %v", err)
	}
}

func TestPasswordHashDoesNotContainPlaintext(t *testing.T) {
	hash, err := HashPassword("password123")
	if err != nil {
		t.Fatal(err)
	}
	if hash == "password123" || !VerifyPassword("password123", hash) || VerifyPassword("wrong", hash) {
		t.Fatalf("password hash verification failed: %s", hash)
	}
}

func TestClaimMailPersistsReadState(t *testing.T) {
	service := testService(t, Config{})
	ctx := context.Background()
	response := registerTestUser(t, service, "read_target")
	if err := service.store.WithTx(ctx, func(tx Store) error {
		player, err := tx.GetPlayer(ctx, response.Account.ID)
		if err != nil {
			return err
		}
		player.Mail[0].Claimed = true
		player.Mail[0].Read = false
		return tx.SavePlayer(ctx, player)
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := service.ClaimMail(ctx, response.Token, 1); err != nil {
		t.Fatal(err)
	}
	player, err := service.Me(ctx, response.Token)
	if err != nil {
		t.Fatal(err)
	}
	if !player.Mail[0].Read || !player.Mail[0].Claimed {
		t.Fatalf("read/claimed state was not persisted: %+v", player.Mail[0])
	}
}

func TestPaymentWebhookBindsProviderReference(t *testing.T) {
	service := testService(t, Config{PaymentAllowMock: true, PaymentProvider: "mock", MockSecret: "test-secret"})
	ctx := context.Background()
	response := registerTestUser(t, service, "webhook_target")
	checkout, err := service.CreateCheckout(ctx, response.Token, "pay_energy", "mock", "", "")
	if err != nil {
		t.Fatal(err)
	}
	orderNo := checkout.Order.OrderNo
	wrongRef := "mock_some_other_order"
	wrongBody, _ := json.Marshal(map[string]interface{}{"order_no": orderNo, "trade_no": wrongRef, "amount_fen": 100})
	wrongSign := HMACSHA256([]byte("test-secret"), orderNo+"|"+wrongRef+"|100")
	wrongBody, _ = json.Marshal(map[string]interface{}{"order_no": orderNo, "trade_no": wrongRef, "amount_fen": 100, "sign": wrongSign})
	if err := service.PaymentWebhook(ctx, "mock", wrongBody, nil); !errors.Is(err, ErrPayment) {
		t.Fatalf("mismatched provider reference should be rejected, got %v", err)
	}
	ref := "mock_" + orderNo
	body, _ := json.Marshal(map[string]interface{}{"order_no": orderNo, "trade_no": ref, "amount_fen": 100})
	sign := HMACSHA256([]byte("test-secret"), orderNo+"|"+ref+"|100")
	body, _ = json.Marshal(map[string]interface{}{"order_no": orderNo, "trade_no": ref, "amount_fen": 100, "sign": sign})
	if err := service.PaymentWebhook(ctx, "mock", body, nil); err != nil {
		t.Fatalf("valid webhook rejected: %v", err)
	}
	player, err := service.Me(ctx, response.Token)
	if err != nil || player.Energy != 120 {
		t.Fatalf("webhook reward mismatch: player=%+v err=%v", player, err)
	}
}

func TestRewardOverflowRollsBack(t *testing.T) {
	service := testService(t, Config{})
	ctx := context.Background()
	response := registerTestUser(t, service, "overflow_target")
	before, err := service.Me(ctx, response.Token)
	if err != nil {
		t.Fatal(err)
	}
	if err := service.GMGrant(ctx, "overflow_target", map[string]int64{"points": maxRewardInt64}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("overflow should be rejected, got %v", err)
	}
	after, err := service.Me(ctx, response.Token)
	if err != nil {
		t.Fatal(err)
	}
	if after.Points != before.Points {
		t.Fatalf("overflow changed balance: before=%d after=%d", before.Points, after.Points)
	}
}

func TestCheckoutReturnURLsMatchAppURL(t *testing.T) {
	service := testService(t, Config{AppURL: "https://game.example.com"})
	success, cancel, err := service.checkoutReturnURLs("", "")
	if err != nil || success != "https://game.example.com/?payment=success" || cancel != "https://game.example.com/?payment=cancel" {
		t.Fatalf("default return URLs mismatch: %q %q %v", success, cancel, err)
	}
	if _, _, err := service.checkoutReturnURLs("https://evil.example/success", "https://game.example.com/cancel"); !errors.Is(err, ErrInvalid) {
		t.Fatalf("cross-origin return URL should be rejected, got %v", err)
	}
}
