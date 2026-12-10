# Three Kingdoms SLG Model

三国题材竖屏 SLG 的 Cocos Creator 客户端原型 + 配套 Go 后端服务。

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

用 Cocos Creator 打开仓库根目录（含 `assets/`、`settings/`、`profiles/`），在编辑器中预览或构建 Web/Android。

## 后端

Go 1.14+，依赖见 `server/go.mod`。

```bash
cd server
cp data/conf/env.ini.example data/conf/env.ini
# 编辑 env.ini 填入数据库账号密码
go mod download
go run ./server/loginserver   # 或其他服务入口
```

数据库表结构见 `server/data/conf/db.sql`，配置表在 `server/data/conf/json/`。

## 许可

后端基于 Go 三国 SLG Demo，Apache-2.0，保留原 `server/LICENSE`。
