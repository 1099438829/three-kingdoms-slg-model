package mgr

import (
	"os"
	"testing"
)

func preservePaymentEnv(key string) func() {
	value, present := os.LookupEnv(key)
	return func() {
		if present {
			_ = os.Setenv(key, value)
		} else {
			_ = os.Unsetenv(key)
		}
	}
}

func TestMockPaymentRequiresOptInAndEnvironmentSecret(t *testing.T) {
	restoreAllow := preservePaymentEnv("PAYMENT_ALLOW_MOCK")
	restoreSecret := preservePaymentEnv("PAYMENT_MOCK_SECRET")
	defer restoreAllow()
	defer restoreSecret()

	if err := os.Setenv("PAYMENT_ALLOW_MOCK", "0"); err != nil {
		t.Fatal(err)
	}
	if err := os.Setenv("PAYMENT_MOCK_SECRET", "test-secret"); err != nil {
		t.Fatal(err)
	}
	if verifierOf("mock") != nil {
		t.Fatal("mock payment must be disabled by default")
	}

	if err := os.Setenv("PAYMENT_ALLOW_MOCK", "1"); err != nil {
		t.Fatal(err)
	}
	if err := os.Setenv("PAYMENT_MOCK_SECRET", ""); err != nil {
		t.Fatal(err)
	}
	if verifierOf("mock") != nil {
		t.Fatal("mock payment must not use an empty or hardcoded secret")
	}

	if err := os.Setenv("PAYMENT_MOCK_SECRET", "test-secret"); err != nil {
		t.Fatal(err)
	}
	verifier := verifierOf("mock")
	if verifier == nil {
		t.Fatal("explicitly configured mock payment should be available")
	}
	params := map[string]string{
		"order_no": "order-1", "trade_no": "trade-1", "amount_fen": "100",
	}
	params["sign"] = mockSignature("test-secret", params["order_no"], params["trade_no"])
	if tradeNo, ok := verifier.Verify(params); !ok || tradeNo != "trade-1" {
		t.Fatalf("valid HMAC callback was rejected: tradeNo=%q ok=%v", tradeNo, ok)
	}
	params["sign"] = "not-a-valid-signature"
	if _, ok := verifier.Verify(params); ok {
		t.Fatal("invalid HMAC callback was accepted")
	}
	params["sign"] = mockSignature("test-secret", params["order_no"], params["trade_no"])
	delete(params, "amount_fen")
	if _, ok := verifier.Verify(params); ok {
		t.Fatal("callback without an amount must be rejected")
	}
}

func TestUnimplementedPaymentChannelsAreNotOrderable(t *testing.T) {
	if verifierOf("wechat") != nil || verifierOf("alipay") != nil {
		t.Fatal("unimplemented production channels must not create orders")
	}
}
