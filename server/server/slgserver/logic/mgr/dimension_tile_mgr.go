package mgr

// ============================================================================
// dimension_tile_mgr.go —— 基准 1.1–1.3 维度地块管理
// Strike(降维冲击10min) / Resist(反降维拉扯) / Anchor(维度锚定30min) / Raise(升4D)
// Tick(到期回弹) / 战斗与产出系数接入
// ============================================================================

import (
	"fmt"
	"sync"
	"time"

	"go.uber.org/zap"
	"slgserver/db"
	"slgserver/log"
	"slgserver/net"
	"slgserver/server/slgserver/model"
)

type dimensionTileMgr struct {
	mutex sync.RWMutex
	cache map[string]*model.TileDimension
}

var DTMgr = &dimensionTileMgr{cache: make(map[string]*model.TileDimension)}

func tileKey(x, y int) string { return fmt.Sprintf("%d_%d", x, y) }

// Get 取地块维度状态，不存在则建（默认3D）
func (this *dimensionTileMgr) Get(x, y int) *model.TileDimension {
	this.mutex.Lock()
	defer this.mutex.Unlock()
	k := tileKey(x, y)
	if t, ok := this.cache[k]; ok {
		return t
	}
	t := &model.TileDimension{}
	has, err := db.MasterDB.Table(t).Where("x=? and y=?", x, y).Get(t)
	if err != nil {
		log.DefaultLog.Warn("tile dimension get error", zap.Error(err))
	}
	if !has {
		t = &model.TileDimension{X: x, Y: y, DimensionLevel: model.Dim3D, BaseLevel: model.Dim3D, UpdatedAt: time.Now()}
		if _, err := db.MasterDB.Table(t).Insert(t); err != nil {
			log.DefaultLog.Warn("tile dimension insert error", zap.Error(err))
		}
	}
	this.cache[k] = t
	return t
}

func (this *dimensionTileMgr) save(t *model.TileDimension) {
	t.UpdatedAt = time.Now()
	db.MasterDB.Table(t).ID(t.Id).AllCols().Update(t)
	this.pushTile(t)
}

// pushTile 推送地块维度状态（客户端覆盖层渲染）
func (this *dimensionTileMgr) pushTile(t *model.TileDimension) {
	net.ConnMgr.PushByRoleId(t.StrikeByRId, "tile.dimension", map[string]interface{}{
		"x": t.X, "y": t.Y, "dimensionLevel": t.DimensionLevel,
		"strikeExpireAt": t.StrikeExpireAt.Unix(), "anchorUnionId": t.AnchorUnionId,
		"anchorExpireAt": t.AnchorExpireAt.Unix(),
		"suppression": model.SuppressionRate(t.StrikeEnergy, t.ResistEnergy),
	})
}

// Strike 降维冲击：3D→2D，10分钟，首免否则50能量；锚定中拒绝
func (this *dimensionTileMgr) Strike(rid, x, y int) (bool, string) {
	t := this.Get(x, y)
	now := time.Now()
	if t.IsAnchored(now) {
		return false, "目标区域被维度锚定锁定"
	}
	if t.DimensionLevel == model.Dim4D {
		return false, "4D地块需先反升维"
	}
	free := WalletMgr.CounterGet(rid, "strike_total") == 0
	if !free {
		if !WalletMgr.UseEnergy(rid, model.StrikeCost) {
			return false, "能量不足"
		}
	}
	WalletMgr.CounterIncr(rid, "strike_total", 1)

	t.DimensionLevel = model.Dim2D
	t.BaseLevel = model.Dim3D
	t.StrikeByRId = rid
	t.StrikeEnergy = model.StrikeCost
	t.ResistEnergy = 0
	t.StrikeExpireAt = now.Add(time.Duration(model.StrikeDuration) * time.Second)
	this.save(t)

	// 叙事触发
	SMgr.OnEvent(rid, EvtEnemyDefeated, "npc_wanderer_01")
	return true, ""
}

