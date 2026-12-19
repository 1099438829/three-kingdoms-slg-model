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
- **CLI 传参坑（2026-12-19 实测）**：`--build` 无值报 `n.args.build.split is not a function`；带值 `--build "platform=android;debug=true"` 则卡在 `构建参数 options.packages.android.packageName("") 校验失败`——命令行 / profiles/v2/packages/builder.json / settings/v2/packages/builder.json 三种方式都读不到 `packages.android.packageName`。**结论：此环境 Cocos CLI 无法完成构建，不要反复尝试，直接用兜底方案。**

### 兜底方案（CLI 构建不可用时，推荐）

改动较大（新增方法/顶层函数/字段）时，手工逐行改产物易错，用脚本化同步：

1. 用 Cocos 内置 tsc 编译目标 TS：
   ```bash
   TSC=/Applications/CocosCreator.app/Contents/Resources/app.asar.unpacked/node_modules/typescript/bin/tsc
   node $TSC assets/scripts/ext/RokMain.ts --target ES2019 --module ESNext \
     --experimentalDecorators --skipLibCheck --moduleResolution node \
     --outDir /tmp/rokjs --noEmitOnError false   # 有类型错误也会产出 JS
   # 产物：/tmp/rokjs/ext/RokMain.js（ESM，方法体可读）
   ```
2. 写 Python 脚本按「方法名 + 大括号配对（注意跳过字符串内括号）」从编译产物提取方法体，替换 `build/android/data/assets/main/index.js` 中同名方法；不存在则插入锚点方法前。产物里 `exports('default', ...)` 包装内的方法与 tsc 产物方法体一致，可直接替换。
3. **补符号**：新增的 cc 组件（如 `Mask`）和工具函数（如 `safeBounds`、`lerpHex`）需在产物对应 `System.register` 模块内补齐：
   - 模块顶部 `var cclegacy, ...;` 追加符号名；
   - cc setter 加 `Mask = module.Mask;`（注意定位到正确模块的 setter，不要替换全局第一个匹配）；
   - 依赖模块 setter 加 `safeBounds = module.safeBounds;`（UiKit.ts 模块 exports 含 safeBounds）；
   - 顶层函数（如 lerpHex）插到该模块 `resAmount` 函数之后。
