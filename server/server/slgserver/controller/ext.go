package controller

// ============================================================================
// ext.go —— 扩展玩法 WS 控制器（道具/锻造/装备/联盟领土/地图扩展）
// 位置：server/slgserver/controller/ext.go
//
// 路由分组 ext（三段式协议名，net/router.go 已支持）：
//   ext.sync / ext.item.use / ext.forge.produce / ext.forge.craft / ext.forge.smelt
//   ext.equip.wear / ext.equip.takeOff
//   ext.union.territory / ext.union.buildFlag / ext.union.buildFortress / ext.union.techUp
//   ext.map.state
// ============================================================================

import (
	"github.com/goinggo/mapstructure"
	"slgserver/constant"
	"slgserver/middleware"
	"slgserver/net"
	"slgserver/server/slgserver/logic/mgr"
	"slgserver/server/slgserver/proto"
)

type Ext struct{}

var DefaultExt = Ext{}

func (this *Ext) InitRouter(r *net.Router) {
	g := r.Group("ext").Use(middleware.ElapsedTime(), middleware.Log(),
		middleware.CheckLogin(), middleware.CheckRole())

	g.AddRouter("sync", this.sync)
	g.AddRouter("item.use", this.itemUse)
	g.AddRouter("forge.produce", this.forgeProduce)
	g.AddRouter("forge.craft", this.forgeCraft)
	g.AddRouter("forge.smelt", this.forgeSmelt)
	g.AddRouter("equip.wear", this.equipWear)
	g.AddRouter("equip.takeOff", this.equipTakeOff)
	g.AddRouter("union.territory", this.unionTerritory)
	g.AddRouter("union.buildFlag", this.unionBuildFlag)
	g.AddRouter("union.buildFortress", this.unionBuildFortress)
	g.AddRouter("union.techUp", this.unionTechUp)
	g.AddRouter("map.state", this.mapState)
}

// ---------- 推送封装 ----------

func extPushItem(rid int, bag map[string]int, used *proto.ExtItemUsed) {
	net.ConnMgr.PushByRoleId(rid, "ext.item.update", &proto.ExtItemUpdatePush{Bag: bag, Used: used})
}

func extPushGold(rid int) {
	net.ConnMgr.PushByRoleId(rid, "ext.gold.sync", mgr.GoldOf(rid))
}

func extPushEquip(rid, generalId int, slots map[string]string) {
	net.ConnMgr.PushByRoleId(rid, "ext.equip.update", &proto.ExtEquipUpdatePush{GeneralId: generalId, Slots: slots})
}

func extPushTerritory(rid int) {
	net.ConnMgr.PushByRoleId(rid, "ext.union.territory", mgr.ExtMgr.Territory(rid))
}

func extPushMapState(rid int) {
	net.ConnMgr.PushByRoleId(rid, "ext.map.state", mgr.ExtMgr.MapState())
}

func extFail(rsp *net.WsMsgRsp, err error) {
	rsp.Body.Code = constant.InvalidParam
	rsp.Body.Msg = map[string]string{"errmsg": err.Error()}
}

// ---------- 全量同步 ----------

func (this *Ext) sync(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	role := roleOf(req)
	rid := role.RId

	snap := mgr.ExtMgr.SyncExt(rid)
	rsp.Body.Code = constant.OK
	rsp.Body.Msg = snap

	// 同步推送各子模块，客户端 Command 收到后自动刷新视图
	extPushGold(rid)
	extPushItem(rid, snap.Bag, nil)
	for _, e := range snap.Equipped {
		extPushEquip(rid, e.GeneralId, e.Slots)
	}
	extPushTerritory(rid)
	extPushMapState(rid)
}

// ---------- 道具 ----------

