# 服务端范式（Go slgserver）

## 1. 路由与分组

`server/net/router.go`：

```go
// 支持多段协议名：第一段为分组前缀，其余段整体作为消息名
name := req.Body.Name          // 例：ext.item.use
sArr := strings.Split(name, ".")
prefix := ""
msgName := name
if len(sArr) >= 2 {
    prefix = sArr[0]                       // ext
    msgName = strings.Join(sArr[1:], ".")  // item.use
}
```

- 两段式 `army.myList` → 组 `army`，消息 `myList`（与历史行为一致）。
- 三段式 `ext.item.use` → 组 `ext`，消息 `item.use`，注册时写 `AddRouter("item.use", handler)`。
- 通配组 `r.Group("*")`（网关转发用）能收到所有前缀消息。
- 单测：`server/net/router_test.go`（`go test ./net/`）。

## 2. 控制器模板

```go
package controller

type Ext struct{}
var DefaultExt = Ext{}

func (this *Ext) InitRouter(r *net.Router) {
    g := r.Group("ext").Use(middleware.ElapsedTime(), middleware.Log(),
        middleware.CheckLogin(), middleware.CheckRole())
    g.AddRouter("item.use", this.itemUse)
}

func (this *Ext) itemUse(req *net.WsMsgReq, rsp *net.WsMsgRsp) {
    reqObj := &proto.ExtItemUseReq{}
    mapstructure.Decode(req.Body.Msg, reqObj)
    role := roleOf(req)          // economy.go 定义：req.Conn.GetProperty("role").(*model.Role)
    rid := role.RId

    bag, err := mgr.ExtMgr.UseItem(rid, reqObj.ItemId)
    if err != nil {
        rsp.Body.Code = constant.InvalidParam
        rsp.Body.Msg = map[string]string{"errmsg": err.Error()}
        return
    }
    rsp.Body.Code = constant.OK
    rsp.Body.Msg = &proto.ExtItemUpdatePush{Bag: bag}
    net.ConnMgr.PushByRoleId(rid, "ext.item.update", &proto.ExtItemUpdatePush{Bag: bag})
}
```

要点：

- 中间件顺序固定：`ElapsedTime()`, `Log()`, `CheckLogin()`（要求 `uid`）, `CheckRole()`（要求 `role`）。
- 参数解码统一 `mapstructure.Decode(req.Body.Msg, reqObj)`（不是 json.Unmarshal）。
- `rsp.Body.Msg` 必须在设置 `Code` 前后都可写；失败分支返回 `{errmsg}` 便于客户端日志。
- **新控制器必须在 `run/init.go` 的 `initRouter()` 注册**，否则路由存在但不会被调用。

## 3. 推送

```go
net.ConnMgr.PushByRoleId(rid, "ext.gold.sync", mgr.GoldOf(rid))   // 单发
net.ConnMgr.Push(pushSync)                                        // 按归属/视野广播（conn.PushSync 接口）
```

- 推送只能到达 `roleCache` 里的连接，即必须已 `role.enterServer`（`ConnMgr.RoleEnter`）。
- 推送 `data` 即客户端 `packet.msg`，客户端需 `extPayload(packet)` 解包。
- 网关 `gateserver` 的 `onPush` 会把后端推送原样转发给客户端（`gateConn.Push(body.Name, body.Msg)`）。
- 既有推送名：`army.push`、`warReport.push`、`roleRes.push`、`roleAttr.push`、`roleBuild.push`、`roleCity.push`、`general.push`、`skill.push`、`drama.progress.push`、`wallet.push`、`unionApply.push`、`dimension.push`、`dimension.energy.push`、`ext.*`。

## 4. 持久化模型

```go
type ExtRoleItem struct {
    Id     int    `xorm:"id pk autoincr"`
    RId    int    `xorm:"rid index"`
    ItemId string `xorm:"item_id varchar(64)"`
    Count  int    `xorm:"count"`
}
func (this *ExtRoleItem) TableName() string {
    return "tb_ext_item" + fmt.Sprintf("_%d", ServerId)   // 按服分表
}
```

