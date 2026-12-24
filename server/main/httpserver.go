package main

import (
	"log"
	"net/http"
	"os"
	"strings"

	"github.com/labstack/echo/v4"
	mw "github.com/labstack/echo/v4/middleware"
	"slgserver/config"
	"slgserver/db"
	"slgserver/server/httpserver/controller"
	"slgserver/server/httpserver/middleware"
	"slgserver/server/lifecycle"
)

func mysqlConfigured() bool {
	section, err := config.File.GetSection("mysql")
	if err != nil {
		return false
	}
	return strings.TrimSpace(section["host"]) != "" && strings.TrimSpace(section["dbname"]) != ""
}

func main() {
	storageMode := strings.ToLower(strings.TrimSpace(os.Getenv("SLG_STORAGE")))
	if storageMode == "" {
		storageMode = "auto"
	}
	if storageMode != "auto" && storageMode != "memory" && storageMode != "sql" {
		log.Fatalf("invalid SLG_STORAGE %q (want auto, memory, or sql)", storageMode)
	}

	configured := mysqlConfigured()
	useMemory := storageMode == "memory"
	if !useMemory {
		if storageMode == "sql" && !configured {
			log.Fatal("SLG_STORAGE=sql requires a [mysql] configuration")
		}
		if err := db.TestDB(); err != nil {
			if configured || storageMode == "sql" {
				log.Fatalf("database initialization failed: %v", err)
			}
			// An unconfigured local checkout remains usable as an offline API.
			// A configured production database never silently falls back.
			log.Printf("database is not configured; lifecycle API will use memory storage: %v", err)
			useMemory = true
		}
	}

	var store lifecycle.Store
	if useMemory || db.MasterDB == nil {
		store = lifecycle.NewMemoryStore()
	} else {
		sqlStore, err := lifecycle.NewSQLStore(db.StdMasterDB())
		if err != nil {
			if configured || storageMode == "sql" {
				log.Fatalf("lifecycle SQL initialization failed: %v", err)
			}
			log.Printf("lifecycle SQL initialization failed; using memory storage: %v", err)
			store = lifecycle.NewMemoryStore()
		} else {
			store = sqlStore
		}
	}
	service := lifecycle.NewService(store, lifecycle.ConfigFromEnv())

	e := echo.New()
	e.Use(mw.Recover())
	g := e.Group("")
	g.Use(middleware.Cors())
	new(controller.AccountController).RegisterRoutes(g)
	new(controller.PayNotifyController).RegisterRoutes(g)
	lifecycle.RegisterRoutes(g.Group("/api/v1"), service)
	e.GET("/health", func(ctx echo.Context) error {
		return ctx.JSON(http.StatusOK, map[string]string{"status": "ok"})
	})

	e.Server.Addr = getHttpAddr()
	log.Fatal(e.StartServer(e.Server))
}

func getHttpAddr() string {
	if addr := strings.TrimSpace(os.Getenv("HTTP_ADDR")); addr != "" {
		return addr
	}
	host := config.File.MustValue("httpserver", "host", "")
	if envHost := strings.TrimSpace(os.Getenv("HTTP_HOST")); envHost != "" {
		host = envHost
	}
	port := config.File.MustValue("httpserver", "port", "8088")
	if envPort := strings.TrimSpace(os.Getenv("PORT")); envPort != "" {
		port = envPort
	}
	return host + ":" + port
}
