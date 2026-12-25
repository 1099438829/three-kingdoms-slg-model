package lifecycle

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/labstack/echo/v4"
)

func testHTTPServer(service *Service) *echo.Echo {
	e := echo.New()
	RegisterRoutes(e.Group("/api/v1"), service)
	return e
}

func callAPI(t *testing.T, e *echo.Echo, method, path string, body interface{}, headers map[string]string) (int, map[string]interface{}) {
	t.Helper()
	var input bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&input).Encode(body); err != nil {
			t.Fatal(err)
		}
	}
	req := httptest.NewRequest(method, path, &input)
	req.Header.Set(echo.HeaderContentType, echo.MIMEApplicationJSON)
	for key, value := range headers {
		req.Header.Set(key, value)
	}
	recorder := httptest.NewRecorder()
	e.ServeHTTP(recorder, req)
	var response map[string]interface{}
	if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil {
		t.Fatalf("%s %s returned invalid JSON (%d): %s", method, path, recorder.Code, recorder.Body.String())
	}
	return recorder.Code, response
}

func responseData(t *testing.T, response map[string]interface{}) map[string]interface{} {
	t.Helper()
	data, ok := response["data"].(map[string]interface{})
	if !ok {
		t.Fatalf("response data is not an object: %#v", response)
	}
	return data
}

func registerHTTPUser(t *testing.T, e *echo.Echo, username string) (string, map[string]interface{}) {
	t.Helper()
	status, response := callAPI(t, e, http.MethodPost, "/api/v1/auth/register", map[string]interface{}{
		"username": username, "password": "password123", "nickname": username,
	}, nil)
	if status != http.StatusOK {
		t.Fatalf("register returned %d: %#v", status, response)
	}
	data := responseData(t, response)
	token, _ := data["token"].(string)
	if token == "" {
		t.Fatalf("register returned no token: %#v", data)
	}
	return token, data
}

func TestHTTPAccountShopMailChatAndGMFlow(t *testing.T) {
	service := testService(t, Config{GMToken: "gm-test-token"})
	e := testHTTPServer(service)
	token, _ := registerHTTPUser(t, e, "http_user")
	sessionHeaders := map[string]string{"X-Session-Token": token}

	status, response := callAPI(t, e, http.MethodGet, "/api/v1/me", nil, sessionHeaders)
	if status != http.StatusOK || responseData(t, response)["accountId"].(float64) <= 0 {
		t.Fatalf("me failed: %d %#v", status, response)
	}
	status, response = callAPI(t, e, http.MethodPost, "/api/v1/shop/buy", map[string]interface{}{"productId": "shop_food"}, sessionHeaders)
	if status != http.StatusOK || responseData(t, response)["gems"].(float64) != 198 {
		t.Fatalf("shop buy failed: %d %#v", status, response)
	}
	status, response = callAPI(t, e, http.MethodPost, "/api/v1/mail/1/claim", map[string]interface{}{}, sessionHeaders)
	if status != http.StatusOK || responseData(t, response)["points"].(float64) != 550 {
		t.Fatalf("mail claim failed: %d %#v", status, response)
	}
	status, response = callAPI(t, e, http.MethodPost, "/api/v1/chat", map[string]interface{}{"channel": "world", "body": "hello"}, sessionHeaders)
	if status != http.StatusOK {
		t.Fatalf("chat send failed: %d %#v", status, response)
	}
	status, response = callAPI(t, e, http.MethodGet, "/api/v1/chat?channel=world&limit=10", nil, sessionHeaders)
	messages, _ := response["data"].([]interface{})
	if status != http.StatusOK || len(messages) != 1 {
		t.Fatalf("chat list failed: %d %#v", status, response)
	}

	status, _ = callAPI(t, e, http.MethodGet, "/api/v1/gm/overview", nil, nil)
	if status != http.StatusForbidden {
		t.Fatalf("GM endpoint without token returned %d", status)
	}
	gmHeaders := map[string]string{"Authorization": "Bearer gm-test-token"}
	status, response = callAPI(t, e, http.MethodPost, "/api/v1/gm/grant", map[string]interface{}{
		"username": "http_user", "rewards": map[string]int64{"points": 10},
	}, gmHeaders)
	if status != http.StatusOK {
		t.Fatalf("GM grant failed: %d %#v", status, response)
	}
	status, response = callAPI(t, e, http.MethodGet, "/api/v1/me", nil, sessionHeaders)
	if status != http.StatusOK || responseData(t, response)["points"].(float64) != 560 {
		t.Fatalf("GM reward was not applied: %d %#v", status, response)
	}
	status, response = callAPI(t, e, http.MethodGet, "/api/v1/gm/overview", nil, gmHeaders)
	if status != http.StatusOK || responseData(t, response)["accounts"].(float64) != 1 {
		t.Fatalf("GM overview failed: %d %#v", status, response)
	}

	status, _ = callAPI(t, e, http.MethodPost, "/api/v1/auth/logout", map[string]interface{}{}, sessionHeaders)
	if status != http.StatusOK {
		t.Fatalf("logout failed: %d", status)
	}
	status, _ = callAPI(t, e, http.MethodGet, "/api/v1/me", nil, sessionHeaders)
	if status != http.StatusUnauthorized {
		t.Fatalf("logged-out token returned %d", status)
	}
}

func TestHTTPMockCheckoutFlow(t *testing.T) {
	service := testService(t, Config{PaymentAllowMock: true, PaymentProvider: "mock", MockSecret: "test-secret"})
	e := testHTTPServer(service)
	token, _ := registerHTTPUser(t, e, "http_buyer")
	headers := map[string]string{"X-Session-Token": token}
	status, response := callAPI(t, e, http.MethodPost, "/api/v1/checkout", map[string]interface{}{
		"productId": "pay_energy", "channel": "mock",
	}, headers)
	if status != http.StatusOK {
		t.Fatalf("checkout failed: %d %#v", status, response)
	}
	data := responseData(t, response)
	order := data["order"].(map[string]interface{})
	checkout := data["checkout"].(map[string]interface{})
	payload := checkout["payload"].(map[string]interface{})
	orderNo := order["orderNo"].(string)
	mockToken := payload["mock_token"].(string)
	status, response = callAPI(t, e, http.MethodPost, "/api/v1/checkout/mock/confirm", map[string]interface{}{
		"orderNo": orderNo, "mockToken": mockToken,
	}, headers)
	if status != http.StatusOK {
		t.Fatalf("mock confirmation failed: %d %#v", status, response)
	}
	confirmed := responseData(t, response)
	if confirmed["player"].(map[string]interface{})["energy"].(float64) != 120 {
		t.Fatalf("mock payment did not deliver energy: %#v", confirmed)
	}
	status, response = callAPI(t, e, http.MethodGet, "/api/v1/orders/"+orderNo, nil, headers)
	if status != http.StatusOK || responseData(t, response)["status"] != OrderDelivered {
		t.Fatalf("order query failed: %d %#v", status, response)
	}
}