- 表名必须带 `_<ServerId>` 后缀（`model.ServerId` 在 `run.Init()` 里由 `logic.server_id` 赋值，必须在 `ExtMgr.Load()` 之前）。
- 建表：`ExtMgr.Load()` 里 `db.MasterDB.Sync2(new(model.ExtRoleItem), ...)` 自动建表；`data/conf/db.sql` 同步维护等价 SQL（`${SID}` 占位）。
- 写入方式：本项目既有模型用「异步 channel 队列」落库（`role_res.go`/`wallet.go`/`storylet_state.go`）；`ext_mgr.go` 采用「内存缓存 + 直写 DB」的简单写法（操作低频）。新增高频写操作时改走异步队列。
- 查询：`db.MasterDB.Table(row).Where(...).Get(row)`、`.Find(&list)`、`.InsertOne(row)`、`.ID(row.Id).Cols(...).Update(row)`、`.ID(row.Id).Delete(row)`。

## 5. 管理器（logic/mgr）约定

- 单例：`var ExtMgr = &extMgr{...}`，内部 `sync.RWMutex`，`Load()` 在 `run.Init()` 调用。
- 服务端权威：所有静态定义（物品类型、装备配方、材料成本、联盟配置、科技等级表）内嵌在 `ext_mgr.go`，**与客户端 `assets/resources/config/{item,union,map}_config.json` 保持同值**。改配置必须两端同步改。
- 资源扣减：`useGold(rid, cost)` / `addGold(rid, delta)` 内部走 `RResMgr.Get(rid)` 并 `res.SyncExecute()`（会触发 `roleRes.push`）。
- 联盟：`RAttrMgr.UnionId(rid)` 取联盟 id；`UnionMgr.Get(unionId)` 取 `Coalition`（`Chairman`/`ViceChairman`）推导 `R5/R4/R1`；`RCMgr.GetByRId(rid)` 取主城坐标（`IsMain == 1`）。
- 武将归属：`GMgr.HasGeneral(rid, generalId)`。
- 错误用包级 `var ExtErrXxx = errors.New("中文提示")`，控制器统一转 `constant.InvalidParam` + `{errmsg}`。

## 6. 账号注册（登录服）

`server/server/loginserver/controller/account.go` 新增 `account.register`：
校验用户名 4~20 / 密码 ≥4 → 查重（存在返回 `UserExist`）→ `passcode = fmt.Sprintf("%x", rand.Int31())`、`passwd = util.Password(pwd, passcode)` → 插入 `tb_user_info`。
`isAccount()` 在网关里按前缀 `account` 分流到 `loginProxy(8003)`，与段数无关。

## 7. 编译注意

- `server/main/` 下 5 个入口文件同属 `package main`，**不能 `go build ./...`**；按包编译：
  `go build ./server/slgserver/... ./server/loginserver/... ./net/...`
- 配置文件路径固定为 `<ROOT>/data/conf/env.ini`（`env.ini.example` 为模板，`password` 需替换）。

## 8. 定时调度与建造队列（主流游戏服 tick 分层）

- **统一调度**：`logic/tick.go` 的 `RegisterTick(name, interval, fn)` + `StartTicker()`；`logic.AfterInit()` 里注册任务，单协程每秒驱动、任务 panic 自动捕获，`logic.RunTick(now)` 可单测。
- **队列模型**：`model/city_queue.go`（`tb_city_queue_<serverId>`，状态 0 进行中/1 完成/2 取消，`kind=1` 设施升级）。
- **队列管理器**：`mgr.CityQueueMgr`（`Load/Enqueue/Complete/ActiveByRole/ActiveByCity/ActiveRoles/DueJobs`），同城同目标重复入队自动取消旧任务；**mgr 层不直接推送**。
- **业务推进**：`logic/city/city_logic.go` 的 `CityLogic.Tick(now)`：
  1. `DueJobs(now)` 到期 → `RFMgr.Settle(cityId)` 推进等级并落库 → `Complete` → 推 `city.facility.update` + `city.queue.push`；
  2. 其余进行中任务 → 每秒推 `city.queue.push`（只推在线角色，`PushByRoleId` 离线返回 false）。
- **设施结算**：`RFMgr.Settle(cid)` 在写锁内对每个设施 `GetLevel()` 并只在有变化时 `SyncExecute()`；`UpFacility` 用独立 `upMutex` 串行化（避免与 `RResMgr` 互调死锁），成功后 `CityQueueMgr.Enqueue(...)`。
- **控制器**：`controller/city.go` 的 `facilities/queue/upFacility` 统一调用 `city.Default.BuildFacilities/BuildQueue/PushQueue/PushFacility`，返回 `server_time` 供客户端校准倒计时。
- **新增周期逻辑**：不要直接 `go func(){ for { time.Sleep } }`，统一 `RegisterTick` 注册，保持 tick 层可观测、可测试。
