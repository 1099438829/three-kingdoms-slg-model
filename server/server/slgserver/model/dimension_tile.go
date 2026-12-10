package model

// ============================================================================
// dimension_tile.go —— 基准 1.1–1.3 地块维度状态模型
// dimension_level: 2=2D低维 3=3D标准 4=4D高维
// 降维冲击10分钟 / 反降维能量拉扯 / 维度锚定30分钟 / 到期回弹
// ============================================================================

import (
	"fmt"
	"time"
)

// 维度层级常量（基准）
const (
	Dim2D = 2
	Dim3D = 3
	Dim4D = 4
)

// 基准数值常量
const (
	StrikeCost       = 50   // 降维冲击能量成本（首免）
	StrikeDuration   = 600  // 2D持续秒（10分钟）
	AnchorCost       = 100  // 维度锚定成本
	AnchorDuration   = 1800 // 锚定秒（30分钟）
	ResistFullGap    = 100  // 守≥攻+100 完全抵抗
	Dim4UpkeepPerHr  = 10   // 4D维持能量/小时
	Res2DMult        = 1.3  // 2D资源+30%
	Def2DMult        = 0.6  // 2D基础防御-40%
	March4DMult      = 1.25 // 4D行军+25%
	Vision4DAdd      = 2    // 4D视野+2
)

// SuppressionRate 基准D6 拉扯显示值：S = clamp(0.5+(E_atk-E_def)/200, 0, 1)
func SuppressionRate(eAtk, eDef int) float64 {
	s := 0.5 + float64(eAtk-eDef)/200.0
	if s < 0 {
		return 0
	}
	if s > 1 {
		return 1
	}
	return s
}

// EffectiveSuppression 基准D6 战斗口径：无抵抗(E_def=0)时 S=1（防御归零碾压）；
// 有抵抗时按拉扯公式。两层口径分离，文档与代码一致。
func EffectiveSuppression(eAtk, eDef int) float64 {
	if eAtk > 0 && eDef == 0 {
		return 1
	}
	return SuppressionRate(eAtk, eDef)
}

// FinalDefense 基准D6：D_final = D_base ×0.6(2D) ×(1-S_eff)
func FinalDefense(baseDef int, level int, eAtk, eDef int) int {
	if level != Dim2D {
		return baseDef
	}
	s := EffectiveSuppression(eAtk, eDef)
	return int(float64(baseDef) * Def2DMult * (1 - s))
}

// TileDimension 地块维度状态（按服分表）
type TileDimension struct {
	Id             int64     `xorm:"id pk autoincr"`
	X              int       `xorm:"x"`
	Y              int       `xorm:"y"`
	DimensionLevel int       `xorm:"dimension_level"`
	BaseLevel      int       `xorm:"base_level"`
	StrikeByRId    int       `xorm:"strike_by_rid"`
	StrikeEnergy   int       `xorm:"strike_energy"`
	ResistEnergy   int       `xorm:"resist_energy"`
	StrikeExpireAt time.Time `xorm:"strike_expire_at"`
	AnchorUnionId  int       `xorm:"anchor_union_id"`
	AnchorExpireAt time.Time `xorm:"anchor_expire_at"`
	UpdatedAt      time.Time `xorm:"updated_at"`
}

func (this *TileDimension) TableName() string {
	return "tb_tile_dimension" + fmt.Sprintf("_%d", ServerId)
}

// IsAnchored 锚定生效中
func (this *TileDimension) IsAnchored(now time.Time) bool {
	return this.AnchorUnionId > 0 && now.Before(this.AnchorExpireAt)
}

// IsStruck 降维生效中
func (this *TileDimension) IsStruck(now time.Time) bool {
	return this.DimensionLevel == Dim2D && this.StrikeByRId > 0 && now.Before(this.StrikeExpireAt)
}