func (this *Ext) itemUse(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &proto.ExtItemUseReq{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	role := roleOf(req)
	rid := role.RId

	bag, err := mgr.ExtMgr.UseItem(rid, reqObj.ItemId)
	if err != nil {
		extFail(rsp, err)
		return
	}
	rsp.Body.Code = constant.OK
	rsp.Body.Msg = &proto.ExtItemUpdatePush{
		Bag:  bag,
		Used: &proto.ExtItemUsed{ItemId: reqObj.ItemId, Effect: reqObj.Effect},
	}
	extPushItem(rid, bag, &proto.ExtItemUsed{ItemId: reqObj.ItemId, Effect: reqObj.Effect})
}

// ---------- 锻造 ----------

func (this *Ext) forgeProduce(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &proto.ExtForgeProduceReq{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	role := roleOf(req)
	rid := role.RId

	bag, gold, err := mgr.ExtMgr.ForgeProduce(rid, reqObj.MatId)
	if err != nil {
		extFail(rsp, err)
		return
	}
	rsp.Body.Code = constant.OK
	rsp.Body.Msg = &proto.ExtForgeRsp{Bag: bag, Gold: gold}
	extPushGold(rid)
	extPushItem(rid, bag, nil)
}

func (this *Ext) forgeCraft(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &proto.ExtForgeCraftReq{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	role := roleOf(req)
	rid := role.RId

	bag, gold, err := mgr.ExtMgr.ForgeCraft(rid, reqObj.EquipId)
	if err != nil {
		extFail(rsp, err)
		return
	}
	rsp.Body.Code = constant.OK
	rsp.Body.Msg = &proto.ExtForgeRsp{Bag: bag, Gold: gold}
	extPushGold(rid)
	extPushItem(rid, bag, nil)
}

func (this *Ext) forgeSmelt(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &proto.ExtForgeSmeltReq{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	role := roleOf(req)
	rid := role.RId

	bag, gold, err := mgr.ExtMgr.ForgeSmelt(rid, reqObj.EquipId, reqObj.ReturnPercent)
	if err != nil {
		extFail(rsp, err)
		return
	}
	rsp.Body.Code = constant.OK
	rsp.Body.Msg = &proto.ExtForgeRsp{Bag: bag, Gold: gold}
	extPushGold(rid)
	extPushItem(rid, bag, nil)
}

// ---------- 装备 ----------

func (this *Ext) equipWear(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &proto.ExtEquipWearReq{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	role := roleOf(req)
	rid := role.RId

	bag, slots, err := mgr.ExtMgr.EquipWear(rid, reqObj.GeneralId, reqObj.EquipId, reqObj.Slot)
	if err != nil {
		extFail(rsp, err)
		return
	}
	rsp.Body.Code = constant.OK
	rsp.Body.Msg = &proto.ExtEquipUpdatePush{GeneralId: reqObj.GeneralId, Slots: slots}
	extPushItem(rid, bag, nil)
	extPushEquip(rid, reqObj.GeneralId, slots)
}

func (this *Ext) equipTakeOff(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &proto.ExtEquipTakeOffReq{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	role := roleOf(req)
	rid := role.RId

	bag, slots, err := mgr.ExtMgr.EquipTakeOff(rid, reqObj.GeneralId, reqObj.Slot)
	if err != nil {
		extFail(rsp, err)
		return
	}
	rsp.Body.Code = constant.OK
	rsp.Body.Msg = &proto.ExtEquipUpdatePush{GeneralId: reqObj.GeneralId, Slots: slots}
	extPushItem(rid, bag, nil)
	extPushEquip(rid, reqObj.GeneralId, slots)
}

// ---------- 联盟领土 ----------

func (this *Ext) unionTerritory(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	role := roleOf(req)
	rsp.Body.Code = constant.OK
	rsp.Body.Msg = mgr.ExtMgr.Territory(role.RId)
}

func (this *Ext) unionBuildFlag(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &proto.ExtUnionBuildFlagReq{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	role := roleOf(req)
	rid := role.RId

	flag, err := mgr.ExtMgr.BuildFlag(rid, reqObj.X, reqObj.Y)
	if err != nil {
		extFail(rsp, err)
		return
	}
	rsp.Body.Code = constant.OK
	rsp.Body.Msg = flag

	// 扣费与新建旗帜推送
	extPushGold(rid)
	net.ConnMgr.PushByRoleId(rid, "ext.union.flagBuilt", flag)
	extPushTerritory(rid)
}

func (this *Ext) unionBuildFortress(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &proto.ExtUnionBuildFortressReq{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	role := roleOf(req)
	rid := role.RId

	fort, err := mgr.ExtMgr.BuildFortress(rid, reqObj.X, reqObj.Y)
	if err != nil {
		extFail(rsp, err)
		return
	}
	rsp.Body.Code = constant.OK
	rsp.Body.Msg = fort

	extPushGold(rid)
	extPushTerritory(rid)
}

func (this *Ext) unionTechUp(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	reqObj := &proto.ExtUnionTechUpReq{}
	mapstructure.Decode(req.Body.Msg, reqObj)
	role := roleOf(req)
	rid := role.RId

	level, honor, err := mgr.ExtMgr.TechUp(rid, reqObj.TechId)
	if err != nil {
		extFail(rsp, err)
		return
	}
	push := &proto.ExtUnionTechUpPush{TechId: reqObj.TechId, Level: level, Honor: honor}
	rsp.Body.Code = constant.OK
	rsp.Body.Msg = push

	net.ConnMgr.PushByRoleId(rid, "ext.union.techUp", push)
	extPushTerritory(rid)
}

// ---------- 地图扩展 ----------

func (this *Ext) mapState(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
	rsp.Body.Code = constant.OK
	rsp.Body.Msg = mgr.ExtMgr.MapState()
}
