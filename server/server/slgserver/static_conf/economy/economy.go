package economy

// ============================================================================
// economy.go —— 商品/广告位配置加载（贴 static_conf 风格）
// 位置：server/slgserver/static_conf/economy/economy.go
// 配置：data/conf/json/economy/economy.json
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

var Conf economyConf

type product struct {
	ProductId  string `json:"productId"`
	Name       string `json:"name"`
	AmountFen  int    `json:"amountFen"`
	Energy     int    `json:"energy"`
	Tickets    int    `json:"tickets"`
	SeasonCoin int    `json:"seasonCoin"`
	SpeedupMin int    `json:"speedupMin"`
	Gold       int    `json:"gold"`
	FirstBonus bool   `json:"firstBonus"`
}

type adPlacement struct {
	Placement  string `json:"placement"`
	DailyLimit int    `json:"dailyLimit"`
	Energy     int    `json:"energy"`
	Tickets    int    `json:"tickets"`
	SeasonCoin int    `json:"seasonCoin"`
	SpeedupMin int    `json:"speedupMin"`
}

type economyConf struct {
	Title    string        `json:"title"`
	Products []product     `json:"products"`
	Ads      []adPlacement `json:"ads"`
	PMap     map[string]product
	AMap     map[string]adPlacement
}

func (this *economyConf) Load() {
	jsonDir := config.File.MustValue("logic", "json_data", "../data/conf/")
	fileName := path.Join(jsonDir, "economy", "economy.json")
	jdata, err := ioutil.ReadFile(fileName)
	if err != nil {
		log.DefaultLog.Error("economy load file error", zap.Error(err), zap.String("file", fileName))
		os.Exit(0)
	}
	json.Unmarshal(jdata, this)
	this.PMap = make(map[string]product)
	for _, p := range this.Products {
		this.PMap[p.ProductId] = p
	}
	this.AMap = make(map[string]adPlacement)
	for _, a := range this.Ads {
		this.AMap[a.Placement] = a
	}
	fmt.Println("economy config loaded:", len(this.Products), "products,", len(this.Ads), "ad placements")
}

func (this *economyConf) Product(id string) *product {
	if p, ok := this.PMap[id]; ok {
		return &p
	}
	return nil
}

func (this *economyConf) Ad(placement string) *adPlacement {
	if a, ok := this.AMap[placement]; ok {
		return &a
	}
	return nil
}
