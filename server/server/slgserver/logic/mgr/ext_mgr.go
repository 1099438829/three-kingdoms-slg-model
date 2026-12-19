package mgr

// ============================================================================
// ext_mgr.go —— 扩展玩法服务端逻辑（道具/锻造/装备/联盟领土/地图扩展）
// 位置：server/slgserver/logic/mgr/ext_mgr.go
//
// 设计要点：
//   1. 服务端权威：所有扣除（金币/背包/联盟荣誉）、上限、连通性、权限都在这里校验，
//      不信任客户端上报的 cost / timeSec / returnPercent。
//   2. 静态定义与客户端 assets/resources/config/{item,union,map}_config.json 保持一致，
//      在 Go 侧内嵌为常量，避免服务端依赖客户端资源目录。
//   3. 内存缓存 + 直写 DB（低频率操作，逻辑清晰）；表结构由 Load() 的 Sync2 自动创建。
//   4. 变更后由 controller 层统一推送 ext.* 事件给在线角色。
// ============================================================================

import (
	"errors"
	"fmt"
	"sync"
	"time"

	"go.uber.org/zap"
	"slgserver/db"
	"slgserver/log"
	"slgserver/net"
	"slgserver/server/slgserver/model"
	"slgserver/server/slgserver/proto"
)

// broadcastUnion 向联盟在线成员推送扩展事件（无联盟时仅推给触发者）
func broadcastUnion(unionId int, rid int, msgName string, data interface{}) {
	if unionId > 0 {
		if u, ok := UnionMgr.Get(unionId); ok && u != nil && len(u.MemberArray) > 0 {
			for _, member := range u.MemberArray {
				net.ConnMgr.PushByRoleId(member, msgName, data)
			}
			return
		}
	}
	net.ConnMgr.PushByRoleId(rid, msgName, data)
}

// ---------- 静态定义（与客户端配置对齐） ----------

const (
	extItemTypeConsumable = "consumable"
	extItemTypeMaterial   = "material"
	extItemTypeBlueprint  = "blueprint"

	extUnionRoleR1 = "R1"
	extUnionRoleR4 = "R4"
	extUnionRoleR5 = "R5"

	// 新建联盟领土状态的初始荣誉（保证建旗/科技可用；后续可由玩法产出）
	extUnionInitHonor = 5000
)

type extEquipDef struct {
	Id       string
	Slot     string
	SetId    string
	Cost     map[string]int
	CraftSec int
}

// 物品定义：id -> type
var extItemDefs = map[string]string{
	"item_speedup_general":   extItemTypeConsumable,
	"item_speedup_build":     extItemTypeConsumable,
	"item_speedup_research":  extItemTypeConsumable,
	"item_speedup_train":     extItemTypeConsumable,
	"item_speedup_heal":      extItemTypeConsumable,
	"item_shield":            extItemTypeConsumable,
	"item_teleport_random":   extItemTypeConsumable,
	"item_teleport_target":   extItemTypeConsumable,
	"item_teleport_territory": extItemTypeConsumable,
	"item_gather_boost":      extItemTypeConsumable,
	"item_attack_boost":      extItemTypeConsumable,
	"item_book_knowledge":    extItemTypeConsumable,
	"item_energy_potion":     extItemTypeConsumable,
	"item_gacha_ticket":      extItemTypeConsumable,
	"item_scout":             extItemTypeConsumable,
	"item_rally_horn":        extItemTypeConsumable,
	"item_heal_bandage":      extItemTypeConsumable,
	"item_drama_skip":        extItemTypeConsumable,
	"mat_iron":               extItemTypeMaterial,
	"mat_leather":            extItemTypeMaterial,
	"mat_crystal":            extItemTypeMaterial,
	"mat_oak":                extItemTypeMaterial,
	"mat_silk":               extItemTypeMaterial,
	"mat_obsidian":           extItemTypeMaterial,
	"mat_blueprint_helmet":   extItemTypeBlueprint,
	"mat_blueprint_weapon":   extItemTypeBlueprint,
	"mat_blueprint_staff":    extItemTypeBlueprint,
	"mat_blueprint_bow":      extItemTypeBlueprint,
}

