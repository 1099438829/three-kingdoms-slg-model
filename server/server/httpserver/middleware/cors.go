package middleware

import (
	"os"
	"strings"

	"github.com/labstack/echo/v4"
	"slgserver/config"
)

// Cors applies one consistent set of headers and handles preflight requests.
// It deliberately does not force Content-Type: payment providers need to send
// their own text/plain or JSON responses.  Set HTTP_ALLOWED_ORIGINS (or
// httpserver.allowed_origins) to a comma-separated allowlist in production.
func Cors() echo.MiddlewareFunc {
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(ctx echo.Context) error {
			rsp := ctx.Response()
			rsp.Header().Add("Vary", "Origin")
			origin := ctx.Request().Header.Get("Origin")
			allowed := os.Getenv("HTTP_ALLOWED_ORIGINS")
			if allowed == "" {
				allowed = config.File.MustValue("httpserver", "allowed_origins", "")
			}
			if allowed == "" {
				// Local development default.  Production deployments should set an
				// explicit allowlist rather than relying on this fallback.
				allowed = "*"
			}
			if allowed == "*" {
				rsp.Header().Set("Access-Control-Allow-Origin", "*")
			} else if origin != "" {
				for _, candidate := range strings.Split(allowed, ",") {
					if strings.TrimSpace(candidate) == origin {
						rsp.Header().Set("Access-Control-Allow-Origin", origin)
						break
					}
				}
			}
			rsp.Header().Set("Access-Control-Allow-Headers", "Origin, X-Requested-With, Content-Type, Accept, Authorization, X-Session-Token")
			rsp.Header().Set("Access-Control-Allow-Methods", "GET, OPTIONS, POST, PUT, PATCH, DELETE")
			rsp.Header().Set("Access-Control-Max-Age", "600")
			if ctx.Request().Method == "OPTIONS" {
				return ctx.NoContent(204)
			}
			return next(ctx)
		}
	}
}
