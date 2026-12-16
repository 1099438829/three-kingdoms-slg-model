package model

// ============================================================================
// ext.go —— 扩展玩法持久化模型（道具/装备/联盟领土/地图扩展）
// 位置：server/slgserver/model/ext.go
// 说明：全部使用独立 tb_ext_* 表（按服分表 _<ServerId>），不改动原有表结构。
//       建表由 logic/mgr/ext_mgr.go 的 Load() 中 Sync2 自动完成，
//       同时 data/conf/db.sql 提供等价 SQL 供手工建库。
// ============================================================================

import (
	"fmt"
	"time"
)

// ---------- 背包 ----------

type ExtRoleItem struct {
	Id     int    `xorm:"id pk autoincr"`
	RId    int    `xorm:"rid index"`
	ItemId string `xorm:"item_id varchar(64)"`
	Count  int    `xorm:"count"`
}

func (this *ExtRoleItem) TableName() string {
	return "tb_ext_item" + fmt.Sprintf("_%d", ServerId)
}

// ---------- 装备穿戴 ----------

type ExtRoleEquip struct {
	Id        int    `xorm:"id pk autoincr"`
	RId       int    `xorm:"rid index"`
	GeneralId int    `xorm:"general_id"`
	Slot      string `xorm:"slot varchar(32)"`
	EquipId   string `xorm:"equip_id varchar(64)"`
}

func (this *ExtRoleEquip) TableName() string {
	return "tb_ext_equip" + fmt.Sprintf("_%d", ServerId)
}

// ---------- 联盟领土 ----------

type ExtUnionState struct {
	Id      int `xorm:"id pk autoincr"`
	UnionId int `xorm:"union_id unique"`
	Honor   int `xorm:"honor"`
}

func (this *ExtUnionState) TableName() string {
	return "tb_ext_union_state" + fmt.Sprintf("_%d", ServerId)
}

type ExtUnionTech struct {
	Id      int    `xorm:"id pk autoincr"`
	UnionId int    `xorm:"union_id index"`
	TechId  string `xorm:"tech_id varchar(64)"`
	Level   int    `xorm:"level"`
}

func (this *ExtUnionTech) TableName() string {
	return "tb_ext_union_tech" + fmt.Sprintf("_%d", ServerId)
}

type ExtUnionFlag struct {
	Id         int       `xorm:"id pk autoincr"`
	UnionId    int       `xorm:"union_id index"`
	RId        int       `xorm:"rid"`
	FlagId     string    `xorm:"flag_id varchar(64) unique"`
	X          int       `xorm:"x"`
	Y          int       `xorm:"y"`
	Durability int       `xorm:"durability"`
	BuildEndAt int64     `xorm:"build_end_at"`
	CreatedAt  time.Time `xorm:"created_at"`
}

func (this *ExtUnionFlag) TableName() string {
	return "tb_ext_union_flag" + fmt.Sprintf("_%d", ServerId)
}

type ExtUnionFortress struct {
	Id         int    `xorm:"id pk autoincr"`
	UnionId    int    `xorm:"union_id index"`
	FortressId string `xorm:"fortress_id varchar(64) unique"`
	X          int    `xorm:"x"`
	Y          int    `xorm:"y"`
	Level      int    `xorm:"level"`
	Durability int    `xorm:"durability"`
}

func (this *ExtUnionFortress) TableName() string {
	return "tb_ext_union_fortress" + fmt.Sprintf("_%d", ServerId)
}

// ---------- 地图扩展（关卡/圣地占领 + 区域迷雾清除） ----------

type ExtMapOwner struct {
	Id        int    `xorm:"id pk autoincr"`
	Kind      string `xorm:"kind varchar(32)"`
	NodeId    string `xorm:"node_id varchar(64)"`
	UnionId   int    `xorm:"union_id"`
	HoldEndAt int64  `xorm:"hold_end_at"`
}

func (this *ExtMapOwner) TableName() string {
	return "tb_ext_map_owner" + fmt.Sprintf("_%d", ServerId)
}

type ExtMapCleared struct {
	Id       int    `xorm:"id pk autoincr"`
	RegionId string `xorm:"region_id varchar(64) unique"`
}

func (this *ExtMapCleared) TableName() string {
	return "tb_ext_map_cleared" + fmt.Sprintf("_%d", ServerId)
}
