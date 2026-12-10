package mgr

// ============================================================================
// dimension_region_mgr.go —— v2 区域维度管理（按区域生效，非格子）
// Strike(3D→2D,10min,压制率1.0) / Resist(每100能量-0.1) /
// Anchor(2h锁定) / Raise(4D,15能量/h) / Tick(回弹/锚定到期/维持扣能)
// ============================================================================

import (
	"sync"
	"time"

	"go.uber.org/zap"
	"slgserver/db"
	"slgserver/log"
	"slgserver/net"
	"slgserver/server/slgserver/model"
)

type dimensionRegionMgr struct {
	mutex sync.RWMutex
	cache map[string]*model.RegionDimension
	upkeepTicks int // 4D维持扣能计时（30s×120=1h）
}

var DRMgrV2 = &dimensionRegionMgr{cache: make(map[string]*model.RegionDimension)}

// Get 取区域维度状态，不存在则建（默认3D）
func (this *dimensionRegionMgr) Get(regionId string) *model.RegionDimension {
	this.mutex.Lock()
	defer this.mutex.Unlock()
	if d, ok := this.cache[regionId]; ok {
		return d
	}
	d := &model.RegionDimension{}
	has, err := db.MasterDB.Table(d).Where("region_id=?", regionId).Get(d)
	if err != nil {
		log.DefaultLog.Warn("region dim get error", zap.Error(err))
	}
	if !has {
		d = &model.RegionDimension{RegionId: regionId, DimensionLevel: 3, BaseLevel: 3, UpdatedAt: time.Now().Unix()}
		db.MasterDB.Table(d).Insert(d)
	}
	this.cache[regionId] = d
	return d
}

// LevelOf 当前维度层级
func (this *dimensionRegionMgr) LevelOf(regionId string) int {
	return this.Get(regionId).DimensionLevel
}

func (this *dimensionRegionMgr) save(d *model.RegionDimension) {
	d.UpdatedAt = time.Now().Unix()
	db.MasterDB.Table(d).ID(d.RegionId).AllCols().Update(d)
	this.push(d)
}

// push 推送区域维度状态（含 region_pos.boundary，供客户端覆盖面片）
func (this *dimensionRegionMgr) push(d *model.RegionDimension) {
	r := RMgrV2.Get(d.RegionId)
	if r == nil {
		return
	}
	msg := map[string]interface{}{
		"regionId":       d.RegionId,
		"dimensionLevel": d.DimensionLevel,
		"suppression":    d.Suppression,
		"strikeExpireAt": d.StrikeExpireAt,
		"anchorUnionId":  d.AnchorUnionId,
		"anchorExpireAt": d.AnchorExpireAt,
		"region_pos": map[string]interface{}{
			"x": r.CentroidX, "y": r.CentroidY, "boundary": r.BoundaryArr,
		},
	}
	// 广播给占领联盟成员+发起者；demo 简化为全服推送通道
	net.ConnMgr.PushByRoleId(d.StrikeByRId, "region.dimension", msg)
}

// Strike 降维冲击：3D→2D，10分钟，压制率1.0；锚定中拒绝；50能量（首免）
func (this *dimensionRegionMgr) Strike(rid int, regionId string) (bool, string) {
	d := this.Get(regionId)
	now := time.Now().Unix()
	if d.AnchorUnionId > 0 && now < d.AnchorExpireAt {
		return false, "目标区域被维度锚定锁定（2小时）"
	}
	if d.DimensionLevel == 4 {
		return false, "4D区域需先反升维"
	}
	free := WalletMgr.CounterGet(rid, "strike_total") == 0
	if !free && !WalletMgr.UseEnergy(rid, 50) {
		return false, "能量不足"
	}
	WalletMgr.CounterIncr(rid, "strike_total", 1)

	d.DimensionLevel = 2
	d.BaseLevel = 3
	d.StrikeByRId = rid
	d.Suppression = 1.0
	d.ResistEnergy = 0
	d.StrikeExpireAt = now + model.V2StrikeDuration
	this.save(d)

	SMgr.OnEvent(rid, "enemy_defeated", "npc_wanderer_01")
	return true, ""
}

