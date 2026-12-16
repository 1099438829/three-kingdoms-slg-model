package logic

import (
	"time"

	"slgserver/server/slgserver/logic/army"
	"slgserver/server/slgserver/logic/city"
	"slgserver/server/slgserver/logic/mgr"
	"slgserver/server/slgserver/logic/union"
	"slgserver/server/slgserver/model"
)

var Union *union.UnionLogic
var ArmyLogic *army.ArmyLogic
var CityLogic *city.CityLogic

func BeforeInit() {
	//初始化一些方法
	model.ArmyIsInView = army.ArmyIsInView
	model.GetUnionId = union.GetUnionId
	model.GetRoleNickName = mgr.RoleNickName
	model.GetParentId = union.GetParentId
	model.GetMainMembers = union.GetMainMembers
	model.GetUnionName = union.GetUnionName
	model.GetYield = mgr.GetYield
	model.GetDepotCapacity = mgr.GetDepotCapacity
	model.GetCityCost = mgr.GetCityCost
	model.GetMaxDurable = mgr.GetMaxDurable
	model.GetCityLv = mgr.GetCityLV
	model.MapResTypeLevel = mgr.NMMgr.MapResTypeLevel
}

//逻辑相关的初始化放在这里
func Init() {
	Union = union.Instance()
	ArmyLogic = army.Instance()
	CityLogic = city.Default
}

// AfterInit 注册所有周期任务并启动统一 tick 调度器
func AfterInit() {
	// 地图建筑：放弃 / 拆除到期检查
	RegisterTick("map.build.giveup", time.Second, func(now int64) {
		buildIds := mgr.RBMgr.CheckGiveUp()
		for _, buildId := range buildIds {
			ArmyLogic.GiveUp(buildId)
		}
	})
	RegisterTick("map.build.destroy", time.Second, func(now int64) {
		buildIds := mgr.RBMgr.CheckDestroy()
		for _, buildId := range buildIds {
			ArmyLogic.Interrupt(buildId)
		}
	})
	// 城内建造/升级队列：推进完成 + 实时推送
	RegisterTick("city.queue", time.Second, func(now int64) {
		CityLogic.Tick(now)
	})
	StartTicker()
}