// 装备定义（craft_cost 与 item_config.json 完全一致）
var extEquipDefs = map[string]*extEquipDef{
	"equip_helmet_iron":   {Id: "equip_helmet_iron", Slot: "helmet", SetId: "set_iron", Cost: map[string]int{"mat_iron": 10, "gold": 5000}, CraftSec: 300},
	"equip_chest_iron":    {Id: "equip_chest_iron", Slot: "chest", SetId: "set_iron", Cost: map[string]int{"mat_iron": 16, "mat_leather": 8, "gold": 8000}, CraftSec: 600},
	"equip_gloves_iron":   {Id: "equip_gloves_iron", Slot: "gloves", SetId: "set_iron", Cost: map[string]int{"mat_iron": 8, "mat_leather": 6, "gold": 4000}, CraftSec: 300},
	"equip_boots_iron":    {Id: "equip_boots_iron", Slot: "boots", SetId: "set_iron", Cost: map[string]int{"mat_iron": 8, "mat_leather": 10, "gold": 4000}, CraftSec: 300},
	"equip_weapon_iron":   {Id: "equip_weapon_iron", Slot: "weapon", SetId: "set_iron", Cost: map[string]int{"mat_iron": 20, "mat_crystal": 4, "gold": 15000}, CraftSec: 1200},
	"equip_legs_iron":     {Id: "equip_legs_iron", Slot: "legs", SetId: "set_iron", Cost: map[string]int{"mat_iron": 12, "mat_leather": 8, "gold": 6000}, CraftSec: 450},
	"equip_helmet_swift":  {Id: "equip_helmet_swift", Slot: "helmet", SetId: "set_swift", Cost: map[string]int{"mat_oak": 12, "mat_crystal": 6, "gold": 12000}, CraftSec: 900},
	"equip_boots_swift":   {Id: "equip_boots_swift", Slot: "boots", SetId: "set_swift", Cost: map[string]int{"mat_oak": 10, "mat_leather": 12, "gold": 10000}, CraftSec: 900},
	"equip_staff_sage":    {Id: "equip_staff_sage", Slot: "weapon", SetId: "set_sage", Cost: map[string]int{"mat_oak": 18, "mat_crystal": 12, "mat_silk": 8, "gold": 30000}, CraftSec: 1800},
	"equip_chest_sage":    {Id: "equip_chest_sage", Slot: "chest", SetId: "set_sage", Cost: map[string]int{"mat_silk": 20, "mat_crystal": 8, "gold": 25000}, CraftSec: 1500},
	"equip_bow_swift":     {Id: "equip_bow_swift", Slot: "weapon", SetId: "set_swift", Cost: map[string]int{"mat_oak": 20, "mat_obsidian": 6, "mat_silk": 10, "gold": 35000}, CraftSec: 2100},
	"equip_helmet_obsidian": {Id: "equip_helmet_obsidian", Slot: "helmet", SetId: "set_obsidian", Cost: map[string]int{"mat_obsidian": 20, "mat_crystal": 15, "mat_iron": 30, "gold": 60000}, CraftSec: 3600},
	"equip_chest_obsidian":  {Id: "equip_chest_obsidian", Slot: "chest", SetId: "set_obsidian", Cost: map[string]int{"mat_obsidian": 28, "mat_iron": 40, "mat_silk": 16, "gold": 80000}, CraftSec: 4200},
}

// 材料生产成本（gold）
var extProduceCosts = map[string]int{
	"mat_iron":     500,
	"mat_leather":  400,
	"mat_oak":      600,
	"mat_crystal":  2000,
	"mat_silk":     3500,
	"mat_obsidian": 8000,
}

const extSmeltReturnPercent = 50

// 联盟领土配置
var extUnionFlagCfg = struct {
	CostGold        int
	CostHonor       int
	BuildTimeSec    int
	DurabilityBase  int
	MaxFlagsBase    int
	ConnectRange    int
	RequiredRole    string
}{
	CostGold:       20000,
	CostHonor:      500,
	BuildTimeSec:   300,
	DurabilityBase: 10000,
	MaxFlagsBase:   3,
	ConnectRange:   2,
	RequiredRole:   extUnionRoleR4,
}

var extUnionFortressCfg = struct {
	CostGold       int
	CostHonor      int
	BuildTimeSec   int
	DurabilityBase int
	MaxPerUnion    int
	RequiredRole   string
}{
	CostGold:       50000,
	CostHonor:      2000,
	BuildTimeSec:   1800,
	DurabilityBase: 50000,
	MaxPerUnion:    2,
	RequiredRole:   extUnionRoleR4,
}

type extTechDef struct {
	Id           string
	MaxLevel     int
	CostPerLevel []int
}

var extTechDefs = map[string]*extTechDef{
	"tech_architecture":   {Id: "tech_architecture", MaxLevel: 5, CostPerLevel: []int{1000, 2000, 4000, 8000, 16000}},
	"tech_flag_capacity":  {Id: "tech_flag_capacity", MaxLevel: 3, CostPerLevel: []int{3000, 6000, 12000}},
}

var extUnionRoleRank = map[string]int{
	extUnionRoleR1: 1,
	"R2":           2,
	"R3":           3,
	extUnionRoleR4: 4,
	extUnionRoleR5: 5,
}

// 默认已清除迷雾的区域（map_config 中 fog_default=false 的区域）
var extDefaultClearedRegions = []string{"R01"}

// ---------- 错误 ----------

var (
	ExtErrItemNotFound     = errors.New("物品不存在")
	ExtErrItemNotUsable    = errors.New("该物品不可使用")
	ExtErrItemNotEnough    = errors.New("物品数量不足")
	ExtErrEquipNotFound    = errors.New("装备不存在")
	ExtErrSlotMismatch     = errors.New("装备部位不匹配")
	ExtErrGeneralNotFound  = errors.New("武将不存在")
	ExtErrGoldNotEnough    = errors.New("金币不足")
	ExtErrResNotEnough     = errors.New("材料不足")
	ExtErrNoUnion          = errors.New("尚未加入联盟")
	ExtErrNoPermission     = errors.New("权限不足（需 R4 及以上）")
	ExtErrNotConnected     = errors.New("必须与现有领土连片连接")
	ExtErrFlagCapFull      = errors.New("旗帜数量已达上限")
	ExtErrFortressCapFull  = errors.New("要塞数量已达上限")
	ExtErrHonorNotEnough   = errors.New("联盟荣誉不足")
	ExtErrTechNotFound     = errors.New("科技不存在")
	ExtErrTechMaxLevel     = errors.New("科技已满级")
	ExtErrParamInvalid     = errors.New("参数错误")
	ExtErrFlagNotFound     = errors.New("旗帜不存在")
)