// Resist 能量拉扯：每100点能量压制率-0.1；≤0 解除回弹3D
func (this *dimensionRegionMgr) Resist(rid int, regionId string, energy int) (bool, float64) {
	d := this.Get(regionId)
	if d.DimensionLevel != 2 || d.StrikeByRId == 0 {
		return false, 0
	}
	if energy <= 0 || !WalletMgr.UseEnergy(rid, energy) {
		return false, 0
	}
	d.ResistEnergy += energy
	// v2：每满100点能量降低压制率0.1
	steps := d.ResistEnergy / 100
	d.Suppression = 1.0 - float64(steps)*model.V2ResistPer100
	if d.Suppression <= 0 {
		d.Suppression = 0
		d.DimensionLevel = d.BaseLevel
		d.StrikeByRId = 0
		d.ResistEnergy = 0
		this.save(d)
		SMgr.OnEvent(rid, "manual_chain", "resist_success")
		return true, 0
	}
	this.save(d)
	return true, d.Suppression
}

// Anchor 维度锚定：目标区域2小时锁定，免疫升降维；100能量
func (this *dimensionRegionMgr) Anchor(unionId, rid int, regionId string) bool {
	if unionId <= 0 {
		return false
	}
	if !WalletMgr.UseEnergy(rid, 100) {
		return false
	}
	d := this.Get(regionId)
	d.AnchorUnionId = unionId
	d.AnchorExpireAt = time.Now().Unix() + model.V2AnchorDuration
	this.save(d)
	SMgr.OnEvent(rid, "manual_chain", "anchor_unlock")
	SMgr.OnAllianceEvent(unionId, "anchor_first")
	return true
}

// Raise 升4D：50能量；维持15/小时由Tick扣
func (this *dimensionRegionMgr) Raise(rid int, regionId string) bool {
	d := this.Get(regionId)
	now := time.Now().Unix()
	if d.AnchorUnionId > 0 && now < d.AnchorExpireAt {
		return false
	}
	if !WalletMgr.UseEnergy(rid, 50) {
		return false
	}
	d.DimensionLevel = 4
	d.BaseLevel = 4
	this.save(d)
	SMgr.OnEvent(rid, "region_capture", "tile_4d_any")
	return true
}

// Tick 30s周期：strike到期回弹 / anchor到期清除 / 4D维持扣能(15/h→每30s扣0.125,累计整数结算)
func (this *dimensionRegionMgr) Tick() {
	this.mutex.RLock()
	list := make([]*model.RegionDimension, 0, len(this.cache))
	for _, d := range this.cache {
		list = append(list, d)
	}
	this.mutex.RUnlock()
	now := time.Now().Unix()
	for _, d := range list {
		changed := false
		anchored := d.AnchorUnionId > 0 && now < d.AnchorExpireAt
		if d.DimensionLevel == 2 && d.StrikeByRId > 0 && now >= d.StrikeExpireAt && !anchored {
			d.DimensionLevel = d.BaseLevel
			d.StrikeByRId = 0
			d.Suppression = 0
			d.ResistEnergy = 0
			changed = true
		}
		if d.AnchorUnionId > 0 && now >= d.AnchorExpireAt {
			d.AnchorUnionId = 0
			changed = true
		}
		if changed {
			this.save(d)
		}
	}
	// 4D维持：每小时整点扣15（用计数器累计30s tick数）
	this.upkeepTicks++
	if this.upkeepTicks >= 120 { // 120×30s = 1h
		this.upkeepTicks = 0
		for _, d := range list {
			if d.DimensionLevel == 4 {
				r := RMgrV2.Get(d.RegionId)
				if r != nil && r.OwnerUnionId > 0 {
					// 由区域主联盟盟主承担（demo简化）；扣不动则回落3D
					u, ok := UnionMgr.Get(r.OwnerUnionId)
					if ok && !WalletMgr.UseEnergy(u.Chairman, model.V2Dim4UpkeepHr) {
						d.DimensionLevel = 3
						d.BaseLevel = 3
						this.save(d)
					}
				}
			}
		}
	}
}

// DefenseAt v2 最终防御 = 基础 × (1-压制率) × 维度修正系数
func (this *dimensionRegionMgr) DefenseAt(regionId string, baseDef int) int {
	d := this.Get(regionId)
	resisted := d.ResistEnergy > 0
	return model.V2FinalDefense(baseDef, d.DimensionLevel, d.Suppression, resisted)
}

// YieldMult 2D产出×1.3
func (this *dimensionRegionMgr) YieldMult(regionId string) float64 {
	if this.LevelOf(regionId) == 2 {
		return model.V2Res2DMult
	}
	return 1.0
}

// VisionAdd 4D视野+2
func (this *dimensionRegionMgr) VisionAdd(regionId string) int {
	if this.LevelOf(regionId) == 4 {
		return model.V2Vision4DAdd
	}
	return 0
}
