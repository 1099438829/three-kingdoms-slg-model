package proto

// ============================================================================
// ext.go —— 扩展玩法（道具/锻造/装备/联盟领土/地图扩展）协议
// 位置：server/slgserver/proto/ext.go
//
// 协议名（路由分组 ext，支持三段式：见 net/router.go）：
//   ext.sync                全量同步（回包 + 推送）
//   ext.item.use            使用消耗品
//   ext.forge.produce       生产材料
//   ext.forge.craft         锻造装备
//   ext.forge.smelt         熔炼装备
//   ext.equip.wear          穿戴装备
//   ext.equip.takeOff       卸下装备
//   ext.union.territory     联盟领土全量
//   ext.union.buildFlag     建旗
//   ext.union.buildFortress 建要塞
//   ext.union.techUp        联盟科技升级
//   ext.map.state           地图扩展状态
//
// 推送（seq=0）：
//   ext.item.update / ext.equip.update / ext.gold.sync
//   ext.union.territory / ext.union.flagBuilt / ext.union.flagDestroyed / ext.union.techUp
//   ext.map.state / ext.map.owner / ext.map.regionClear
// ============================================================================

// ---------- 道具 / 背包 ----------

type ExtItemUseReq struct {
	ItemId string      `json:"itemId"`
	Effect interface{} `json:"effect"`
}

type ExtItemUsed struct {
	ItemId string      `json:"itemId"`
	Effect interface{} `json:"effect"`
}

// ExtItemUpdatePush 背包推送（全量 bag + 可选本次使用信息）
type ExtItemUpdatePush struct {
	Bag  map[string]int `json:"bag"`
	Used *ExtItemUsed   `json:"used,omitempty"`
}

// ---------- 锻造 ----------

type ExtForgeProduceReq struct {
	MatId    string `json:"matId"`
	CostGold int    `json:"costGold"`
	TimeSec  int    `json:"timeSec"`
}

type ExtForgeCraftReq struct {
	EquipId string         `json:"equipId"`
	Cost    map[string]int `json:"cost"`
	TimeSec int            `json:"timeSec"`
}

type ExtForgeSmeltReq struct {
	EquipId       string `json:"equipId"`
	ReturnPercent int    `json:"returnPercent"`
}

type ExtForgeRsp struct {
	Bag  map[string]int `json:"bag"`
	Gold int            `json:"gold"`
}

// ---------- 装备 ----------

type ExtEquipWearReq struct {
	GeneralId int    `json:"generalId"`
	EquipId   string `json:"equipId"`
	Slot      string `json:"slot"`
}

type ExtEquipTakeOffReq struct {
	GeneralId int    `json:"generalId"`
	Slot      string `json:"slot"`
}

// ExtEquipUpdatePush 某武将装备槽推送
type ExtEquipUpdatePush struct {
	GeneralId int               `json:"generalId"`
	Slots     map[string]string `json:"slots"`
}

// ---------- 联盟领土 ----------

type ExtCost struct {
	Gold  int `json:"gold"`
	Honor int `json:"honor"`
}

type ExtFlag struct {
	Id         string `json:"id"`
	X          int    `json:"x"`
	Y          int    `json:"y"`
	Durability int    `json:"durability"`
	BuildEndAt int64  `json:"buildEndAt"`
}

type ExtFortress struct {
	Id    string `json:"id"`
	X     int    `json:"x"`
	Y     int    `json:"y"`
	Level int    `json:"level"`
}

type ExtField struct {
	Id     string `json:"id"`
	Type   string `json:"type"`
	X      int    `json:"x"`
	Y      int    `json:"y"`
	Active bool   `json:"active"`
}

// ExtUnionTerritoryRsp 联盟领土全量快照（同时用于 ext.union.territory 推送）
type ExtUnionTerritoryRsp struct {
	Flags      []ExtFlag      `json:"flags"`
	Fortresses []ExtFortress  `json:"fortresses"`
	Fields     []ExtField     `json:"fields"`
	Techs      map[string]int `json:"techs"`
	Honor      int            `json:"honor"`
	Gold       int            `json:"gold"`
	MyRole     string         `json:"myRole"`
}

type ExtUnionBuildFlagReq struct {
	X    int     `json:"x"`
	Y    int     `json:"y"`
	Cost ExtCost `json:"cost"`
}

type ExtUnionBuildFortressReq struct {
	X    int     `json:"x"`
	Y    int     `json:"y"`
	Cost ExtCost `json:"cost"`
}

type ExtUnionTechUpReq struct {
	TechId    string `json:"techId"`
	CostHonor int    `json:"costHonor"`
}

type ExtUnionTechUpPush struct {
	TechId string `json:"techId"`
	Level  int    `json:"level"`
	Honor  int    `json:"honor"`
}

type ExtUnionFlagDestroyedPush struct {
	FlagId string `json:"flagId"`
}

// ---------- 地图扩展 ----------

type ExtNodeOwner struct {
	Kind       string `json:"kind"`
	Id         string `json:"id"`
	UnionId    int    `json:"unionId"`
	UnionColor string `json:"unionColor"`
	HoldEndAt  int64  `json:"holdEndAt"`
}

type ExtMapStateReq struct {
}

type ExtMapStateRsp struct {
	Owners  []ExtNodeOwner `json:"owners"`
	Cleared []string       `json:"cleared"`
}

type ExtMapRegionClearPush struct {
	RegionId string `json:"regionId"`
}

// ---------- 全量同步 ----------

type ExtSyncReq struct {
}

type ExtSyncRsp struct {
	Bag        map[string]int      `json:"bag"`
	Gold       int                 `json:"gold"`
	UnionId    int                 `json:"unionId"`
	Equipped   []ExtEquipUpdatePush `json:"equipped"`
	Territory  *ExtUnionTerritoryRsp `json:"territory,omitempty"`
	MapState   *ExtMapStateRsp     `json:"mapState,omitempty"`
}