// ---------- 管理器 ----------

type extMgr struct {
	mutex sync.RWMutex

	bag       map[int]map[string]int
	equipped  map[int]map[int]map[string]string
	unions    map[int]*model.ExtUnionState
	techs     map[int]map[string]int
	flags     map[int][]*model.ExtUnionFlag
	fortress  map[int][]*model.ExtUnionFortress
	owners    map[string]*model.ExtMapOwner
	cleared   map[string]bool
	loaded    bool
}

var ExtMgr = &extMgr{
	bag:      make(map[int]map[string]int),
	equipped: make(map[int]map[int]map[string]string),
	unions:   make(map[int]*model.ExtUnionState),
	techs:    make(map[int]map[string]int),
	flags:    make(map[int][]*model.ExtUnionFlag),
	fortress: make(map[int][]*model.ExtUnionFortress),
	owners:   make(map[string]*model.ExtMapOwner),
	cleared:  make(map[string]bool),
}

// Load 建表并载入内存缓存；服务启动时调用一次。
func (this *extMgr) Load() {
	if db.MasterDB == nil {
		log.DefaultLog.Warn("extMgr load skipped: db not ready")
		return
	}
	if err := db.MasterDB.Sync2(
		new(model.ExtRoleItem),
		new(model.ExtRoleEquip),
		new(model.ExtUnionState),
		new(model.ExtUnionTech),
		new(model.ExtUnionFlag),
		new(model.ExtUnionFortress),
		new(model.ExtMapOwner),
		new(model.ExtMapCleared),
	); err != nil {
		log.DefaultLog.Warn("extMgr sync tables error", zap.Error(err))
	}

	items := make([]*model.ExtRoleItem, 0)
	if err := db.MasterDB.Find(&items); err == nil {
		for _, v := range items {
			this.ensureBagLocked(v.RId)[v.ItemId] = v.Count
		}
	}
	equips := make([]*model.ExtRoleEquip, 0)
	if err := db.MasterDB.Find(&equips); err == nil {
		for _, v := range equips {
			if this.equipped[v.RId] == nil {
				this.equipped[v.RId] = make(map[int]map[string]string)
			}
			if this.equipped[v.RId][v.GeneralId] == nil {
				this.equipped[v.RId][v.GeneralId] = make(map[string]string)
			}
			this.equipped[v.RId][v.GeneralId][v.Slot] = v.EquipId
		}
	}
	states := make([]*model.ExtUnionState, 0)
	if err := db.MasterDB.Find(&states); err == nil {
		for _, v := range states {
			this.unions[v.UnionId] = v
		}
	}
	techs := make([]*model.ExtUnionTech, 0)
	if err := db.MasterDB.Find(&techs); err == nil {
		for _, v := range techs {
			if this.techs[v.UnionId] == nil {
				this.techs[v.UnionId] = make(map[string]int)
			}
			this.techs[v.UnionId][v.TechId] = v.Level
		}
	}
	flags := make([]*model.ExtUnionFlag, 0)
	if err := db.MasterDB.Find(&flags); err == nil {
		for _, v := range flags {
			this.flags[v.UnionId] = append(this.flags[v.UnionId], v)
		}
	}
	forts := make([]*model.ExtUnionFortress, 0)
	if err := db.MasterDB.Find(&forts); err == nil {
		for _, v := range forts {
			this.fortress[v.UnionId] = append(this.fortress[v.UnionId], v)
		}
	}
	owners := make([]*model.ExtMapOwner, 0)
	if err := db.MasterDB.Find(&owners); err == nil {
		for _, v := range owners {
			this.owners[v.Kind+"_"+v.NodeId] = v
		}
	}
	cleared := make([]*model.ExtMapCleared, 0)
	if err := db.MasterDB.Find(&cleared); err == nil {
		for _, v := range cleared {
			this.cleared[v.RegionId] = true
		}
	}
	if len(this.cleared) == 0 {
		for _, r := range extDefaultClearedRegions {
			this.cleared[r] = true
			row := &model.ExtMapCleared{RegionId: r}
			if _, err := db.MasterDB.Table(row).InsertOne(row); err != nil {
				log.DefaultLog.Warn("extMgr seed cleared region error", zap.Error(err))
			}
		}
	}
	this.loaded = true
}

// ---------- 内部工具 ----------

func (this *extMgr) ensureBagLocked(rid int) map[string]int {
	if this.bag[rid] == nil {
		this.bag[rid] = make(map[string]int)
	}
	return this.bag[rid]
}

func (this *extMgr) persistItemLocked(rid int, itemId string, count int) {
	row := &model.ExtRoleItem{}
	ok, err := db.MasterDB.Table(row).Where("rid=? and item_id=?", rid, itemId).Get(row)
	if err != nil {
		log.DefaultLog.Warn("ext persist item get error", zap.Error(err))
		return
	}
	if count <= 0 {
		if ok {
			if _, err := db.MasterDB.Table(row).ID(row.Id).Delete(row); err != nil {
				log.DefaultLog.Warn("ext persist item delete error", zap.Error(err))
			}
		}
		return
	}
	if ok {
		row.Count = count
		if _, err := db.MasterDB.Table(row).ID(row.Id).Cols("count").Update(row); err != nil {
			log.DefaultLog.Warn("ext persist item update error", zap.Error(err))
		}
		return
	}
	row.RId = rid
	row.ItemId = itemId
	row.Count = count
	if _, err := db.MasterDB.Table(row).InsertOne(row); err != nil {
		log.DefaultLog.Warn("ext persist item insert error", zap.Error(err))
	}
}

