package config

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"github.com/Unknwon/goconfig"
)

var (
	File *goconfig.ConfigFile
	// ROOT is the server directory containing data/conf, not the repository
	// root.  SLG_ROOT can override it for container and test deployments.
	ROOT string
)

const mainIniPath = "data/conf/env.ini"

func init() {
	ROOT = detectRoot()
	configPath := os.Getenv("SLG_CONFIG_PATH")
	if configPath == "" {
		configPath = filepath.Join(ROOT, mainIniPath)
	}
	var err error
	File, err = goconfig.LoadConfigFile(configPath)
	if err != nil {
		// A missing optional configuration must not prevent the HTTP process from
		// starting in memory mode.  Database-backed services will report their own
		// configuration error when they try to connect.
		fmt.Println("load config file error (continuing with defaults):", err)
		File, _ = goconfig.LoadFromData([]byte(""))
	}
	if err = loadIncludeFiles(); err != nil {
		fmt.Println("load include files error:", err)
	}
	go signalReload()
}

func detectRoot() string {
	if root := os.Getenv("SLG_ROOT"); root != "" {
		return root
	}
	if executable, err := exec.LookPath(os.Args[0]); err == nil {
		if absolute, err := filepath.Abs(executable); err == nil {
			candidate := filepath.Dir(filepath.Dir(absolute))
			if fileExist(filepath.Join(candidate, "data", "conf")) {
				return candidate
			}
		}
	}
	if cwd, err := os.Getwd(); err == nil {
		candidates := []string{cwd, filepath.Join(cwd, "server"), filepath.Dir(cwd)}
		for _, candidate := range candidates {
			if fileExist(filepath.Join(candidate, "data", "conf")) {
				return candidate
			}
		}
		return cwd
	}
	return "."
}

func currentConfigPath() string {
	if path := os.Getenv("SLG_CONFIG_PATH"); path != "" {
		return path
	}
	return filepath.Join(ROOT, mainIniPath)
}

func ReloadConfigFile() {
	loaded, err := goconfig.LoadConfigFile(currentConfigPath())
	if err != nil {
		fmt.Println("reload config file, error:", err)
		return
	}
	File = loaded
	if err = loadIncludeFiles(); err != nil {
		fmt.Println("reload files include files error:", err)
		return
	}
	fmt.Println("reload config file successfully!")
}

func SaveConfigFile() error {
	path := currentConfigPath()
	if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
		return err
	}
	if err := goconfig.SaveConfigFile(File, path); err != nil {
		fmt.Println("save config file error:", err)
		return err
	}
	fmt.Println("save config file successfully!")
	return nil
}

func loadIncludeFiles() error {
	includeFile := File.MustValue("include_files", "path", "")
	if includeFile == "" {
		return nil
	}
	files := make([]string, 0)
	for _, name := range strings.Split(includeFile, ",") {
		if name = strings.TrimSpace(name); name != "" {
			files = append(files, name)
		}
	}
	if len(files) == 0 {
		return nil
	}
	return File.AppendFiles(files...)
}

func fileExist(filename string) bool {
	_, err := os.Stat(filename)
	return err == nil
}
