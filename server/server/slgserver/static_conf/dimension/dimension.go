package dimension

// ============================================================================
// dimension.go —— 维度系统配置加载（贴 slgserver static_conf 风格）
// 放到 server/slgserver/static_conf/dimension/dimension.go
// 配置文件：data/conf/json/dimension/dimension.json
// ============================================================================

import (
	"encoding/json"
	"fmt"
	"go.uber.org/zap"
	"io/ioutil"
	"os"
	"path"
	"slgserver/config"
	"slgserver/log"
)

var Dimension dimension

type d struct {
	DimLv      int     `json:"dimLv"`
	Name       string  `json:"name"`
	MultBoost  float64 `json:"multBoost"`  // 对低1维的倍率
	NeedExp    int     `json:"needExp"`    // 升到此维所需经验
	NeedEnergy int     `json:"needEnergy"` // 升到此维所需能量
}

type dimension struct {
	Title string `json:"title"`
	DArr  []d    `json:"list"`
	DMap  map[int]d
}

func (this *dimension) Load() {
	jsonDir := config.File.MustValue("logic", "json_data", "../data/conf/")
	fileName := path.Join(jsonDir, "dimension", "dimension.json")
	jdata, err := ioutil.ReadFile(fileName)
	if err != nil {
		log.DefaultLog.Error("dimension load file error",
			zap.Error(err),
			zap.String("file", fileName))
		os.Exit(0)
	}

	json.Unmarshal(jdata, this)
	this.DMap = make(map[int]d)
	for _, v := range this.DArr {
		this.DMap[v.DimLv] = v
	}
	fmt.Println(this)
}

// Get 取指定维度配置
func (this *dimension) Get(dimLv int) *d {
	c, ok := this.DMap[dimLv]
	if ok {
		return &c
	}
	return nil
}

// GetBoost 取指定维度对低1维的倍率
func (this *dimension) GetBoost(dimLv int) float64 {
	c, ok := this.DMap[dimLv]
	if ok {
		return c.MultBoost
	}
	return 1.0
}
