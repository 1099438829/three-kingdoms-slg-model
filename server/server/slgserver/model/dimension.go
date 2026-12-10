package model

// ============================================================================
// dimension.go —— 维度系统数据模型（贴合 slgserver 真实风格）
//
// 对接说明（放进真实仓库后）：
//   1. 文件放到  server/slgserver/model/dimension.go
//   2. 本文件与原 model 包内 general.go / role_attribute.go 的写法完全一致：
//      - xorm 标签 + 按 ServerId 分表
//      - 异步 DB 写入队列（chan + 后台 goroutine running()）
//      - ToProto() 返回 proto 结构
//   3. 只在原表上「加列」最小化侵入：
//      tb_role_res 加 dim_energy 列（维度能量）
// ============================================================================

import (
	"encoding/json"
	"fmt"
	"go.uber.org/zap"
	"slgserver/db"
	"slgserver/log"
	"slgserver/net"
	"slgserver/server/slgserver/proto"
	"xorm.io/xorm"
)

// 维度等级常量：对应《降维之战》6 级维度
const (
	DimLv0Material = 0 // 三维·物质界
	DimLv1Quantum  = 1 // 四维·量子界
	DimLv2Light    = 2 // 五维·光维界
	DimLv3God      = 3 // 六维·神维界
	DimLv4Fate     = 4 // 七维·命运界
	DimLv5Singual  = 5 // 零维·奇点
)

// ============================================================================
// 异步 DB 写入队列（与 generalDBMgr 同款）
// ============================================================================
var dbDimensionMgr *dimensionDBMgr

func init() {
	dbDimensionMgr = &dimensionDBMgr{dims: make(chan *RoleDimension, 100)}
	go dbDimensionMgr.running()
}

type dimensionDBMgr struct {
	dims chan *RoleDimension
}

func (this *dimensionDBMgr) running() {
	for true {
		select {
		case d := <-this.dims:
			if d.Id > 0 && d.RId > 0 {
				_, err := db.MasterDB.Table(d).ID(d.Id).Cols(
					"dim_lv", "dim_exp", "tech_tree", "unlocked_dramas").Update(d)
				if err != nil {
					log.DefaultLog.Warn("db error", zap.Error(err))
				}
			} else {
				log.DefaultLog.Warn("update dimension fail, because id <= 0")
			}
		}
	}
}

func (this *dimensionDBMgr) push(d *RoleDimension) {
	this.dims <- d
}

// ============================================================================
// RoleDimension 角色维度数据（按服分表）
// ============================================================================
type RoleDimension struct {
	Id             int    `xorm:"id pk autoincr"`
	RId            int    `xorm:"rid"`
	DimLv          int    `xorm:"dim_lv"`            // 当前维度等级 0-5
	DimExp         int    `xorm:"dim_exp"`           // 当前维度经验
	TechTree       string `xorm:"tech_tree"`         // 科技树节点 JSON
	UnlockedDramas string `xorm:"unlocked_dramas"`   // 升维解锁的短剧ID JSON
	TechTreeArray  []*proto.DimTechNode   `xorm:"-"` // 运行时科技树
	UnlockedArr    []int                  `xorm:"-"` // 运行时解锁短剧
}

func (this *RoleDimension) TableName() string {
	return "tb_dimension" + fmt.Sprintf("_%d", ServerId)
}

// ============================================================================
// getter：维度战力倍率（核心降维逻辑）
// ============================================================================
// GetDimMultiplier 计算攻击方对防守方的维度倍率
// atkDim: 攻击方维度, defDim: 防守方维度
// 返回值含义：>1 高维碾压, =1 平级, <1 低维被压制
func GetDimMultiplier(atkDim, defDim int) float64 {
	diff := atkDim - defDim
	if diff == 0 {
		return 1.0
	}

	if diff > 0 {
		// 高维打低维：查维度倍率表
		return getDimBoostTable(diff)
	}

	// 低维打高维：取倒数 × 0.3 惩罚
	boost := getDimBoostTable(-diff)
	return (1.0 / boost) * 0.3
}