// addItemLocked 修改背包数量并落库（delta 可负）
func (this *extMgr) addItemLocked(rid int, itemId string, delta int) {
	bag := this.ensureBagLocked(rid)
	n := bag[itemId] + delta
	if n < 0 {
		n = 0
	}
	if n == 0 {
		delete(bag, itemId)
	} else {
		bag[itemId] = n
	}
	this.persistItemLocked(rid, itemId, n)
}

func (this *extMgr) bagCopyLocked(rid int) map[string]int {
	out := make(map[string]int)
	for k, v := range this.bag[rid] {
		if v > 0 {
			out[k] = v
		}
	}
	return out
}

// GetBag 返回背包快照（供控制器推送）
func (this *extMgr) GetBag(rid int) map[string]int {
	this.mutex.RLock()
	defer this.mutex.RUnlock()
	return this.bagCopyLocked(rid)
}

// GoldOf 返回角色当前金币
func GoldOf(rid int) int {
	if res, ok := RResMgr.Get(rid); ok {
		return res.Gold
	}
	return 0
}

// useGold 扣金币（不足返回 false）
func useGold(rid, cost int) bool {
	if cost <= 0 {
		return true
	}
	res, ok := RResMgr.Get(rid)
	if !ok || res.Gold < cost {
		return false
	}
	res.Gold -= cost
	res.SyncExecute()
	return true
}

// addGold 加金币
func addGold(rid, delta int) int {
	if delta <= 0 {
		return GoldOf(rid)
	}
	res, ok := RResMgr.Get(rid)
	if !ok {
		return 0
	}
	res.Gold += delta
	res.SyncExecute()
	return res.Gold
}

// unionIdOf 取角色联盟 id（无联盟返回 0）
func unionIdOf(rid int) int {
	return RAttrMgr.UnionId(rid)
}

// unionStateLocked 取（或创建）联盟领土状态
func (this *extMgr) unionStateLocked(unionId int) *model.ExtUnionState {
	if st, ok := this.unions[unionId]; ok {
		return st
	}
	st := &model.ExtUnionState{UnionId: unionId, Honor: extUnionInitHonor}
	if _, err := db.MasterDB.Table(st).InsertOne(st); err != nil {
		log.DefaultLog.Warn("ext union state insert error", zap.Error(err))
	}
	this.unions[unionId] = st
	return st
}

func (this *extMgr) techsLocked(unionId int) map[string]int {
	if this.techs[unionId] == nil {
		this.techs[unionId] = make(map[string]int)
	}
	return this.techs[unionId]
}

// unionRoleOf 角色在联盟内的职位（R5 盟主 / R4 副盟主 / R1 成员）
func unionRoleOf(rid, unionId int) string {
	if unionId <= 0 {
		return extUnionRoleR1
	}
	u, ok := UnionMgr.Get(unionId)
	if !ok {
		return extUnionRoleR1
	}
	if u.Chairman == rid {
		return extUnionRoleR5
	}
	if u.ViceChairman == rid {
		return extUnionRoleR4
	}
	return extUnionRoleR1
}

func unionRoleAtLeast(role string, need string) bool {
	return extUnionRoleRank[role] >= extUnionRoleRank[need]
}

// ownCityPos 角色主城坐标
func ownCityPos(rid int) (int, int, bool) {
	citys, ok := RCMgr.GetByRId(rid)
	if !ok || len(citys) == 0 {
		return 0, 0, false
	}
	for _, c := range citys {
		if c.IsMain == 1 {
			return c.X, c.Y, true
		}
	}
	return citys[0].X, citys[0].Y, true
}

func absInt(v int) int {
	if v < 0 {
		return -v
	}
	return v
}

// ---------- 道具 ----------

// UseItem 使用消耗品：校验物品类型与数量，扣减后返回最新背包
func (this *extMgr) UseItem(rid int, itemId string) (map[string]int, error) {
	tp, ok := extItemDefs[itemId]
	if !ok {
		return nil, ExtErrItemNotFound
	}
	if tp != extItemTypeConsumable {
		return nil, ExtErrItemNotUsable
	}

	this.mutex.Lock()
	defer this.mutex.Unlock()
	if this.bag[rid] == nil || this.bag[rid][itemId] <= 0 {
		return nil, ExtErrItemNotEnough
	}
	this.addItemLocked(rid, itemId, -1)
	return this.bagCopyLocked(rid), nil
}

// ---------- 锻造 ----------

// ForgeProduce 生产材料：扣金币，材料 +1
func (this *extMgr) ForgeProduce(rid int, matId string) (map[string]int, int, error) {
	tp, ok := extItemDefs[matId]
	if !ok {
		return nil, 0, ExtErrItemNotFound
	}
	if tp != extItemTypeMaterial {
		return nil, 0, ExtErrItemNotUsable
	}
	cost, ok := extProduceCosts[matId]
	if !ok {
		return nil, 0, ExtErrItemNotFound
	}
	if !useGold(rid, cost) {
		return nil, GoldOf(rid), ExtErrGoldNotEnough
	}

	this.mutex.Lock()
	this.addItemLocked(rid, matId, 1)
	bag := this.bagCopyLocked(rid)
	this.mutex.Unlock()
	return bag, GoldOf(rid), nil
}

