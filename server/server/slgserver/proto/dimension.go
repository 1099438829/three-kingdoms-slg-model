package proto

// ============================================================================
// dimension.go —— 维度系统协议结构（贴 slgserver proto 风格：全 json tag）
// 放到 server/slgserver/proto/dimension.go
// ============================================================================

// DimTechNode 维度科技树单节点
type DimTechNode struct {
	NodeId   int    `json:"nodeId"`   // 节点ID
	DimLv    int    `json:"dimLv"`    // 所属维度等级
	Name     string `json:"name"`     // 节点名
	Unlocked bool   `json:"unlocked"` // 是否已解锁
}

// RoleDimension 角色维度信息（客户端同步用）
type RoleDimension struct {
	Id             int           `json:"id"`
	RId            int           `json:"rid"`
	DimLv          int           `json:"dimLv"`         // 当前维度 0-5
	DimExp         int           `json:"dimExp"`        // 维度经验
	TechTree       []*DimTechNode `json:"techTree"`     // 科技树
	UnlockedDramas []int         `json:"unlockedDramas"` // 解锁的短剧ID
}

// DimConfig 维度配置（配置表）
type DimConfig struct {
	DimLv      int    `json:"dimLv"`
	Name       string `json:"name"`
	MultBoost  float64 `json:"multBoost"` // 对低1维的倍率
	NeedExp    int    `json:"needExp"`    // 升到此维所需经验
	NeedEnergy int    `json:"needEnergy"` // 升到此维所需能量
}

// GetDimConfig 取指定维度配置（由 static_conf 注入，见 static_conf/dimension）
var DimConfigMap map[int]*DimConfig

func GetDimConfig(lv int) *DimConfig {
	if DimConfigMap == nil {
		return nil
	}
	return DimConfigMap[lv]
}

// ============================================================================
// 请求/响应消息（与 controller 对应）
// ============================================================================

// MyDimensionReq 我的维度信息
type MyDimensionReq struct{}

type MyDimensionRsp struct {
	Dimension RoleDimension `json:"dimension"`
}

// UpgradeDimensionReq 升维请求
type UpgradeDimensionReq struct{}

type UpgradeDimensionRsp struct {
	NewDimLv   int  `json:"newDimLv"`   // 新维度等级
	MultBoost  float64 `json:"multBoost"` // 新倍率
	DramaIds   []int `json:"dramaIds"`   // 升维解锁的短剧ID
}

// ============================================================================
// 短剧相关 proto
// ============================================================================

// DramaInfo 单集短剧信息
type DramaInfo struct {
	DramaId    int    `json:"dramaId"`
	Title      string `json:"title"`
	Duration   int    `json:"duration"`   // 时长（秒）
	IsUnlocked bool   `json:"isUnlocked"` // 是否已解锁
	IsWatched  bool   `json:"isWatched"`  // 是否已看
	Reward     *DramaReward `json:"reward,omitempty"` // 奖励预览（未看的才返回）
}

// DramaReward 短剧奖励
type DramaReward struct {
	SpeedupMin   int            `json:"speedupMin"`   // 加速分钟
	Resources    map[string]int `json:"resources"`    // 资源 {wood, grain, stone, gold}
	GachaTickets int            `json:"gachaTickets"` // 抽卡券
	DimEnergy    int            `json:"dimEnergy"`    // 维度能量
}

// MyDramaListReq 我的短剧列表
type MyDramaListReq struct{}

type MyDramaListRsp struct {
	Dramas []DramaInfo `json:"dramas"`
}

// WatchDramaReq 观看短剧（解锁详情/开始观看）
type WatchDramaReq struct {
	DramaId int `json:"dramaId"`
}

type WatchDramaRsp struct {
	VideoUrl string      `json:"videoUrl"` // 视频CDN地址
	Duration int         `json:"duration"` // 时长
	Reward   DramaReward `json:"reward"`   // 奖励预览
}

// FinishDramaReq 完成观看（领奖）
type FinishDramaReq struct {
	DramaId        int `json:"dramaId"`
	WatchDuration  int `json:"watchDuration"` // 实际观看秒数
}

type FinishDramaRsp struct {
	Reward       DramaReward `json:"reward"`
	IsFirstWatch bool        `json:"isFirstWatch"`
	NextDramaId  int         `json:"nextDramaId"`  // 下一集ID，-1无
	NextHint     string      `json:"nextHint"`     // 下一集解锁提示
}
