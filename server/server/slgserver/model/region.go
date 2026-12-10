package model

// ============================================================================
// region.go —— v2 区域模型：不规则多边形 + 连续坐标（取代 HexCoord）
// 红线：无六边形网格；boundary 顶点驱动；点定位 ray-casting
// ============================================================================

import (
	"encoding/json"
	"fmt"
)

// Vec2 连续世界坐标
type Vec2 struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
}

// Region 不规则多边形区域
type Region struct {
	RegionId         string  `xorm:"region_id pk"`
	Boundary         string  `xorm:"boundary"` // JSON Vec2[]
	CentroidX        float64 `xorm:"centroid_x"`
	CentroidY        float64 `xorm:"centroid_y"`
	DimensionLevel   int     `xorm:"dimension_level"` // 2/3/4
	TerrainType      string  `xorm:"terrain_type"`    // grass/desert/water/mountain/oasis
	ResourceYield    int     `xorm:"resource_yield"`
	MovementSpeedMod float64 `xorm:"movement_speed_mod"`
	OwnerUnionId     int     `xorm:"owner_union_id"`
	Neighbors        string  `xorm:"neighbors"` // JSON []string 邻接表

	BoundaryArr []Vec2   `xorm:"-"`
	NeighborArr []string `xorm:"-"`
}

func (this *Region) TableName() string {
	return "tb_region" + fmt.Sprintf("_%d", ServerId)
}

func (this *Region) AfterSet(name string, cell interface{}) {
	// xorm hook 简化：在 mgr 加载时反序列化
}

func (this *Region) Parse() {
	this.BoundaryArr = make([]Vec2, 0)
	json.Unmarshal([]byte(this.Boundary), &this.BoundaryArr)
	this.NeighborArr = make([]string, 0)
	json.Unmarshal([]byte(this.Neighbors), &this.NeighborArr)
}

// Contains 点在多边形内（ray-casting），连续坐标点定位
func (this *Region) Contains(x, y float64) bool {
	pts := this.BoundaryArr
	inside := false
	n := len(pts)
	if n < 3 {
		return false
	}
	j := n - 1
	for i := 0; i < n; i++ {
		xi, yi := pts[i].X, pts[i].Y
		xj, yj := pts[j].X, pts[j].Y
		if (yi > y) != (yj > y) {
			if x < (xj-xi)*(y-yi)/(yj-yi)+xi {
				inside = !inside
			}
		}
		j = i
	}
	return inside
}

// March 自由行军（连续坐标，任意目标点）
type March struct {
	Id             int64   `xorm:"id pk autoincr"`
	ArmyId         int64   `xorm:"army_id"`
	RId            int     `xorm:"rid"`
	FromX          float64 `xorm:"from_x"`
	FromY          float64 `xorm:"from_y"`
	ToX            float64 `xorm:"to_x"`
	ToY            float64 `xorm:"to_y"`
	Path           string  `xorm:"path"` // JSON []Vec2 NavMesh路径
	Progress       float64 `xorm:"progress"`
	Speed          float64 `xorm:"speed"`
	State          string  `xorm:"state"` // moving/garrisoned/retreating/joining
	TargetRegionId string  `xorm:"target_region_id"`

	PathArr []Vec2 `xorm:"-"`
}

func (this *March) TableName() string {
	return "tb_march" + fmt.Sprintf("_%d", ServerId)
}

// RegionDimension v2 区域维度状态
type RegionDimension struct {
	RegionId       string  `xorm:"region_id pk"`
	DimensionLevel int     `xorm:"dimension_level"`
	BaseLevel      int     `xorm:"base_level"`
	StrikeByRId    int     `xorm:"strike_by_rid"`
	Suppression    float64 `xorm:"suppression"` // 初始1.0；每100守方能量-0.1
	ResistEnergy   int     `xorm:"resist_energy"`
	StrikeExpireAt int64   `xorm:"strike_expire_at"` // unix秒，10分钟
	AnchorUnionId  int     `xorm:"anchor_union_id"`
	AnchorExpireAt int64   `xorm:"anchor_expire_at"` // unix秒，2小时
	UpdatedAt      int64   `xorm:"updated_at"`
}

func (this *RegionDimension) TableName() string {
	return "tb_region_dimension" + fmt.Sprintf("_%d", ServerId)
}

// v2 常量
const (
	V2StrikeDuration = 600   // 10分钟
	V2AnchorDuration = 7200  // 2小时
	V2Dim4UpkeepHr   = 15    // 4D维持15/小时
	V2ResistPer100   = 0.1   // 每100能量压制率-0.1
	V2Res2DMult      = 1.3
	V2Def2DMult      = 0.6
	V2March4DMult    = 1.25
	V2Vision4DAdd    = 2
)

// V2FinalDefense 最终防御 = 基础 × (1-压制率) × 维度修正系数
// 无抵抗2D：dimCoef=0 → 归零；有抵抗2D：dimCoef=0.6
func V2FinalDefense(baseDef int, level int, suppression float64, resisted bool) int {
	if level != 2 {
		return baseDef
	}
	coef := V2Def2DMult
	if !resisted {
		coef = 0 // 3D→2D 无抵抗维度修正系数=0
	}
	return int(float64(baseDef) * (1 - suppression) * coef)
}