// ForgeCraft 锻造装备：按服务端权威配方扣材料与金币，成品 +1
func (this *extMgr) ForgeCraft(rid int, equipId string) (map[string]int, int, error) {
	def, ok := extEquipDefs[equipId]
	if !ok {
		return nil, 0, ExtErrEquipNotFound
	}

	this.mutex.Lock()
	defer this.mutex.Unlock()

	// 先校验全部材料
	for k, need := range def.Cost {
		if k == "gold" {
			continue
		}
		if this.bag[rid][k] < need {
			return nil, GoldOf(rid), ExtErrResNotEnough
		}
	}
	goldCost := def.Cost["gold"]
	if !useGold(rid, goldCost) {
		return nil, GoldOf(rid), ExtErrGoldNotEnough
	}
	for k, need := range def.Cost {
		if k == "gold" {
			continue
		}
		this.addItemLocked(rid, k, -need)
	}
	this.addItemLocked(rid, equipId, 1)
	return this.bagCopyLocked(rid), GoldOf(rid), nil
}

// ForgeSmelt 熔炼装备：销毁 1 件成品，按比例返还金币与材料
func (this *extMgr) ForgeSmelt(rid int, equipId string, returnPercent int) (map[string]int, int, error) {
	def, ok := extEquipDefs[equipId]
	if !ok {
		return nil, 0, ExtErrEquipNotFound
	}
	if returnPercent <= 0 || returnPercent > 100 {
		returnPercent = extSmeltReturnPercent
	}

	this.mutex.Lock()
	defer this.mutex.Unlock()
	if this.bag[rid][equipId] <= 0 {
		return nil, GoldOf(rid), ExtErrItemNotEnough
	}
	this.addItemLocked(rid, equipId, -1)

	refundGold := 0
	for k, v := range def.Cost {
		ret := v * returnPercent / 100
		if ret <= 0 {
			continue
		}
		if k == "gold" {
			refundGold += ret
		} else {
			this.addItemLocked(rid, k, ret)
		}
	}
	if refundGold > 0 {
		addGold(rid, refundGold)
	}
	return this.bagCopyLocked(rid), GoldOf(rid), nil
}

// ---------- 装备 ----------

// EquipWear 穿戴装备：扣背包 1 件，原槽位装备退回背包
func (this *extMgr) EquipWear(rid, generalId int, equipId, slot string) (map[string]int, map[string]string, error) {
	def, ok := extEquipDefs[equipId]
	if !ok {
		return nil, nil, ExtErrEquipNotFound
	}
	if generalId <= 0 {
		return nil, nil, ExtErrGeneralNotFound
	}
	if _, has := GMgr.HasGeneral(rid, generalId); !has {
		return nil, nil, ExtErrGeneralNotFound
	}
	if slot == "" {
		slot = def.Slot
	}
	if slot != def.Slot {
		return nil, nil, ExtErrSlotMismatch
	}

	this.mutex.Lock()
	defer this.mutex.Unlock()
	if this.bag[rid][equipId] <= 0 {
		return nil, nil, ExtErrItemNotEnough
	}
	if this.equipped[rid] == nil {
		this.equipped[rid] = make(map[int]map[string]string)
	}
	if this.equipped[rid][generalId] == nil {
		this.equipped[rid][generalId] = make(map[string]string)
	}

	// 同部位已有装备 → 退回背包
	if old, exists := this.equipped[rid][generalId][slot]; exists && old != "" {
		this.addItemLocked(rid, old, 1)
		this.persistEquipLocked(rid, generalId, slot, "")
	}
	this.addItemLocked(rid, equipId, -1)
	this.equipped[rid][generalId][slot] = equipId
	this.persistEquipLocked(rid, generalId, slot, equipId)

	return this.bagCopyLocked(rid), this.equipSlotsCopyLocked(rid, generalId), nil
}

// EquipTakeOff 卸下装备：装备退回背包
func (this *extMgr) EquipTakeOff(rid, generalId int, slot string) (map[string]int, map[string]string, error) {
	this.mutex.Lock()
	defer this.mutex.Unlock()
	equipId := ""
	if this.equipped[rid] != nil && this.equipped[rid][generalId] != nil {
		equipId = this.equipped[rid][generalId][slot]
	}
	if equipId == "" {
		return this.bagCopyLocked(rid), this.equipSlotsCopyLocked(rid, generalId), nil
	}
	delete(this.equipped[rid][generalId], slot)
	this.persistEquipLocked(rid, generalId, slot, "")
	this.addItemLocked(rid, equipId, 1)
	return this.bagCopyLocked(rid), this.equipSlotsCopyLocked(rid, generalId), nil
}

func (this *extMgr) equipSlotsCopyLocked(rid, generalId int) map[string]string {
	out := make(map[string]string)
	if this.equipped[rid] != nil && this.equipped[rid][generalId] != nil {
		for k, v := range this.equipped[rid][generalId] {
			if v != "" {
				out[k] = v
			}
		}
	}
	return out
}

