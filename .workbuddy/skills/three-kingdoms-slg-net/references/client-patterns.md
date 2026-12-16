# 客户端范式（Cocos Creator 3.8.5 TypeScript）

## 1. 场景与入口

- 场景：`assets/scenes/RokScene.scene`，根节点挂 `RokMain`（`assets/scripts/ext/RokMain.ts`）。
- 节点 layer 统一 `33554432`（`UI_2D`），`RokMain` 内常量 `L`。
- `RokMain.onLoad()` 顺序：
  1. 注册事件（`ext.army.updated` / `ext.warReport.updated` / `server.session.ready` / `ext.gold.sync`）
  2. `ExtModule.init()`（加载三张配置 → 注册 `ext.*` 推送监听）
  3. `EventMgr.on('ext.ready', this.bootstrapServer)`（配置就绪后再联机，避免推送丢失）
  4. 加载图集 → `buildWorld/build3D/buildCity/buildHUD` → `loadGame()`
  5. 若 `ext.ready` 早于阶段 4，`if (ExtModule.ready) this.bootstrapServer()` 补一次

## 2. 联机会话 ServerSession

`assets/scripts/network/ServerSession.ts`（单例 `ServerSession`）：

```ts
ServerSession.bootstrap()        // Promise<boolean>：连接→登录/注册→enterServer→myCity→myRoleRes→ext.sync
ServerSession.send(name, msg)    // Promise<{code, msg}>，未连接/超时返回负 code（-996/-998/-999）
ServerSession.connected / loggedIn / inRole
ServerSession.role / roleRes / city / cities / unionId / rid / gold
```

流程细节：

1. `NetManager.getInstance().connect({ url: GameConfig.resolveServerUrl(), autoReconnect: -1 })`，等 `NetEvent.ServerCheckLogin`（握手完成）或 5s 超时。
2. `account.login`；`code==5`（UserNotExist）→ `account.register` → 再 `account.login`。账号密码由 `localStorage: sanguozhi_account_v1` 持久化，首次随机生成（`rok_xxxx` / `sgz_xxxx`）。
3. `role.enterServer {session}`；`code==9`（RoleNotExist）→ `role.create {nickName, sex, headId}` → 重试。
4. `role.myCity` 取主城（`is_main`），写入 `ServerSession.city`，`MapCommand.cityProxy.getMyMainCity()` 随之生效。
5. `role.myRoleRes` / `ext.sync` 同步金币与扩展数据。
6. 全部成功 → `EventMgr.emit('server.session.ready', snapshot)`；失败 → `EventMgr.emit('server.session.failed', {stage, code, message})`，不抛异常、不阻塞离线演示。

`GameConfig`（`assets/scripts/config/GameConfig.ts`）：`serverUrl`、`autoConnect`、`resolveServerUrl()`（支持 `window.__SERVER_URL__` / `window.__DISABLE_SERVER__`）。

## 3. 扩展模块 ExtModule

```ts
ExtModule.init()      // 幂等：ExtConfig.loadAll() → new ExtItemCommand/ExtUnionCommand/ExtMapCommand → ExtUIRouter.init() → emit 'ext.ready'
ExtModule.ready       // 配置与 Command 是否就绪（UI 入口用它做 enabled 判断）
ExtModule.sync()      // 发 ext.sync 请求全量刷新
ExtModule.destroy()   // 销毁单例（回滚用）
```

三件套职责：

- `Ext*Proxy`：缓存数据（`bag`/`equipped`/`gold`、`flags`/`techs`/`honor`、`owners`/`clearedRegions`）+ `requestXxx()` 发协议。
- `Ext*Command`：监听服务端推送 → 更新 Proxy → 广播视图事件（`ext.item.view`、`ext.union.view`、`ext.map.view` 等）。
- `ExtUIRouter`：`ExtUIRouter.open({name:'ItemBag'|'Forge'|'GeneralEquip'|'UnionTerritory', generalId?})` 加载 `assets/resources/prefab_ext/*.prefab`。

## 4. 推送解包（最容易踩的坑）

服务端推送到客户端是 `RspBody` 外壳，`NetNode.onMessage` 直接 `EventMgr.emit(msg.name, msg)`：

```ts
// 外壳：{ seq: 0, name: 'ext.item.update', code: 0, msg: { bag: {...} } }
import { extPayload } from './ExtPush';

private onItemUpdate(packet: any): void {
    const msg = extPayload(packet) || {};   // 取出真正的业务负载
    this._proxy.bag = msg.bag || {};
}
```

- `ext.gold.sync` 的负载是**裸数字**，`Number(extPayload(packet) || 0)`。
- `army.push` 的负载是 `proto.Army` 本体：`const p = extPayload(packet); const army = p.army || (p.id !== undefined && p.cityId !== undefined ? p : null)`。
- 请求回包（`seq != 0`）在 `NetManager.send(...).then(packet => packet.rsp)`，其中 `packet.rsp = {seq,name,code,msg}`，业务负载在 `packet.rsp.msg`。

