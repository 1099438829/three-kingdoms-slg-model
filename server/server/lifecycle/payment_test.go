package lifecycle

import "testing"

func TestMockPaymentRequiresExplicitConfiguration(t *testing.T) {
	withoutSecret := NewPaymentManager(Config{PaymentAllowMock: true})
	if _, ok := withoutSecret.providers["mock"]; ok {
		t.Fatal("mock payment must not be enabled without a deployment secret")
	}
	withSecret := NewPaymentManager(Config{PaymentAllowMock: true, MockSecret: "test-secret"})
	if _, ok := withSecret.providers["mock"]; !ok {
		t.Fatal("explicitly configured mock payment should be registered")
	}
	disabled := NewPaymentManager(Config{PaymentAllowMock: false, MockSecret: "test-secret"})
	if _, ok := disabled.providers["mock"]; ok {
		t.Fatal("mock payment must remain disabled unless explicitly allowed")
	}
}