func (this *extMgr) persistEquipLocked(rid, generalId int, slot, equipId string) {
	row := &model.ExtRoleEquip{}
	ok, err := db.MasterDB.Table(row).Where("rid=? and general_id=? and slot=?", rid, generalId, slot).Get(row)
	if err != nil {
		log.DefaultLog.Warn("ext persist equip get error", zap.Error(err))
		return
	}
	if equipId == "" {
		if ok {
			if _, err := db.MasterDB.Table(row).ID(row.Id).Delete(row); err != nil {
				log.DefaultLog.Warn("ext persist equip delete error", zap.Error(err))
			}
		}
		return
	}
	if ok {
		row.EquipId = equipId
		if _, err := db.MasterDB.Table(row).ID(row.Id).Cols("equip_id").Update(row); err != nil {
			log.DefaultLog.Warn("ext persist equip update error", zap.Error(err))
		}
		return
	}
	row.RId = rid
	row.GeneralId = generalId
	row.Slot = slot
	row.EquipId = equipId
	if _, err := db.MasterDB.Table(row).InsertOne(row); err != nil {
		log.DefaultLog.Warn("ext persist equip insert error", zap.Error(err))
	}
}

// EquippedList 返回角色全部武将装备槽（供全量同步）
func (this *extMgr) EquippedList(rid int) []proto.ExtEquipUpdatePush {
	this.mutex.RLock()
	defer this.mutex.RUnlock()
	out := make([]proto.ExtEquipUpdatePush, 0)
	for gid := range this.equipped[rid] {
		slots := this.equipSlotsCopyLocked(rid, gid)
		if len(slots) == 0 {
			continue
		}
		out = append(out, proto.ExtEquipUpdatePush{GeneralId: gid, Slots: slots})
	}
	return out
}

// ---------- 联盟领土 ----------

// Territory 联盟领土全量快照
func (this *extMgr) Territory(rid int) *proto.ExtUnionTerritoryRsp {
	rsp := &proto.ExtUnionTerritoryRsp{
		Flags:      make([]proto.ExtFlag, 0),
		Fortresses: make([]proto.ExtFortress, 0),
		Fields:     make([]proto.ExtField, 0),
		Techs:      make(map[string]int),
		Honor:      0,
		Gold:       GoldOf(rid),
		MyRole:     extUnionRoleR1,
	}
	unionId := unionIdOf(rid)
	if unionId <= 0 {
		return rsp
	}

	this.mutex.RLock()
	defer this.mutex.RUnlock()

	for _, f := range this.flags[unionId] {
		rsp.Flags = append(rsp.Flags, proto.ExtFlag{
			Id: f.FlagId, X: f.X, Y: f.Y, Durability: f.Durability, BuildEndAt: f.BuildEndAt,
		})
	}
	for _, f := range this.fortress[unionId] {
		rsp.Fortresses = append(rsp.Fortresses, proto.ExtFortress{
			Id: f.FortressId, X: f.X, Y: f.Y, Level: f.Level,
		})
	}
	for k, v := range this.techs[unionId] {
		rsp.Techs[k] = v
	}
	if st, ok := this.unions[unionId]; ok {
		rsp.Honor = st.Honor
	}
	rsp.MyRole = unionRoleOf(rid, unionId)
	return rsp
}

// flagCapacityLocked 当前联盟旗帜上限（基础 + 旗帜数量科技）
func (this *extMgr) flagCapacityLocked(unionId int) int {
	cap := extUnionFlagCfg.MaxFlagsBase + this.techsLocked(unionId)["tech_flag_capacity"]
	return cap
}

// flagCostLocked 当前联盟建旗消耗（建筑学每级 -10% 金币）
func (this *extMgr) flagCostLocked(unionId int) (gold int, honor int) {
	lv := this.techsLocked(unionId)["tech_architecture"]
	gold = extUnionFlagCfg.CostGold * (100 - 10*lv) / 100
	if gold < 0 {
		gold = 0
	}
	return gold, extUnionFlagCfg.CostHonor
}

// connectedToTerritory 校验目标格子是否与现有领土连片（切比雪夫距离 <= ConnectRange）
func (this *extMgr) connectedToTerritoryLocked(rid, unionId, x, y int) bool {
	near := func(px, py int) bool {
		return absInt(px-x) <= extUnionFlagCfg.ConnectRange && absInt(py-y) <= extUnionFlagCfg.ConnectRange
	}
	if cx, cy, ok := ownCityPos(rid); ok && near(cx, cy) {
		return true
	}
	for _, f := range this.flags[unionId] {
		if near(f.X, f.Y) {
			return true
		}
	}
	for _, f := range this.fortress[unionId] {
		if near(f.X, f.Y) {
			return true
		}
	}
	return false
}

// BuildFlag 建旗：权限/连通/上限/资源全部服务端校验
func (this *extMgr) BuildFlag(rid, x, y int) (*proto.ExtFlag, error) {
	unionId := unionIdOf(rid)
	if unionId <= 0 {
		return nil, ExtErrNoUnion
	}
	role := unionRoleOf(rid, unionId)
	if !unionRoleAtLeast(role, extUnionFlagCfg.RequiredRole) {
		return nil, ExtErrNoPermission
	}

	this.mutex.Lock()
	defer this.mutex.Unlock()

	if len(this.flags[unionId]) >= this.flagCapacityLocked(unionId) {
		return nil, ExtErrFlagCapFull
	}
	if !this.connectedToTerritoryLocked(rid, unionId, x, y) {
		return nil, ExtErrNotConnected
	}
	goldCost, honorCost := this.flagCostLocked(unionId)
	st := this.unionStateLocked(unionId)
	if st.Honor < honorCost {
		return nil, ExtErrHonorNotEnough
	}
	if !useGold(rid, goldCost) {
		return nil, ExtErrGoldNotEnough
	}
	st.Honor -= honorCost
	if _, err := db.MasterDB.Table(st).ID(st.Id).Cols("honor").Update(st); err != nil {
		log.DefaultLog.Warn("ext union state update error", zap.Error(err))
	}

	flag := &model.ExtUnionFlag{
		UnionId:    unionId,
		RId:        rid,
		FlagId:     fmt.Sprintf("flag_%d_%d", unionId, time.Now().UnixNano()),
		X:          x,
		Y:          y,
		Durability: extUnionFlagCfg.DurabilityBase,
		BuildEndAt: time.Now().UnixNano()/1e6 + int64(extUnionFlagCfg.BuildTimeSec)*1000,
		CreatedAt:  time.Now(),
	}
	if _, err := db.MasterDB.Table(flag).InsertOne(flag); err != nil {
		log.DefaultLog.Warn("ext union flag insert error", zap.Error(err))
	}
	this.flags[unionId] = append(this.flags[unionId], flag)

	return &proto.ExtFlag{
		Id: flag.FlagId, X: flag.X, Y: flag.Y, Durability: flag.Durability, BuildEndAt: flag.BuildEndAt,
	}, nil
}

