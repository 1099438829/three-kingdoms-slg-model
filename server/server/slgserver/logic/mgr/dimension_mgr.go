package mgr

// ============================================================================
// dimension_mgr.go —— 维度系统逻辑管理器（贴 slgserver logic/mgr 风格）
// 放到 server/slgserver/logic/mgr/dimension_mgr.go
//
// 注意：为避免改动原 mgr 包的已存在符号，本文件用独立 Manager 结构。
// 实际整合时，在 mgr 包 init() 或 run 启动流程里调用 DimensionMgr.Load(rid)
// ============================================================================

import (
	"slgserver/db"
	"slgserver/server/slgserver/model"
	"slgserver/server/slgserver/static_conf/dimension"
)

type dimensionMgr struct{}

var DMgr = &dimensionMgr{}

// GetOrCreateByRId 取玩家维度数据，不存在则创建
func (this *dimensionMgr) GetOrCreateByRId(rid int) (*model.RoleDimension, bool) {
	d := &model.RoleDimension{RId: rid}
	ok, err := db.MasterDB.Table(d).Where("rid=?", rid).Get(d)
	if err != nil {
		return nil, false
	}
	if ok {
		return d, true
	}

	// 初始化：默认维度 Lv0
	d = &model.RoleDimension{
		RId:    rid,
		DimLv:  0,
		DimExp: 0,
	}
	if _, err := db.MasterDB.Table(d).Insert(d); err != nil {
		return nil, false
	}
	return d, true
}

// GetMultiplier 取某玩家对目标的维度倍率（战斗调用）
func (this *dimensionMgr) GetMultiplier(rid, targetRid int) float64 {
	self, ok := this.GetOrCreateByRId(rid)
	if !ok {
		return 1.0
	}
	target, ok2 := this.GetOrCreateByRId(targetRid)
	if !ok2 {
		return 1.0
	}
	return model.GetDimMultiplier(self.DimLv, target.DimLv)
}

// TryUpgrade 尝试升维
// 返回：是否成功、新等级、错误码(int, 0=成功)
func (this *dimensionMgr) TryUpgrade(rid int) (bool, int, int) {
	d, ok := this.GetOrCreateByRId(rid)
	if !ok {
		return false, 0, 2 // DBError
	}

	// 能量校验（维度能量存于 RoleRes 扩展列，见 model/dimension_energy.go）
	energy := this.getEnergy(rid)

	can, needEnergy, _ := model.CanUpgrade(d.DimLv, d.DimExp, energy)
	if !can {
		return false, d.DimLv, 16 // ResNotEnough
	}

	// 扣能量
	this.consumeEnergy(rid, needEnergy)

	// 升维
	d.DimLv += 1
	d.SyncExecute()

	return true, d.DimLv, 0
}

// AddExp 增加维度经验
func (this *dimensionMgr) AddExp(rid, exp int) {
	d, ok := this.GetOrCreateByRId(rid)
	if !ok {
		return
	}
	d.DimExp += exp
	d.SyncExecute()
}

// getEnergy 取维度能量（从角色资源扩展）
func (this *dimensionMgr) getEnergy(rid int) int {
	e := &model.RoleDimensionEnergy{RId: rid}
	ok, _ := db.MasterDB.Table(e).Where("rid=?", rid).Get(e)
	if !ok {
		return 0
	}
	return e.Energy
}

// consumeEnergy 扣减维度能量
func (this *dimensionMgr) consumeEnergy(rid, amount int) {
	e := &model.RoleDimensionEnergy{RId: rid}
	ok, _ := db.MasterDB.Table(e).Where("rid=?", rid).Get(e)
	if !ok {
		return
	}
	e.Energy -= amount
	if e.Energy < 0 {
		e.Energy = 0
	}
	e.SyncExecute()
}

// 确保引用 db / dimension 配置（与原 mgr 风格一致，避免未使用 import）
var _ = db.MasterDB
var _ = dimension.Dimension.Get
