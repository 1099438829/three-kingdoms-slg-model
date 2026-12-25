package middleware

import (
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/Unknwon/goconfig"
	"github.com/labstack/echo/v4"
	"slgserver/config"
)

func preserveCorsEnv(key string) func() {
	value, present := os.LookupEnv(key)
	return func() {
		if present {
			_ = os.Setenv(key, value)
		} else {
			_ = os.Unsetenv(key)
		}
	}
}

func useEmptyCorsConfig(t *testing.T) {
	t.Helper()
	old := config.File
	empty, err := goconfig.LoadFromData([]byte(""))
	if err != nil {
		t.Fatal(err)
	}
	config.File = empty
	t.Cleanup(func() { config.File = old })
}

func corsTestServer() *echo.Echo {
	e := echo.New()
	e.Use(Cors())
	e.GET("/resource", func(ctx echo.Context) error { return ctx.String(http.StatusOK, "ok") })
	return e
}

func corsRequest(e *echo.Echo, method, origin string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, "http://service.test/resource", nil)
	req.Header.Set("Origin", origin)
	recorder := httptest.NewRecorder()
	e.ServeHTTP(recorder, req)
	return recorder
}

func TestCorsDefaultsToSameOrigin(t *testing.T) {
	useEmptyCorsConfig(t)
	restore := preserveCorsEnv("HTTP_ALLOWED_ORIGINS")
	defer restore()
	if err := os.Unsetenv("HTTP_ALLOWED_ORIGINS"); err != nil {
		t.Fatal(err)
	}
	response := corsRequest(corsTestServer(), http.MethodGet, "https://unrelated.example")
	if response.Code != http.StatusOK {
		t.Fatalf("request failed: %d", response.Code)
	}
	if origin := response.Header().Get("Access-Control-Allow-Origin"); origin != "" {
		t.Fatalf("cross-origin request was allowed by default: %q", origin)
	}
}

func TestCorsAllowlistAndPreflight(t *testing.T) {
	useEmptyCorsConfig(t)
	restore := preserveCorsEnv("HTTP_ALLOWED_ORIGINS")
	defer restore()
	if err := os.Setenv("HTTP_ALLOWED_ORIGINS", "https://game.example.com, https://other.example.com"); err != nil {
		t.Fatal(err)
	}
	e := corsTestServer()
	allowed := corsRequest(e, http.MethodGet, "https://game.example.com")
	if got := allowed.Header().Get("Access-Control-Allow-Origin"); got != "https://game.example.com" {
		t.Fatalf("allowed origin missing: %q", got)
	}
	denied := corsRequest(e, http.MethodGet, "https://evil.example")
	if got := denied.Header().Get("Access-Control-Allow-Origin"); got != "" {
		t.Fatalf("unlisted origin was allowed: %q", got)
	}
	preflight := corsRequest(e, http.MethodOptions, "https://game.example.com")
	if preflight.Code != http.StatusNoContent {
		t.Fatalf("preflight returned %d", preflight.Code)
	}
	if !strings.Contains(preflight.Header().Get("Access-Control-Allow-Headers"), "X-Session-Token") {
		t.Fatal("preflight does not allow the session header")
	}
}

func TestCorsWildcardRequiresExplicitOptIn(t *testing.T) {
	useEmptyCorsConfig(t)
	restore := preserveCorsEnv("HTTP_ALLOWED_ORIGINS")
	defer restore()
	if err := os.Setenv("HTTP_ALLOWED_ORIGINS", "*"); err != nil {
		t.Fatal(err)
	}
	response := corsRequest(corsTestServer(), http.MethodGet, "https://any.example")
	if got := response.Header().Get("Access-Control-Allow-Origin"); got != "*" {
		t.Fatalf("explicit wildcard was not applied: %q", got)
	}
}
