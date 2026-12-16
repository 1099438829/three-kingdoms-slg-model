---
name: three-kingdoms-slg-net
description: 三国 SLG 原型（Cocos Creator 3.8.5 客户端 + Go slgserver 服务端）的联机与扩展玩法开发指南。当需要在该项目中新增或修改客户端↔服务端协议、排查「客户端发了请求服务端没响应」、接入 ext.* 扩展玩法（道具/锻造/装备/联盟领土/地图扩展）、修改 RokMain 玩法或打包验证时使用。包含协议总表、Go 控制器/模型/管理器范式、Cocos 侧 ExtModule/ServerSession 范式、构建与真机验证流程，以及协议一致性自检脚本。
agent_created: true
---

# 三国 SLG 联机与扩展玩法开发（three-kingdoms-slg-net）

## 适用场景

- 在该仓库新增一条客户端↔服务端协议，或修改已有协议字段。
- 客户端调用无响应 / 推送收不到 / 数据不刷新。
- 扩展玩法 `ext.*`（背包、锻造、装备、联盟领土、地图扩展）的服务端权威逻辑调整。
- 在 `RokMain.ts` 中把本地演示玩法接到服务端，或新增入口。
- 提交前的编译、类型检查、协议一致性校验与 APK 打包。

## 仓库结构与关键文件

| 位置 | 作用 |
| --- | --- |
| `assets/scripts/ext/RokMain.ts` | 主场景控制器（HUD/地图/主城/玩法，约 2900 行），入口 `RokMain.onLoad` |
| `assets/scripts/ext/ExtModule.ts` | 扩展模块唯一入口：`ExtModule.init()` 加载三张配置并注册 `ext.*` 监听 |
| `assets/scripts/ext/Ext{Item,Union,Map}Command.ts` | 扩展协议处理单例（监听推送 → 广播视图事件） |
| `assets/scripts/ext/Ext{Item,Union,Map}Proxy.ts` | 扩展数据缓存 + 请求发送 |
| `assets/scripts/ext/ExtPush.ts` | 推送解包 `extPayload(packet)`（服务端推送外壳是 `RspBody`） |
| `assets/scripts/network/ServerSession.ts` | 联机引导：连接→登录/注册→enterServer→myCity→ext.sync |
| `assets/scripts/network/socket/NetNode.ts` | 请求/推送分发：`seq==0` 为推送，否则匹配请求 |
| `assets/scripts/map/MapCommand.ts` | 只读地图数据入口（主城坐标/玩家 id/联盟 id），数据来自 `ServerSession` |
| `server/net/router.go` | 路由分发，支持多段协议名（`ext.item.use` → 组 `ext`，消息 `item.use`） |
| `server/server/slgserver/controller/ext.go` | 扩展玩法 WS 控制器（`DefaultExt`） |
| `server/server/slgserver/logic/mgr/ext_mgr.go` | 扩展玩法服务端权威逻辑 + 静态定义（内嵌配置） |
| `server/server/slgserver/model/ext.go` | 扩展持久化模型（`tb_ext_*` 分表） |
| `server/server/slgserver/proto/ext.go` | 扩展协议与推送结构 |
| `server/server/slgserver/run/init.go` | 启动初始化 + 路由注册总入口 |
| `server/data/conf/db.sql` | 建表脚本（扩展表已追加等价 SQL） |

详细资料按需读取：

- 协议总表（请求/回包/推送/错误码）：`references/protocols.md`
- 服务端范式（控制器、模型、管理器、推送、路由规则）：`references/server-patterns.md`
- 客户端范式（ExtModule、ServerSession、推送解包、RokMain 接线）：`references/client-patterns.md`
- 构建与真机验证（tsc 检查、go build/test、APK 兜底打包、adb）：`references/build-verify.md`

## 核心流程：新增一条协议（两端同时改）

1. **服务端协议结构**：在 `server/server/slgserver/proto/ext.go`（或对应分组 proto 文件）新增 `XxxReq` / `XxxRsp`，字段 JSON tag 必须与客户端 `msg` 字段完全一致（客户端用 camelCase，如 `itemId`、`costHonor`、`buildEndAt`）。
2. **服务端权威逻辑**：写入 `logic/mgr/ext_mgr.go`（或对应 mgr）。校验、扣费、上限、权限一律在服务端做，**不信任客户端上报的 cost/timeSec/returnPercent**。
3. **服务端控制器**：在 `controller/ext.go` 的 `InitRouter` 注册 `g.AddRouter("xxx.yyy", this.xxxYyy)`，处理器内 `mapstructure.Decode(req.Body.Msg, reqObj)` → 调 mgr → `rsp.Body.Code/Msg` → 用 `net.ConnMgr.PushByRoleId` 推送。
4. **注册控制器**：若新增控制器，必须在 `server/server/slgserver/run/init.go` 的 `initRouter()` 里 `controller.DefaultXxx.InitRouter(MyRouter)`，否则路由存在但永不命中。
5. **客户端发送**：在对应 Proxy 增加 `requestXxx()`，调用 `NetManager.getInstance().send({ name: 'xxx.yyy', msg: {...} })`。
6. **客户端接收推送**：服务端推送名注册在 Command 构造函数 `EventMgr.on('xxx.yyy', handler, this)`；**handler 必须先用 `extPayload(packet)` 解包**（推送外壳为 `{seq:0,name,code,msg}`）。
7. **自检**：运行 `bash .workbuddy/skills/three-kingdoms-slg-net/scripts/check_protocols.sh`，确认客户端发出的协议名都能在服务端路由表中找到、客户端监听的 `ext.*` 推送都有服务端产出。

