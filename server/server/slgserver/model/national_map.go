package model

type NationalMap struct {
	MId			int		`xorm:"mid"`
	X			int		`xorm:"x"`
	Y			int		`xorm:"y"`
	Type		int8	`xorm:"type"`
	Level		int8	`xorm:"level"`
	// DimensionLevel 地块维度态：1=已压平(2D)，大于1表示尚未被降维冲击压平。
	// 默认 0 视为未被压制（等价于原始维度态），action.dimensionStrike 会写 1。
	DimensionLevel int8 `xorm:"dimension_level"`
}