## 5. 请求封装参考

```ts
// 简单直发（Proxy 内）
NetManager.getInstance().send({ name: 'ext.item.use', msg: { itemId, effect } });

// 需要回包/错误码（参考 ExtArmyProxy.request / ServerSession.send）
NetManager.getInstance().send({ name, msg }).then((packet: any) => {
    const rsp = packet && packet.rsp ? packet.rsp : {};
    const code = Number(rsp.code !== undefined ? rsp.code : 0);
    const value = rsp.msg !== undefined ? rsp.msg : null;
});
```

## 6. 离线保护

- `NetNode.connect(options)` 对 `null` 直接返回 `false`（离线模式不崩溃）。
- `NetNode.sendPack` 在 `Closed` 且从未配置连接参数时**丢弃请求**并 `console.warn`，不堆积到 `_requests`（避免联网后误发旧请求）。
- 未联网时 `MapCommand.cityProxy.getMyMainCity()` 返回兜底 `{x:10,y:10}`，`getMyPlayerId()` 返回 1001，`myUnionId` 返回 1，保证扩展面板可离线演示。

## 7. RokMain 玩法接线约定

- 服务端金币：监听 `ext.gold.sync`（`onServerGoldSync`），`ServerSession.inRole` 为真时覆盖 `this.res.gold` 并 `updateRes()`。
- 服务端出征：`onServerSessionReady` 中 `enableServerArmy(0, cityId)` 自动取首支队伍（`army.myList` → `armies[0]`），之后 `dispatchServerMarch` 走 `army.assign`。
- 背包面板（`openModule('bag')`）底部三个入口：服务端背包（`ItemBag`）、铁匠铺（`Forge`）、统帅装备（`GeneralEquip`，`general.myGenerals` 取首个 `id`）。
- 联盟面板（`openModule('alliance')`）新增：联盟领土（先 `requestTerritory()` 再开 `UnionTerritory`）、地图扩展同步（`ext.map.requestMapExt()`）。
- 铁匠铺建筑面板（`iso_forge`）新增「服务端锻造」按钮。
- 所有扩展入口用 `ExtModule.ready` 做可用性判断，未就绪时 `this.log('扩展配置尚未就绪')`。

## 8. 本地演示与服务的边界

- `RokMain` 仍保留本地演示玩法（签到/活动/任务/建造/本地资源产出/本地锻造），断网时完整可玩。
- 联网后服务端权威的部分：金币（`ext.gold.sync`）、背包与装备（`ext.item.*`/`ext.equip.*`）、联盟领土（`ext.union.*`）、地图扩展（`ext.map.*`）、出征与战报（`army.*`/`war.*`）、英雄榜（`general.rank`）。
- 不要把本地演示的扣除逻辑当成服务端结果；新增玩法优先走服务端权威 + 推送刷新。

## 9. 引导仅首次 + 城池局部刷新

### 引导（DramaPlayer / CivSelect / GuideFlow）
- 三段标记各自持久化：开场短剧 `rok_guide_version_v<guide.version>`、选阵营 `sg_civ_chosen`、聚光引导 `rok_tutorial_v<guide.version>`。
- `DramaPlayer.showGuide` 入口已看过短剧直接 `onReady()+onDone(true)`；`onGuideDone` 链依次判断 `CivSelect.chosen()` / `GuideFlow.isDone(version)`，全部完成即结束，后续启动不再出现。
- 开场视频播完不自动跳转：竖屏 `VEnter`（进入战役战场）与横屏 `Play` 初始 `active=false`，在 `onCompleted → showGuideEnter()` 时才显示，点击才 `close(true)` 进入引导链；跳过/× 仍可直接进入。

### 城池面板与升级进度（RokMain）
- `openBuilding(b)`：同建筑且面板存在 → 只 `updateBuildingPanel(b)` 原地改文本/按钮态；切换建筑才 `buildBuildingPanel` 重建。禁止在升级/推送回调里重建面板。
- 面板引用存 `this.bp = { b, title, status, buttons:{name:{node,label,hex}}, extra }`；按钮始终挂点击监听，用 `setButtonState` 改 `Button.interactable` + 原地 `rect` 重绘。
- `refreshQueue()` 只创建一次 `QBar`/`QText`/背景 Graphics，之后 `clear()` 重绘 + 改 `label.string`；同时 `updateBuildingProgress()` 更新每个建筑 `Prog` 进度条与缩放脉冲。
- 联机升级：`startBuildingUpgrade` 调 `city.upFacility`；`city.facilities` 快照经 `applyCitySnapshot` 应用；`onServerQueuePush` / `onServerFacilityUpdate` 用 `extPayload(packet)` 取负载，映射 `FACILITY_BY_KIND`（建筑 kind ↔ facility type）驱动局部刷新；`buildJob.server=true` 时本地 `updateBuildJob` 不结算。
- 离线仍保留本地 `buildJob/trainJob` 倒计时与存档，联机后以服务端队列为准（`loadGame` 丢弃 `server:true` 任务）。