## 关键陷阱（务必先看）

1. **三段式协议名**：`server/net/router.go` 的 `Router.Run` 已支持多段（第一段为分组前缀，其余整体为消息名）。新增三段式协议前先确认该修复仍在，否则 `ext.item.use` 这类名字会被当作整串 `msgName` 而丢进空前缀组。
2. **推送外壳**：服务端 `Push(name,data)` 发出 `RspBody{Seq:0,Name,Msg}`；客户端 `NetNode.onMessage` 对 `seq==0` 直接 `EventMgr.emit(msg.name, msg)`，**回调拿到的是外壳**。业务负载在 `packet.msg`，必须 `extPayload()` 解包（`ext.gold.sync` 的负载是裸数字）。
3. **推送负载形状**：`army.push` 的负载是 `proto.Army` 本体（没有 `.army` 包装）；`ext.*` 推送负载与对应回包结构一致。
4. **ExtModule 必须先于联机初始化**：`ServerSession.bootstrap()` 依赖 `ext.sync` 触发的推送，若在 `ext.ready` 之前发起，推送会因 Command 未注册而丢失。`RokMain` 已用 `EventMgr.on('ext.ready', this.bootstrapServer)` 保证顺序。
5. **NetNode 离线保护**：`NetNode.connect(null)` 与 `sendPack` 在「从未 connect」时会丢弃请求而不是堆积（否则联网后会把离线期间的旧请求误发出去）。
6. **服务端表结构**：`ExtMgr.Load()` 用 `xorm Sync2` 自动建 `tb_ext_*_<ServerId>` 表；表名带服务器后缀，手工建库需替换 `data/conf/db.sql` 里的 `${SID}`。
7. **联盟荣誉初始值**：`extUnionInitHonor = 5000`，新建联盟领土状态时写入，否则建旗/科技永远因荣誉不足失败。
8. **权限模型**：联盟职位由 `Coalition.Chairman`（R5）/`ViceChairman`（R4）/成员（R1）推导；建旗、建要塞、升科技需 `R4+`（与 `union_config.json` 的 `required_role` 一致）。
9. **连通性校验**：建旗/要塞必须与「主城或已有旗帜/要塞」的切比雪夫距离 ≤ 2（`ConnectRange`），服务端与客户端 `UnionFlagPlacer` 同规则。
10. **客户端不打包 HTML**：本项目始终以 Cocos 原始工程（`assets/scenes/RokScene.scene` + `assets/scripts/ext/RokMain.ts`）为准，不要改造成网页。

## 常用命令

```bash
# 服务端编译（注意：不要整体 go build ./...，server/main 下 5 个 main 文件会冲突）
cd server && go build ./server/slgserver/... ./server/loginserver/... ./net/...
cd server && go test ./net/            # 路由多段分发单测

# 协议一致性自检
bash .workbuddy/skills/three-kingdoms-slg-net/scripts/check_protocols.sh

# 客户端类型检查（用 Cocos 内置 tsc，只关注新增/改动文件）
bash .workbuddy/skills/three-kingdoms-slg-net/scripts/check_client_ts.sh
```

## 联机调试约定

- 网关地址在 `assets/scripts/config/GameConfig.ts`：`serverUrl = ws://127.0.0.1:8004`；真机可用 `window.__SERVER_URL__ = 'ws://192.168.x.x:8004'` 覆盖，`window.__DISABLE_SERVER__ = true` 强制离线演示。
- 客户端首次启动会自动 `account.register` 建号（账号随机生成并存 `localStorage: sanguozhi_account_v1`），随后 `role.enterServer`，角色不存在时 `role.create`。
- 离线（连接失败/5s 超时）不阻塞主流程，`RokMain` 打印「未连接服务器，当前为离线演示模式」，本地演示玩法照常可用。
- 服务端链路：客户端 → `gateserver(8004)` → `account.*` 走 `loginserver(8003)`，其余走 `slgserver(8001)`；推送由 `slgserver → gateserver → 客户端` 透传。
