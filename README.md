# Three Kingdoms SLG Model

三国题材 SLG 的 Cocos Creator 客户端原型 + 配套 Go 后端服务。

## 结构

```
./
├── assets/             Cocos Creator 场景、脚本与资源
│   └── scripts/        TypeScript 游戏逻辑
├── profiles/           Cocos 构建配置
├── settings/           Cocos 项目设置
├── _verify_*.js        验证脚本
└── server/             Go 后端（slgserver）
    ├── config/         配置加载
    ├── net/            网络层（TCP/WebSocket 路由）
    ├── server/         各微服务（login/gate/game/http/chat/slg）
    ├── util/           工具（加解密、会话、MsgPack）
    ├── data/conf/      数据库建表 SQL + 配置 JSON
    ├── go.mod
    └── LICENSE         Apache-2.0
```

## 客户端

用 Cocos Creator 3.8.5 打开仓库根目录（含 `assets/`、`settings/`、`profiles/`），在编辑器中预览或构建 Web/Android。

主界面保留原有墨青、暖金视觉风格。右侧“服务”入口提供账号登录/注册、普通商店、积分商店、邮件、世界/联盟聊天、账号中心、支付收银台和 GM 后台入口。面板使用 `UiKit` 的安全区和缩放适配，支持触控及横竖屏布局；Android 构建配置已移除本机 SDK 路径，并允许横竖屏，真机验证仍需在目标设备上执行。

### 服务端地址配置

客户端默认不访问回环地址，未配置时保持现有离线演示玩法。部署时可通过页面全局变量覆盖，无需重新打包：

```js
window.__SERVER_URL__ = 'wss://game.example.com/ws'; // 可选的旧版 WebSocket 网关
window.__WEB_URL__ = 'https://api.example.com';     // lifecycle HTTP API origin
window.__APP_URL__ = 'https://game.example.com';    // 支付返回页 origin
```

HTTP 客户端默认请求同源 `/api/v1`。Web 预览需要把 `/api/v1` 反向代理到 Go HTTP 服务；不要在浏览器代码中写死 `127.0.0.1` 或 `localhost`。Android 可在启动脚本或构建注入上述全局变量，也可在“服务 → 服务”面板中保存 API、WebSocket 和支付返回地址，无需重新打包。原生端未填写 API 地址时不会猜测一个回环地址，离线演示仍可使用。

## 后端

Go 1.14+，依赖见 `server/go.mod`。注意 `server/main/` 下多个入口同属 `package main`，请单独编译，不要执行整体 `go build ./...`。

```bash
cd server
cp data/conf/env.ini.example data/conf/env.ini
# 编辑 env.ini 填入数据库账号密码；不要把真实密码提交到 Git
# 本地无 MySQL 时可显式使用内存存储：
SLG_STORAGE=memory HTTP_ADDR=0.0.0.0:8088 go run ./main/httpserver.go
# 生产数据库模式：
SLG_STORAGE=sql go run ./main/httpserver.go
```

`SLG_STORAGE` 支持 `auto`（默认）、`memory`、`sql`。未配置 MySQL 的本地 checkout 可回退内存存储；已经配置 MySQL 时连接或建表失败会直接启动失败，避免生产数据静默丢失。HTTP 地址可用 `HTTP_ADDR` 覆盖，也可用 `HTTP_HOST`/`PORT` 单独覆盖。

### Life services API

生命周期接口位于 `/api/v1`，包含注册/登录/退出、钱包与商品、邮件领取、聊天、订单查询、支付回调和 GM 操作。成功响应为 `{ "code": 0, "data": ... }`。

生产环境通过环境变量配置，真实密钥只放在部署环境中，不应写进聊天、Git 或客户端：

```bash
export HTTP_ALLOWED_ORIGINS='https://game.example.com'
export APP_URL='https://game.example.com'
export PAYMENT_PROVIDER='stripe'
export STRIPE_SECRET_KEY='set-in-the-deployment-environment'
export STRIPE_WEBHOOK_SECRET='set-in-the-deployment-environment'
export GM_ADMIN_TOKEN='set-in-the-deployment-environment'
```

跨域 Web 客户端必须显式配置 `HTTP_ALLOWED_ORIGINS`；未配置时仅允许同源请求，只有明确设置 `*` 才开放任意来源。Stripe 使用服务端下单和 webhook 本地验签，回调会核对订单渠道、金额和 provider reference，并进行事务幂等发货。生命周期和旧版 `/pay/notify` 的模拟渠道均默认关闭，必须同时设置 `PAYMENT_ALLOW_MOCK=1` 和 `PAYMENT_MOCK_SECRET`，并使用 HMAC-SHA256 验签；不要在生产开启模拟支付。微信、支付宝渠道尚需接入各自的生产 SDK/平台证书验签，未实现验签时不会创建无法发货的订单，也不会把回调伪装成已完成支付。

数据库会自动创建 `lifecycle_*` 表；也可将 `server/data/conf/db.sql` 与生命周期建表语句纳入部署迁移流程。GM 令牌应由独立管理后台持有并定期轮换；客户端仅在当前内存会话使用，不会写入共享本地存储。

## 资源与许可

`assets/resources/lifecycle/` 中的商城横幅、邮件图标和 GM 图标为本项目生成的 原创 UI 资源，并附 Cocos `.meta`。 既有 `preview/`、`drama-cdn/` 和外部视频 fallback 的来源/授权需要在生产发布前逐项确认；见 `ASSETS.md`。

## 许可

后端基于 Go 三国 SLG Demo，Apache-2.0，保留原 `server/LICENSE`。