4. `node --check build/android/data/assets/main/index.js` 校验语法；`grep -c "新代码标记"` 确认真同步进去。
5. 打包 APK（见下）。**Gradle 缓存坑**：改完 `build/android/data/...` 后必须先删 `build/android/proj/build/dim-awaken-ext-verify/intermediates/assets`，否则 `assembleDebug` 判定 UP-TO-DATE 用旧资源，APK 内不含新代码。打包后用 `unzip -p <apk> assets/assets/main/index.js | grep 新代码` 验证。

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
adb shell am start -n com.sanguozhi.dimawaken/com.cocos.game.AppActivity
adb exec-out screencap -p > /tmp/shot.png
```

- **启动 Activity 是 `com.cocos.game.AppActivity`**（不是 `org.cocos2dx.javascript.AppActivity`，后者报 Activity does not exist）。可用 `adb shell cmd package resolve-activity --brief com.sanguozhi.dimawaken` 确认。
- 启动流程有开场短剧与引导，自动化点击需先跳过引导；大幅 swipe 容易误触「剧情/出征」入口，验证地图用屏幕中央小幅滑动。
- **vivo 系统弹窗干扰**：真机上另一 app `com.muziys.sanguozhi`（"三国志：群雄逐鹿"）会反复弹应用商店「超级守护提示」拦截页（`PackageInterceptActivity`），抢占前台阻断自动化点击。这不是本项目问题；多次 `input keyevent 4` 可临时退回游戏，但会再弹，自动化测试不稳定时以「APK 内代码 grep + logcat 无错误 + 游戏能启动」为准。
- 真机连本机服务：在游戏内注入 `window.__SERVER_URL__ = 'ws://<本机局域网IP>:8004'`（或改 `GameConfig.serverUrl` 后重新打包）。
- 若 `adb devices` 为空：`adb kill-server && adb start-server`，仍为空则等待设备重连。

### vivo 安装被拒 `INSTALL_FAILED_ABORTED: User rejected permissions`（高频坑）
根因通常是**屏幕熄屏/锁屏时 vivo 拒绝 USB 静默安装**，并非纯净模式拦截页。处理（装前确认屏幕亮着在桌面）：
```bash
adb shell input keyevent 3              # HOME 回桌面
adb shell input keyevent KEYCODE_WAKEUP # 点亮
adb shell settings put system screen_off_timeout 600000  # 延长亮屏，防中途熄灭
adb shell screencap -p /sdcard/s.png && adb pull /sdcard/s.png /tmp/s.png  # 截图确认屏幕亮着
adb install -r -d <apk>                 # 屏幕亮时通常一次 Success
```
若仍拒绝，再查是否有 vivo 拦截页（`PackageInterceptActivity`）。

### 构建产物 index.js 方法缺失导致 HUD 错位（历史遗留坑）
`build/android/data/assets/main/index.js` 是**手工同步的滞后构建产物**，被 `.gitignore` 忽略、不在版本控制。源码 `RokMain.ts` 新增的 private 方法可能没同步进去。
- 典型事故：`setMenuActive()` 源码有、index.js 只有调用无定义 → `buildHUD()` 执行到 `this.setMenuActive(0)` 抛 `TypeError` → 其后 `topBar/botBar/menuBar` 赋值与 `layoutHud()` 全不执行 → 顶栏消失、底栏堆在屏幕中间。
- 排查：`grep -n 'xxx(' index.js` 若只有调用没有 `方法名(...) {` 定义即缺失；把方法体补进 RokMain 类的合适位置（如 `layoutHud` 定义前），`node --check` 校验。
- 诊断 UI 定位：Cocos debug 构建 console.log **不转发到 logcat**。可临时把诊断文字写入某个可见 `Label.string`（如 `this.menuLabels[0].string`），真机截图读取，之后务必移除诊断代码。
- 每次改完 index.js 必须单独清缓存再打包（见上文 intermediates/assets），否则 APK 不更新。
- **layoutHud 类布局方法必须整体对齐**：构建产物旧版 layoutHud 缺 `topBg`（顶部灰背景）和 `menuBg`（底部阴影背景）定位 → 两者停在 (0,0) 叠成屏幕中间一条深色横条，同时顶部灰背景消失。源码新版用 `safeInsets()`，需同时给 RokMain 模块补 `safeInsets = module.safeInsets` 导入。补方法时优先整段替换而非零散补丁。

## 6. 提交前检查清单

1. `cd server && go build ./server/slgserver/... ./server/loginserver/... ./net/...` → exit 0
2. `cd server && go test ./net/` → ok
3. `bash .workbuddy/skills/three-kingdoms-slg-net/scripts/check_protocols.sh` → 无 missing
4. `bash .workbuddy/skills/three-kingdoms-slg-net/scripts/check_client_ts.sh` → 改动文件无错误
5. `git status` 确认没有把 `.wbapp_*.genie` 等临时文件加入提交（`.workbuddy/skills/` 需要提交）
6. `git commit` + `git push origin main`

### 主界面布局/层级三坑（2026-12-19 实测）
- **UiKit.rect 不随 setContentSize 重绘**：`UiKit.rect(n, ...)` 按调用当时的 `UITransform` 尺寸画 Graphics。之后 `layoutHud()` 里 `setContentSize` 放大 `topBg/menuBg` 不会重画 → 顶部/底部仍按旧高度绘制，节点贴边后留下缝隙。修法：每次改尺寸后重新调 `UiKit.rect(...)`，并让背景条向上/下多铺 8px 越过物理边。
- **3D 相机渲染在 HUD 之上**：Rok3D 新建的 3D 相机与场景 2D 相机 `priority` 同为 0 且后创建，按顺序排在 2D 相机之后 → 3D 树/草坪盖住顶栏和面板。修法：3D 相机 `priority=-1` + `clearFlags=SOLID_COLOR` + `clearColor=草地绿`；2D 相机 `clearFlags=DEPTH_ONLY`；地图底块 Bg 改透明。这样渲染顺序=3D 清屏→3D 模型→2D 地图/角色→HUD/面板。
- **真机 visibleSize 不是 1280 高**：`exactFitScreen` 下 1080x2400 设备可见设计尺寸约 720x1600（缩放 1.5），布局一律用 `this.viewSize()` / `UiKit.top/bottom`，不要写死 1280。
- **协议自检脚本**：`check_protocols.sh` 现在同时扫 slgserver/loginserver/chatserver 三个 controller 目录，并识别 `broadcastUnion(unionId, rid, "name", data)` 这种联盟广播推送。

### 禁止改动相机清屏/优先级（绿屏事故，2026-12-19）
- 曾把 3D 相机设为 `priority=-1` + `clearFlags=SOLID_COLOR` + `clearColor=草地绿`，2D 相机设 `DEPTH_ONLY`、地图 Bg 透明，试图让 3D 在 HUD 之下 → 真机**整屏变绿**（用户录屏反馈）。
- 结论：此项目 Cocos 3.8.5 的多相机 clearFlags/priority 组合在真机上不可靠，**保持默认配置**（3D 相机 priority=0 + DEPTH_ONLY；2D 相机 visibility=UI_2D、默认 SOLID_COLOR 清屏；地图 Bg 不透明）。
- 3D 模型盖住 HUD 的问题，用"不生成会漂浮的 3D 装饰"（删掉 build3D 里随机散布的 tree/bamboo/grass/npc）解决，而不是改相机层级。
- 回滚已同步的方法时用只替换目标方法的脚本，不要重复跑会插入新方法的全量同步脚本（会重复插入）。

### 绿屏真正根因：构建产物方法缺失（必查，2026-12-19）
- 现象：真机整屏纯草地绿 (125,184,90)，无 UI。
- 排查：**抓 logcat 看 `Uncaught Exception`**（Cocos JS 异常会进 logcat，带 assets/main/index.js 行号和函数名），本次是 `TypeError: this.cityCoordText is not a function at RokMain.buildWorld`——buildWorld 早期崩溃导致整个场景没构建。
- 根因：构建产物 index.js 方法远少于源码（源码 160 / 产物 134），缺 28 个。手工同步单个方法会不断漏。
- 必做校验（每次改完 index.js）：用括号匹配脚本对比源码与产物的方法名集合差集，把缺失方法一次性补齐。脚本要点：正确跳过字符串/模板串/`//`/`/* */` 注释后再数花括号；正则 `^\s{4}METHOD(...)\{` 取方法定义。排除 `switch` 等误匹配。
- 补齐方法后检查新引用的模块符号（如 safeInsets）是否在产物模块内已 import，否则运行时 ReferenceError。
- 别再误判为相机 clearFlags/priority 问题——那次回滚浪费了一轮。
