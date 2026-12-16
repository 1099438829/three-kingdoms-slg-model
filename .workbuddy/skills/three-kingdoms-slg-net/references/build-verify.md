# 构建与验证流程

## 1. 服务端

```bash
cd server
go build ./server/slgserver/... ./server/loginserver/... ./net/...   # 必须 exit 0
go test ./net/                                                      # 路由多段分发单测
```

- **不要** `go build ./...`：`server/main/` 下 5 个文件同属 `package main`，会报 `main redeclared`。
- 本地起服需要 `server/data/conf/env.ini`（从 `env.ini.example` 复制并改 `mysql.password`），端口占用：`loginserver 8003`、`slgserver 8001`、`chatserver 8002`、`gateserver 8004`、`httpserver 8088`。注意本机 8003/8004 可能被其他进程占用，起服前先 `lsof -iTCP:8004 -sTCP:LISTEN -P`。
- 建表：`ExtMgr.Load()` 用 `Sync2` 自动建 `tb_ext_*_<ServerId>`；手工建库用 `data/conf/db.sql` 末尾的扩展表 SQL（替换 `${SID}` 为 `logic.server_id`）。

## 2. 客户端类型检查（无 node_modules 也能跑）

Cocos Creator 自带 tsc：

```bash
TSC=/Applications/CocosCreator.app/Contents/Resources/app.asar.unpacked/node_modules/typescript/bin/tsc
cat > /tmp/tsconfig.check.json <<'EOF'
{
  "compilerOptions": {
    "target": "ES2015", "module": "ES2015", "strict": false,
    "experimentalDecorators": true, "skipLibCheck": true,
    "moduleResolution": "node", "noEmit": true, "lib": ["ES2015", "DOM"]
  },
  "include": [
    "<repo>/assets/scripts/**/*.ts",
    "<repo>/temp/declarations/**/*.d.ts"
  ]
}
EOF
node $TSC -p /tmp/tsconfig.check.json 2>&1 | grep -E "ServerSession|ExtPush|ExtModule|ExtItem|ExtUnionCommand|ExtMapCommand|NetNode|GameConfig"
```

- 仓库存在若干**历史类型错误**（`Color.a` 只读、`Label` 当命名空间用、`padStart` 需 es2017 lib 等），属预存问题，只关注本次改动文件即可。
- 也可直接跑封装脚本：`bash .workbuddy/skills/three-kingdoms-slg-net/scripts/check_client_ts.sh`。

## 3. Cocos 构建

```bash
env -u ELECTRON_RUN_AS_NODE CocosCreator --no-sandbox --disable-gpu \
  --disable-gpu-sandbox --disable-software-rasterizer --build
```

- 退出码 36 属正常；该环境 CLI 构建常卡在 `Failed to open URL`，不要反复重试。
- 加 `--debug` 会触发 Node 废弃选项报错；纯 `--build` 有时 exit 0 但不产出。

### 兜底方案（CLI 构建不可用时）

1. 直接改 `build/android/data/assets/main/index.js`（构建产物是源码级可读 JS，与 TS 结构一一对应），同步本次 TS 逻辑。
2. `node --check build/android/data/assets/main/index.js` 校验语法。
3. 打包 APK（见下）。

## 4. 打包 APK

```bash
cd build/android/proj
grep -E "PROP_(COMPILE|MIN|TARGET)_SDK_VERSION" gradle.properties   # 需 34 / 21 / 34
JAVA_HOME=$(/usr/libexec/java_home -v 17) ./gradlew assembleDebug --no-daemon
# 产物：build/android/proj/build/outputs/apk/debug/*.apk
```

若 SDK 版本不对，先改 `gradle.properties`：
`PROP_COMPILE_SDK_VERSION=34` / `PROP_MIN_SDK_VERSION=21` / `PROP_TARGET_SDK_VERSION=34`。

## 5. 真机安装与验证

```bash
adb devices                          # vivo 设备序列号形如 10AD710LC2001AS（分辨率 1080x2400）
adb install -r -d <apk>              # 包名 com.sanguozhi.dimawaken
adb shell am start -n com.sanguozhi.dimawaken/org.cocos2dx.javascript.AppActivity
adb exec-out screencap -p > /tmp/shot.png
```

- 启动流程有开场短剧与引导，自动化点击需先跳过引导；大幅 swipe 容易误触「剧情/出征」入口，验证地图用屏幕中央小幅滑动。
- 真机连本机服务：在游戏内注入 `window.__SERVER_URL__ = 'ws://<本机局域网IP>:8004'`（或改 `GameConfig.serverUrl` 后重新打包）。
- 若 `adb devices` 为空：`adb kill-server && adb start-server`，仍为空则等待设备重连。

## 6. 提交前检查清单

1. `cd server && go build ./server/slgserver/... ./server/loginserver/... ./net/...` → exit 0
2. `cd server && go test ./net/` → ok
3. `bash .workbuddy/skills/three-kingdoms-slg-net/scripts/check_protocols.sh` → 无 missing
4. `bash .workbuddy/skills/three-kingdoms-slg-net/scripts/check_client_ts.sh` → 改动文件无错误
5. `git status` 确认没有把 `.wbapp_*.genie` 等临时文件加入提交（`.workbuddy/skills/` 需要提交）
6. `git commit` + `git push origin main`