// Resist 反降维：守方注入能量；守≥攻+100 完全抵抗回弹
func (this *dimensionTileMgr) Resist(rid, x, y, energy int) (bool, float64) {
	t := this.Get(x, y)
	if t.DimensionLevel != model.Dim2D || t.StrikeByRId == 0 {
		return false, 0
	}
	if !WalletMgr.UseEnergy(rid, energy) {
		return false, 0
	}
	t.ResistEnergy += energy
	if t.ResistEnergy >= t.StrikeEnergy+model.ResistFullGap {
		// 完全抵抗：回弹3D
		t.DimensionLevel = t.BaseLevel
		t.StrikeByRId = 0
		t.StrikeEnergy = 0
		t.ResistEnergy = 0
		this.save(t)
		SMgr.OnEvent(rid, EvtManualChain, "resist_success")
		return true, 0
	}
	this.save(t)
	return true, model.SuppressionRate(t.StrikeEnergy, t.ResistEnergy)
}

// Anchor 维度锚定：3×3 锁定30分钟，免疫strike/raise
func (this *dimensionTileMgr) Anchor(unionId, rid, x, y int) bool {
	if unionId <= 0 {
		return false
	}
	if !WalletMgr.UseEnergy(rid, model.AnchorCost) {
		return false
	}
	now := time.Now()
	for dy := -1; dy <= 1; dy++ {
		for dx := -1; dx <= 1; dx++ {
			t := this.Get(x+dx, y+dy)
			t.AnchorUnionId = unionId
			t.AnchorExpireAt = now.Add(time.Duration(model.AnchorDuration) * time.Second)
			this.save(t)
		}
	}
	SMgr.OnEvent(rid, EvtManualChain, "anchor_unlock")
	SMgr.OnAllianceEvent(unionId, "anchor_first")
	return true
}

// Raise 升4D：耗能量，行军+25% 视野+2，维持10/小时
func (this *dimensionTileMgr) Raise(rid, x, y int) bool {
	t := this.Get(x, y)
	if t.IsAnchored(time.Now()) {
		return false
	}
	if !WalletMgr.UseEnergy(rid, model.StrikeCost) {
		return false
	}
	t.DimensionLevel = model.Dim4D
	t.BaseLevel = model.Dim4D
	this.save(t)
	SMgr.OnEvent(rid, EvtTileCapture, "tile_4d_any")
	return true
}

// Tick 到期回弹：2D到期回base；锚定到期清除（每30s调用）
func (this *dimensionTileMgr) Tick() {
	this.mutex.RLock()
	list := make([]*model.TileDimension, 0, len(this.cache))
	for _, t := range this.cache {
		list = append(list, t)
	}
	this.mutex.RUnlock()
	now := time.Now()
	for _, t := range list {
		changed := false
		if t.DimensionLevel == model.Dim2D && t.StrikeByRId > 0 && now.After(t.StrikeExpireAt) && !t.IsAnchored(now) {
			t.DimensionLevel = t.BaseLevel
			t.StrikeByRId = 0
			t.StrikeEnergy = 0
			t.ResistEnergy = 0
			changed = true
		}
		if t.AnchorUnionId > 0 && now.After(t.AnchorExpireAt) {
			t.AnchorUnionId = 0
			changed = true
		}
		if changed {
			this.save(t)
		}
	}
}

// ============================================================================
// 战斗/产出/行军系数接入（基准D6）
// ============================================================================

// DefenseAt 取地块守方最终防御
func (this *dimensionTileMgr) DefenseAt(x, y, baseDef int) int {
	t := this.Get(x, y)
	return model.FinalDefense(baseDef, t.DimensionLevel, t.StrikeEnergy, t.ResistEnergy)
}

// YieldMult 资源产出系数（2D×1.3）
func (this *dimensionTileMgr) YieldMult(x, y int) float64 {
	t := this.Get(x, y)
	if t.DimensionLevel == model.Dim2D {
		return model.Res2DMult
	}
	return 1.0
}

// MarchMult 行军速度系数（4D×1.25）
func (this *dimensionTileMgr) MarchMult(x, y int) float64 {
	t := this.Get(x, y)
	if t.DimensionLevel == model.Dim4D {
		return model.March4DMult
	}
	return 1.0
}

// VisionAdd 视野加成（4D+2）
func (this *dimensionTileMgr) VisionAdd(x, y int) int {
	t := this.Get(x, y)
	if t.DimensionLevel == model.Dim4D {
		return model.Vision4DAdd
	}
	return 0
}
