package db

import (
	"database/sql"
	"errors"
	"fmt"
	"os"
	"regexp"

	_ "github.com/go-sql-driver/mysql"
	"slgserver/config"
	"xorm.io/xorm"
	xormlog "xorm.io/xorm/log"
)

var MasterDB *xorm.Engine

var (
	ConnectDBErr = errors.New("connect db error")
	UseDBErr     = errors.New("use db error")
)

var sqlIdentifier = regexp.MustCompile(`^[A-Za-z0-9_]+$`)

// TestDB connects to MySQL, creates the configured database when necessary,
// and initializes the shared xorm engine.  Configuration and connection errors
// are returned to the caller instead of causing an init-time panic.
// MustTestDB preserves the fail-fast behavior of the legacy network services.
// New HTTP startup code uses TestDB directly so it can choose memory storage
// only when MySQL was not configured.
func MustTestDB() {
	if err := TestDB(); err != nil {
		panic(fmt.Sprintf("database initialization failed: %v", err))
	}
}

func TestDB() error {
	mysqlConfig, err := config.File.GetSection("mysql")
	if err != nil {
		return err
	}
	dbname := mysqlConfig["dbname"]
	charset := mysqlConfig["charset"]
	if !sqlIdentifier.MatchString(dbname) || !sqlIdentifier.MatchString(charset) {
		return fmt.Errorf("invalid mysql database name or charset")
	}
	tmpDSN := fmt.Sprintf("%s:%s@tcp(%s:%s)/?charset=%s&parseTime=True&loc=Local",
		mysqlConfig["user"], mysqlConfig["password"], mysqlConfig["host"], mysqlConfig["port"], charset)
	engine, err := xorm.NewEngine("mysql", tmpDSN)
	if err != nil {
		return err
	}
	defer engine.Close()
	if err = engine.Ping(); err != nil {
		return ConnectDBErr
	}
	if _, err = engine.Exec("USE `" + dbname + "`"); err != nil {
		if _, err = engine.Exec("CREATE DATABASE `" + dbname + "` DEFAULT CHARACTER SET `" + charset + "`"); err != nil {
			return UseDBErr
		}
		if _, err = engine.Exec("USE `" + dbname + "`"); err != nil {
			return UseDBErr
		}
	}
	return Init()
}

func Init() error {
	mysqlConfig, err := config.File.GetSection("mysql")
	if err != nil {
		return err
	}
	return initEngine(mysqlConfig)
}

func fillDsn(mysqlConfig map[string]string) string {
	return fmt.Sprintf("%s:%s@tcp(%s:%s)/%s?charset=%s&parseTime=True&loc=Local",
		mysqlConfig["user"], mysqlConfig["password"], mysqlConfig["host"], mysqlConfig["port"],
		mysqlConfig["dbname"], mysqlConfig["charset"])
}

// fillDns is kept for compatibility with older callers in this repository.
func fillDns(mysqlConfig map[string]string) string { return fillDsn(mysqlConfig) }

func initEngine(mysqlConfig map[string]string) error {
	if !sqlIdentifier.MatchString(mysqlConfig["dbname"]) || !sqlIdentifier.MatchString(mysqlConfig["charset"]) {
		return fmt.Errorf("invalid mysql database name or charset")
	}
	engine, err := xorm.NewEngine("mysql", fillDsn(mysqlConfig))
	if err != nil {
		return err
	}
	maxIdle := config.File.MustInt("mysql", "max_idle", 2)
	maxConn := config.File.MustInt("mysql", "max_conn", 10)
	engine.SetMaxIdleConns(maxIdle)
	engine.SetMaxOpenConns(maxConn)

	showSQL := config.File.MustBool("xorm", "show_sql", false)
	logLevel := config.File.MustInt("xorm", "log_level", 1)
	logFile := config.File.MustValue("xorm", "log_file", "")
	if logFile != "" {
		file, err := os.OpenFile(logFile, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0644)
		if err != nil {
			engine.Close()
			return err
		}
		engine.SetLogger(xormlog.NewSimpleLogger(file))
	}
	engine.SetLogLevel(xormlog.LogLevel(logLevel))
	engine.ShowSQL(showSQL)
	MasterDB = engine
	return nil
}

func StdMasterDB() *sql.DB {
	if MasterDB == nil {
		return nil
	}
	return MasterDB.DB().DB
}
