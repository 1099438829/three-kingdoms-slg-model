# 协议总表

> 封包：客户端 `NetManager.send({name, msg})` → `WebSock.packAndSend`（gzip + 握手后 AES）
> 服务端回包：`RspBody{seq, name, code, msg}`；`code=0` 为成功，其余见 `constant/code.go`
> 推送：服务端 `Push(name, data)` → `RspBody{seq:0, name, msg}`；客户端 `NetNode.onMessage` 对 `seq==0` 执行 `EventMgr.emit(name, packet)`（`packet` 是外壳，业务负载在 `packet.msg`）

## 1. 账号 / 角色 / 会话（登录服 + slg 服）

| 协议名 | 端 | 请求字段 | 回包 msg | 说明 |
| --- | --- | --- | --- | --- |
| `account.login` | 客户端 `ServerSession` | `{username, password, ip, hardware}` | `{username, password, session, uid}` | code=5 `UserNotExist` 时客户端转注册 |
| `account.register` | 客户端 `ServerSession` | `{username, password, hardware}` | `{uid, username}` | 服务端 `loginserver/controller/account.go`，用户名 4~20 位、密码 ≥4 位，加盐 md5 |
| `role.enterServer` | 客户端 `ServerSession` | `{session}` | `{role, role_res, time, token}` | 角色不存在返回 code=9 `RoleNotExist`；成功后连接绑定 `role` 属性并注册 `roleCache`（推送可达） |
| `role.create` | 客户端 `ServerSession` | `{nickName, sex, headId}` | `{role}` | 需已登录（`uid` 属性）；重名 code=… |
| `role.myCity` | 客户端 `ServerSession` | `{}` | `{citys:[{cityId,x,y,is_main,...}]}` | 主城坐标供 `MapCommand`/联盟连通性校验使用 |
| `role.myRoleRes` | 客户端 `ServerSession` | `{}` | `{role_res:{wood,iron,stone,grain,gold,decree,...}}` | 金币同步 |

## 2. 扩展玩法 `ext.*`（本 skill 的核心，全部为三段式）

路由：`server/server/slgserver/controller/ext.go`，组前缀 `ext`，消息名取去掉前缀后的整串（如 `ext.item.use` → `item.use`）。

| 协议名 | 请求字段 | 回包 msg | 推送 | 服务端校验要点 |
| --- | --- | --- | --- | --- |
| `ext.sync` | `{}` | `{bag, gold, unionId, equipped:[{generalId,slots}], territory?, mapState?}` | `ext.gold.sync` / `ext.item.update` / `ext.equip.update`×N / `ext.union.territory` / `ext.map.state` | 全量同步入口；进服后调用一次即可点亮所有面板 |
| `ext.item.use` | `{itemId, effect}` | `{bag, used:{itemId,effect}}` | `ext.item.update` | 物品必须存在且 `type=consumable`，数量 ≥1，扣 1 |
| `ext.forge.produce` | `{matId, costGold, timeSec}` | `{bag, gold}` | `ext.gold.sync` + `ext.item.update` | `matId` 必须为 `material`；**金币消耗取服务端表 `extProduceCosts`，忽略 `costGold`** |
| `ext.forge.craft` | `{equipId, cost, timeSec}` | `{bag, gold}` | `ext.gold.sync` + `ext.item.update` | 配方取服务端 `extEquipDefs[equipId].Cost`，忽略客户端 `cost`；材料/金币不足即失败；成品 +1 |
| `ext.forge.smelt` | `{equipId, returnPercent}` | `{bag, gold}` | `ext.gold.sync` + `ext.item.update` | 需持有该装备 ≥1；`returnPercent` 越界回落 50；销毁 1 件，按比例返还金币与材料 |
| `ext.equip.wear` | `{generalId, equipId, slot}` | `{generalId, slots}` | `ext.item.update` + `ext.equip.update` | 武将必须属于自己（`GMgr.HasGeneral`）；`slot` 必须与装备部位一致；原槽位装备退回背包 |
| `ext.equip.takeOff` | `{generalId, slot}` | `{generalId, slots}` | `ext.item.update` + `ext.equip.update` | 空槽位直接返回当前快照（幂等） |
| `ext.union.territory` | `{}` | `{flags, fortresses, fields, techs, honor, gold, myRole}` | — | 无联盟时返回空快照 + `myRole=R1` |
| `ext.union.buildFlag` | `{x, y, cost}` | `flag` | `ext.gold.sync` + `ext.union.flagBuilt` + `ext.union.territory` | 需联盟、R4+、连通、旗帜数 < 3+科技等级、荣誉 ≥500、金币按建筑学折扣（服务端算，忽略 `cost`） |
| `ext.union.buildFortress` | `{x, y, cost}` | `fortress` | `ext.gold.sync` + `ext.union.territory` | 需联盟、R4+、连通、每盟 ≤2、荣誉 ≥2000、金币 50000 |
| `ext.union.techUp` | `{techId, costHonor}` | `{techId, level, honor}` | `ext.union.techUp` + `ext.union.territory` | 需联盟、R4+；等级 < 上限；荣誉按服务端等级表扣（忽略 `costHonor`） |
| `ext.map.state` | `{}` | `{owners, cleared}` | `ext.map.state` | 占领者 + 已清迷雾区域（默认 `R01`） |

### 扩展推送（服务端 → 客户端）

