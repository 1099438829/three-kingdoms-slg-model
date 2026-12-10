package drama

// ============================================================================
// drama.go —— 短剧系统配置加载（贴 slgserver static_conf 风格）
// 放到 server/slgserver/static_conf/drama/drama.go
// 配置文件：data/conf/json/drama/drama.json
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

var Drama drama

type d struct {
	DramaId       int            `json:"dramaId"`
	Title         string         `json:"title"`
	StageType     int            `json:"stageType"`     // 1=占领地块 2=击败NPC 3=升维 4=联盟事件
	StageRefId    int            `json:"stageRefId"`    // 关卡节点ID
	VideoUrl      string         `json:"videoUrl"`      // CDN地址
	Duration      int            `json:"duration"`      // 秒
	SpeedupMin    int            `json:"speedupMin"`    // 加速分钟
	ResWood       int            `json:"res_wood"`
	ResGrain      int            `json:"res_grain"`
	ResStone      int            `json:"res_stone"`
	ResGold       int            `json:"res_gold"`
	GachaTickets  int            `json:"gachaTickets"`
	DimEnergy     int            `json:"dimEnergy"`
	UnlockOrder   int            `json:"unlockOrder"`
}

type drama struct {
	Title string `json:"title"`
	DArr  []d    `json:"list"`
	DMap  map[int]d
}

func (this *drama) Load() {
	jsonDir := config.File.MustValue("logic", "json_data", "../data/conf/")
	fileName := path.Join(jsonDir, "drama", "drama.json")
	jdata, err := ioutil.ReadFile(fileName)
	if err != nil {
		log.DefaultLog.Error("drama load file error",
			zap.Error(err),
			zap.String("file", fileName))
		os.Exit(0)
	}

	json.Unmarshal(jdata, this)
	this.DMap = make(map[int]d)
	for _, v := range this.DArr {
		this.DMap[v.DramaId] = v
	}
	fmt.Println(this)
}

// Get 取指定短剧配置
func (this *drama) Get(dramaId int) *d {
	c, ok := this.DMap[dramaId]
	if ok {
		return &c
	}
	return nil
}

// GetByStage 按关卡类型+节点ID 查找绑定的短剧
func (this *drama) GetByStage(stageType, refId int) *d {
	for _, v := range this.DArr {
		if v.StageType == stageType && v.StageRefId == refId {
			return &v
		}
	}
	return nil
}