// BuildFortress 建要塞
func (this *extMgr) BuildFortress(rid, x, y int) (*proto.ExtFortress, error) {
	unionId := unionIdOf(rid)
	if unionId <= 0 {
		return nil, ExtErrNoUnion
	}
	role := unionRoleOf(rid, unionId)
	if !unionRoleAtLeast(role, extUnionFortressCfg.RequiredRole) {
		return nil, ExtErrNoPermission
	}

	this.mutex.Lock()
	defer this.mutex.Unlock()

	if len(this.fortress[unionId]) >= extUnionFortressCfg.MaxPerUnion {
		return nil, ExtErrFortressCapFull
	}
	if !this.connectedToTerritoryLocked(rid, unionId, x, y) {
		return nil, ExtErrNotConnected
	}
	st := this.unionStateLocked(unionId)
	if st.Honor < extUnionFortressCfg.CostHonor {
		return nil, ExtErrHonorNotEnough
	}
	if !useGold(rid, extUnionFortressCfg.CostGold) {
		return nil, ExtErrGoldNotEnough
	}
	st.Honor -= extUnionFortressCfg.CostHonor
	if _, err := db.MasterDB.Table(st).ID(st.Id).Cols("honor").Update(st); err != nil {
		log.DefaultLog.Warn("ext union state update error", zap.Error(err))
	}

	fort := &model.ExtUnionFortress{
		UnionId:    unionId,
		FortressId: fmt.Sprintf("fort_%d_%d", unionId, time.Now().UnixNano()),
		X:          x,
		Y:          y,
		Level:      1,
		Durability: extUnionFortressCfg.DurabilityBase,
	}
	if _, err := db.MasterDB.Table(fort).InsertOne(fort); err != nil {
		log.DefaultLog.Warn("ext union fortress insert error", zap.Error(err))
	}
	this.fortress[unionId] = append(this.fortress[unionId], fort)

	return &proto.ExtFortress{Id: fort.FortressId, X: fort.X, Y: fort.Y, Level: fort.Level}, nil
}

// TechUp 联盟科技升级：按等级表扣荣誉
func (this *extMgr) TechUp(rid int, techId string) (level int, honor int, err error) {
	unionId := unionIdOf(rid)
	if unionId <= 0 {
		return 0, 0, ExtErrNoUnion
	}
	role := unionRoleOf(rid, unionId)
	if !unionRoleAtLeast(role, extUnionFlagCfg.RequiredRole) {
		return 0, 0, ExtErrNoPermission
	}
	def, ok := extTechDefs[techId]
	if !ok {
		return 0, 0, ExtErrTechNotFound
	}

	this.mutex.Lock()
	defer this.mutex.Unlock()

	techs := this.techsLocked(unionId)
	lv := techs[techId]
	if lv >= def.MaxLevel {
		return lv, this.unionStateLocked(unionId).Honor, ExtErrTechMaxLevel
	}
	cost := def.CostPerLevel[lv]
	st := this.unionStateLocked(unionId)
	if st.Honor < cost {
		return lv, st.Honor, ExtErrHonorNotEnough
	}
	st.Honor -= cost
	if _, err := db.MasterDB.Table(st).ID(st.Id).Cols("honor").Update(st); err != nil {
		log.DefaultLog.Warn("ext union state update error", zap.Error(err))
	}
	lv++
	techs[techId] = lv
	this.persistTechLocked(unionId, techId, lv)
	return lv, st.Honor, nil
}

func (this *extMgr) persistTechLocked(unionId int, techId string, level int) {
	row := &model.ExtUnionTech{}
	ok, err := db.MasterDB.Table(row).Where("union_id=? and tech_id=?", unionId, techId).Get(row)
	if err != nil {
		log.DefaultLog.Warn("ext persist tech get error", zap.Error(err))
		return
	}
	if ok {
		row.Level = level
		if _, err := db.MasterDB.Table(row).ID(row.Id).Cols("level").Update(row); err != nil {
			log.DefaultLog.Warn("ext persist tech update error", zap.Error(err))
		}
		return
	}
	row.UnionId = unionId
	row.TechId = techId
	row.Level = level
	if _, err := db.MasterDB.Table(row).InsertOne(row); err != nil {
		log.DefaultLog.Warn("ext persist tech insert error", zap.Error(err))
	}
}

// ---------- 地图扩展 ----------