// getDimBoostTable 维度差对应的倍率（对应设计文档 02_技术_数值_脚本方案.md）
func getDimBoostTable(diff int) float64 {
	switch diff {
	case 1:
		return 1.5
	case 2:
		return 2.5
	case 3:
		return 4.0
	case 4:
		return 7.0
	case 5:
		return 15.0
	default:
		if diff > 5 {
			return 15.0
		}
		return 1.0
	}
}

// ============================================================================
// 升维判定
// ============================================================================
// CanUpgrade 判断是否满足升维条件
// curExp: 当前维度经验, curLv: 当前维度等级, energy: 维度能量
// 返回：是否可升维、所需能量、所需经验
func CanUpgrade(curLv int, curExp int, energy int) (bool, int, int) {
	cfg := proto.GetDimConfig(curLv + 1)
	if cfg == nil {
		return false, 0, 0 // 已满级
	}
	if curExp < cfg.NeedExp || energy < cfg.NeedEnergy {
		return false, cfg.NeedEnergy, cfg.NeedExp
	}
	return true, cfg.NeedEnergy, cfg.NeedExp
}

// ============================================================================
// proto 结构（与 model 解耦，遵循原仓库 model→proto 转换模式）
// ============================================================================
// 注：实际 proto 定义见 proto/dimension.go，这里只做 ToProto 转换
func (this *RoleDimension) ToProto() interface{} {
	p := proto.RoleDimension{}
	p.Id = this.Id
	p.RId = this.RId
	p.DimLv = this.DimLv
	p.DimExp = this.DimExp
	p.TechTree = this.TechTreeArray
	p.UnlockedDramas = this.UnlockedArr
	return p
}

// AfterSet 处理 JSON 字段反序列化（与 general.go AfterSet 同款）
func (this *RoleDimension) AfterSet(name string, cell xorm.Cell) {
	if name == "tech_tree" {
		this.TechTreeArray = make([]*proto.DimTechNode, 0)
		if cell != nil {
			gs, ok := (*cell).([]uint8)
			if ok {
				json.Unmarshal(gs, &this.TechTreeArray)
			}
		}
	}
	if name == "unlocked_dramas" {
		this.UnlockedArr = make([]int, 0)
		if cell != nil {
			gs, ok := (*cell).([]uint8)
			if ok {
				json.Unmarshal(gs, &this.UnlockedArr)
			}
		}
	}
}

// beforeModify 序列化运行时数组到存储字段
func (this *RoleDimension) beforeModify() {
	data, _ := json.Marshal(this.TechTreeArray)
	this.TechTree = string(data)

	data2, _ := json.Marshal(this.UnlockedArr)
	this.UnlockedDramas = string(data2)
}

func (this *RoleDimension) BeforeInsert() {
	this.beforeModify()
}

func (this *RoleDimension) BeforeUpdate() {
	this.beforeModify()
}

// ============================================================================
// 推送同步（实现 conn.PushSync 接口，与 general.go 一致）
// ============================================================================
func (this *RoleDimension) IsCellView() bool { return false }
func (this *RoleDimension) IsCanView(rid, x, y int) bool { return false }
func (this *RoleDimension) BelongToRId() []int { return []int{this.RId} }
func (this *RoleDimension) Position() (int, int) { return -1, -1 }
func (this *RoleDimension) TPosition() (int, int) { return -1, -1 }

func (this *RoleDimension) PushMsgName() string {
	return "dimension.push"
}

func (this *RoleDimension) Push() {
	net.ConnMgr.Push(this)
}

// SyncExecute 异步落库 + 推送客户端
func (this *RoleDimension) SyncExecute() {
	dbDimensionMgr.push(this)
	this.Push()
}