| 推送名 | 负载 | 客户端监听方 | 视图事件 |
| --- | --- | --- | --- |
| `ext.item.update` | `{bag, used?}` | `ExtItemCommand.onItemUpdate` | `ext.item.view`、`ext.speedup` |
| `ext.equip.update` | `{generalId, slots}` | `ExtItemCommand.onEquipUpdate` | `ext.equip.bonus`、`ext.equip.view` |
| `ext.gold.sync` | 裸数字 `gold` | `ExtItemCommand.onGoldSync`、`RokMain.onServerGoldSync` | `ext.gold.view` |
| `ext.union.territory` | 同 `ExtUnionTerritoryRsp` | `ExtUnionCommand.onTerritory` | `ext.union.view`、`ext.union.territoryChanged` |
| `ext.union.flagBuilt` | `{id,x,y,durability,buildEndAt}` | `ExtUnionCommand.onFlagBuilt` | `ext.union.flagBuilt.view` |
| `ext.union.flagDestroyed` | `{flagId}` | `ExtUnionCommand.onFlagDestroyed` | — |
| `ext.union.techUp` | `{techId, level, honor}` | `ExtUnionCommand.onTechUp` | `ext.union.view` |
| `ext.map.state` | `{owners, cleared}` | `ExtMapCommand.onState` | `ext.map.view` |
| `ext.map.owner` | `{kind,id,unionId,unionColor,holdEndAt}` | `ExtMapCommand.onOwner` | `ext.map.owner.view` |
| `ext.map.regionClear` | `{regionId}` | `ExtMapCommand.onRegionClear` | `ext.map.fogClear` |

## 3. 军队 / 战报（服务端权威出征，`ExtArmyProxy`）

| 协议名 | 请求字段 | 回包 msg |
| --- | --- | --- |
| `army.myList` | `{cityId}` | `{cityId, armys:[ServerArmy]}` |
| `army.myOne` | `{cityId, order}` | `{army}` |
| `army.assign` | `{armyId, cmd, x, y}` | `{army}` |
| `army.conscript` | `{armyId, cnts}` | `{army, role_res}` |
| `war.report` | `{}` | `{list:[...]}` |
| `war.read` | `{id}` | `{id}` |

推送：`army.push`（负载 = `proto.Army` 本体）、`warReport.push`。

## 4. 英雄榜 / 短剧

| 协议名 | 请求字段 | 回包 msg |
| --- | --- | --- |
| `general.rank` | `{limit}` | `{list:[HeroRankEntry]}` |
| `general.myGenerals` | `{}` | `{generals:[General]}` |
| `drama.watch` / `drama.finish` | 见 `proto/drama_progress.go` | — |

## 5. 错误码（`server/constant/code.go`）

| code | 含义 | 常见场景 |
| --- | --- | --- |
| 0 | OK | — |
| 1 | `InvalidParam` | 扩展协议校验失败（回包 `msg={errmsg}`） |
| 2 | `DBError` | 数据库异常 |
| 4 | `PwdIncorrect` | 密码错误 |
| 5 | `UserNotExist` | 账号不存在（客户端转注册） |
| 6 | `SessionInvalid` | session 过期 |
| 9 | `RoleNotExist` | 角色不存在（客户端转建角） |
| 16 | `ResNotEnough` | 资源不足 |
| 26 | `GoldNotEnough` | 金币不足 |
| 36 | `PermissionDenied` | 权限不足 |
| 40 | `NotBelongUnion` | 不属于该联盟 |
| -1 | `RoleNotInConnect` | 连接未绑定 role（未 `role.enterServer`） |
| -4 | `ProxyConnectError` | 网关连不上后端服 |

## 6. 城内设施 / 建造队列（服务端权威 + 实时推送）

| 协议名 | 请求字段 | 回包 msg | 推送 | 说明 |
| --- | --- | --- | --- | --- |
| `city.facilities` | `{cityId}` | `{cityId, facilities:[{name,level,type,up_time,end_time,cost}], queue:[CityQueueItem], server_time}` | — | 点击主城/建筑时拉取；会先结算到期升级 |
| `city.queue` | `{cityId}` | `{cityId, queue, server_time}` | — | 仅拉队列进度 |
| `city.upFacility` | `{cityId, fType}` | `{cityId, facility, role_res, queue, server_time}` | `city.queue.push` + `city.facility.update` | 服务端校验/扣资源/入队；`fType` 见 `facility.json`（0 主城、17 伐木、19 磨坊、20 采石、21 民居、5 军营、18 炼铁、13 校场、22 社稷坛） |

推送负载：

| 推送名 | 负载 | 触发 | 客户端处理 |
| --- | --- | --- | --- |
| `city.queue.push` | `{cityId?, queue:[{id,cityId,kind,targetId,targetLv,startAt,endAt,progress}], server_time}` | `logic/city` tick 每秒（有进行中任务时） + 升级请求成功 | `RokMain.onServerQueuePush` → 映射 `buildJob` → 局部刷新队列条/面板/建筑进度 |
| `city.facility.update` | `{cityId, facility, facilities:[...], server_time}` | 队列任务到期完成时 | `RokMain.onServerFacilityUpdate` → 更新等级角标/战力/完成提示 |

- `kind=1` 为设施升级；`endAt/startAt` 为秒级时间戳；客户端用 `server_time` 校准本地时钟（`serverTimeOffset`）。
- 队列表 `tb_city_queue_<serverId>` 由 `CityQueueMgr.Load()` 的 `Sync2` 自动建表并恢复未完成任务。