// MapState 地图扩展状态（占领者 + 已清除迷雾区域）
func (this *extMgr) MapState() *proto.ExtMapStateRsp {
	this.mutex.RLock()
	defer this.mutex.RUnlock()
	rsp := &proto.ExtMapStateRsp{
		Owners:  make([]proto.ExtNodeOwner, 0, len(this.owners)),
		Cleared: make([]string, 0, len(this.cleared)),
	}
	for _, o := range this.owners {
		rsp.Owners = append(rsp.Owners, proto.ExtNodeOwner{
			Kind: o.Kind, Id: o.NodeId, UnionId: o.UnionId,
			UnionColor: extUnionColor(o.UnionId), HoldEndAt: o.HoldEndAt,
		})
	}
	for r := range this.cleared {
		rsp.Cleared = append(rsp.Cleared, r)
	}
	return rsp
}

// extUnionColor 联盟色（客户端 overlay 配色；无联盟为灰色）
func extUnionColor(unionId int) string {
	if unionId <= 0 {
		return "#808080"
	}
	// 固定调色板，按联盟 id 取模，保证同一联盟颜色稳定
	palette := []string{"#2E6FD8", "#C43A2A", "#2E9B5A", "#B8860B", "#8A4FD8", "#D85AA0"}
	return palette[unionId%len(palette)]
}

// DestroyFlag 摧毁联盟旗帜（服务端权威）：R4 及以上可拆除，移除后广播 ext.union.flagDestroyed
func (this *extMgr) DestroyFlag(rid int, flagId string) error {
	unionId := unionIdOf(rid)
	if unionId <= 0 {
		return ExtErrNoUnion
	}
	if flagId == "" {
		return ExtErrParamInvalid
	}
	if !unionRoleAtLeast(unionRoleOf(rid, unionId), extUnionRoleR4) {
		return ExtErrNoPermission
	}
	this.mutex.Lock()
	defer this.mutex.Unlock()
	list := this.flags[unionId]
	for i, f := range list {
		if f.FlagId != flagId {
			continue
		}
		this.flags[unionId] = append(list[:i], list[i+1:]...)
		if _, err := db.MasterDB.Table(f).ID(f.Id).Delete(f); err != nil {
			log.DefaultLog.Warn("ext union flag delete error", zap.Error(err))
		}
		broadcastUnion(unionId, rid, "ext.union.flagDestroyed", map[string]string{"flagId": flagId})
		return nil
	}
	return ExtErrFlagNotFound
}

// CaptureNode 占领关卡/圣地（服务端权威）：写入归属并广播 ext.map.owner
func (this *extMgr) CaptureNode(rid int, kind, nodeId string, holdSec int) error {
	unionId := unionIdOf(rid)
	if unionId <= 0 {
		return ExtErrNoUnion
	}
	if kind == "" || nodeId == "" {
		return ExtErrParamInvalid
	}
	if holdSec <= 0 {
		holdSec = 3600
	}
	this.mutex.Lock()
	defer this.mutex.Unlock()
	key := kind + "_" + nodeId
	holdEnd := time.Now().Unix() + int64(holdSec)
	o := this.owners[key]
	if o == nil {
		o = &model.ExtMapOwner{Kind: kind, NodeId: nodeId, UnionId: unionId, HoldEndAt: holdEnd}
		if _, err := db.MasterDB.Table(o).InsertOne(o); err != nil {
			log.DefaultLog.Warn("ext map owner insert error", zap.Error(err))
		}
		this.owners[key] = o
	} else {
		o.UnionId = unionId
		o.HoldEndAt = holdEnd
		if _, err := db.MasterDB.Table(o).ID(o.Id).Cols("union_id", "hold_end_at").Update(o); err != nil {
			log.DefaultLog.Warn("ext map owner update error", zap.Error(err))
		}
	}
	broadcastUnion(unionId, rid, "ext.map.owner", &proto.ExtNodeOwner{
		Kind: kind, Id: nodeId, UnionId: unionId, UnionColor: extUnionColor(unionId), HoldEndAt: holdEnd,
	})
	return nil
}

// ClearRegion 清除区域迷雾（供后续战斗/探索玩法调用），并广播 ext.map.regionClear
func (this *extMgr) ClearRegion(rid int, regionId string) bool {
	if regionId == "" {
		return false
	}
	this.mutex.Lock()
	if this.cleared[regionId] {
		this.mutex.Unlock()
		return false
	}
	this.cleared[regionId] = true
	row := &model.ExtMapCleared{RegionId: regionId}
	if _, err := db.MasterDB.Table(row).InsertOne(row); err != nil {
		log.DefaultLog.Warn("ext map cleared insert error", zap.Error(err))
	}
	this.mutex.Unlock()
	broadcastUnion(unionIdOf(rid), rid, "ext.map.regionClear", map[string]string{"regionId": regionId})
	return true
}

// ---------- 全量同步 ----------

// SyncExt 组装扩展模块全量快照
func (this *extMgr) SyncExt(rid int) *proto.ExtSyncRsp {
	unionId := unionIdOf(rid)
	rsp := &proto.ExtSyncRsp{
		Bag:      this.GetBag(rid),
		Gold:     GoldOf(rid),
		UnionId:  unionId,
		Equipped: this.EquippedList(rid),
	}
	if unionId > 0 {
		rsp.Territory = this.Territory(rid)
	}
	rsp.MapState = this.MapState()
	return rsp
}
