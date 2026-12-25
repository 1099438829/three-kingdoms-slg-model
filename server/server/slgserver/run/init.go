package run

import (
	"slgserver/config"
	"slgserver/db"
	"slgserver/net"
	"slgserver/server/slgserver/controller"
	"slgserver/server/slgserver/logic"
	"slgserver/server/slgserver/logic/mgr"
	"slgserver/server/slgserver/model"
	"slgserver/server/slgserver/static_conf"
	"slgserver/server/slgserver/static_conf/dimension"
	"slgserver/server/slgserver/static_conf/drama"
	"slgserver/server/slgserver/static_conf/economy"
	"slgserver/server/slgserver/static_conf/facility"
	"slgserver/server/slgserver/static_conf/general"
	"slgserver/server/slgserver/static_conf/npc"
	"slgserver/server/slgserver/static_conf/skill"
	"slgserver/server/slgserver/static_conf/storylet"
)

var MyRouter = &net.Router{}

func Init() {
	db.MustTestDB()

	static_conf.Basic.Load()
	static_conf.MapBuildConf.Load()
	static_conf.MapBCConf.Load()

	facility.FConf.Load()
	general.GenBasic.Load()
	skill.Skill.Load()
	general.General.Load()
	npc.Cfg.Load()
	// 叙事/短剧/经济/维度配置（新增玩法依赖）
	drama.Drama.Load()
	storylet.Storylet.Load()
	economy.Conf.Load()
	dimension.Dimension.Load()

	serverId := config.File.MustInt("logic", "server_id", 1)
	model.ServerId = serverId

	logic.BeforeInit()

	mgr.NMMgr.Load()
	//需要先加载联盟相关的信息
	mgr.UnionMgr.Load()
	mgr.RAttrMgr.Load()
	mgr.RCMgr.Load()
	mgr.RBMgr.Load()
	mgr.RFMgr.Load()
	mgr.CityQueueMgr.Load() // 城内建造队列恢复（表结构自动同步）
	mgr.RResMgr.Load()
	mgr.SkillMgr.Load()
	mgr.GMgr.Load()
	mgr.AMgr.Load()
	mgr.ExtMgr.Load() // 扩展玩法表结构同步 + 缓存载入
	logic.Init()
	logic.AfterInit()

	//全部初始化完才注册路由，防止服务器还没启动就绪收到请求
	initRouter()
}

func initRouter() {

	controller.DefaultRole.InitRouter(MyRouter)
	controller.DefaultMap.InitRouter(MyRouter)
	controller.DefaultCity.InitRouter(MyRouter)
	controller.DefaultGeneral.InitRouter(MyRouter)
	controller.DefaultArmy.InitRouter(MyRouter)
	controller.DefaultWar.InitRouter(MyRouter)
	controller.DefaultCoalition.InitRouter(MyRouter)
	controller.DefaultInterior.InitRouter(MyRouter)
	controller.DefaultSkill.InitRouter(MyRouter)
	// 新增玩法控制器（此前已实现但从未注册，导致客户端请求无路由）
	controller.DefaultDimension.InitRouter(MyRouter)
	controller.DefaultDimensionAction.InitRouter(MyRouter)
	controller.DefaultRegionAction.InitRouter(MyRouter)
	controller.DefaultGameAction.InitRouter(MyRouter)
	controller.DefaultDrama.InitRouter(MyRouter)
	controller.DefaultStorylet.InitRouter(MyRouter)
	controller.DefaultEconomy.InitRouter(MyRouter)
	// 扩展玩法（道具/锻造/装备/联盟领土/地图扩展）
	controller.DefaultExt.InitRouter(MyRouter)
}
