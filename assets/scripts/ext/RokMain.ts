/**
 * RokMain.ts —— 万国觉醒 1:1 对应可玩场景（2D Sprite 管线，无3D）
 * 世界地图：无缝草地+装饰、资源点(采)/野蛮人(打)/关卡/圣坛/联盟旗帜(建)/敌方领主城(攻城夺资源)
 * 主城：等距建筑九宫格、升级/征兵/治疗
 * HUD：左上头像+5资源+战力、右中功能钮、左下锤子+行军队列、底中聊天、右下小地图+城/世界切换
 * 自由行军：点击目标→部队沿直线连续移动→采集/战斗/返回；行军线流动箭头
 * 战斗：兵种克制（骑兵>步兵>弓兵>骑兵；攻城车克城+30%）、真实战损入医院（兵营治疗/自动恢复）
 */
import { _decorator, Component, Node, Label, Sprite, SpriteFrame, UITransform, Size, Vec3, Vec2, v2, v3, Color, Graphics, UIOpacity, Button, Mask, resources, tween, EventTouch, director, profiler, view, Camera, Layers, sys } from 'cc';
import Rok3D from './Rok3D';
import DramaPlayer from './DramaPlayer';
import LoadingView from './LoadingView';
import { UiKit, UITheme, viewSize, safeBounds, safeInsets, installAdaptiveResolution } from './UiKit';
import { ExtArmyProxy, ArmyCommand, ServerArmy, armyErrorMessage } from './ExtArmyProxy';
import ExtGeneralProxy, { HeroRankEntry } from './ExtGeneralProxy';
import ExtModule from './ExtModule';
import ExtUIRouter from './ExtUIRouter';
import ExtUnionCommand from './ExtUnionCommand';
import ExtMapCommand from './ExtMapCommand';
import { ServerSession } from '../network/ServerSession';
import { extPayload } from './ExtPush';
import { GameSettings } from './GameSettings';
import Lifecycle from './Lifecycle';
import { EventMgr } from '../utils/EventMgr';
const { ccclass } = _decorator;

const L = 33554432; // UI_2D
const WORLD_W = 24000, WORLD_H = 24000;
// 顶部吸顶资源栏占位高度（屏幕像素）：地图 view 整体下移这么多，给头像/木材等让位
const MAP_TOP = 0;      // 地图上移到最顶，铺满全屏（顶栏透明浮在地图上）
const TOP_STRIP_H = 70; // 最顶部灰条高度（放英雄榜/设置图标），原 88 降低 1/5

interface MapObj { id: string; kind: string; node: Node; x: number; y: number; level: number; amount: number; data?: any; }
interface March { id: number; unit: Node; line: Graphics; from: Vec2; to: Vec2; t: number; dur: number; target: MapObj | null; action: string; returning: boolean; troops: number; gathered: number; loadCap: number; gatherRate: number; gathering: boolean; prog: Node | null; cart: Node | null; server?: boolean; serverArmyId?: number; }
interface BuildJob { kind: string; name: string; targetLevel: number; endAt: number; startAt?: number; server?: boolean; }
interface TrainJob { count: number; endAt: number; }
/** 战报结构化数据：VS 对比界面直接取字段，缺失时由 showBattleReport 从 lines/当前状态推导 */
interface BattleReport {
    title: string;
    lines: string[];
    win: boolean;
    subtitle?: string;
    selfName?: string; selfTroops?: number; selfAttack?: number; selfDefense?: number;
    enemyName?: string; enemyTroops?: number; enemyAttack?: number; enemyDefense?: number; enemyLevel?: number;
    tag?: string;
}
// 客户端建筑 → 服务端城内设施类型（server/data/conf/json/facility/facility.json）
const FACILITY_BY_KIND: Record<string, number> = {
    iso_hall: 0, iso_lumber: 17, iso_farm: 19, iso_quarry: 20,
    iso_gold: 21, iso_barracks: 5, iso_forge: 18, iso_academy: 13, iso_alliance: 22,
};
const KIND_BY_FACILITY: Record<number, string> = {};
for (const k of Object.keys(FACILITY_BY_KIND)) KIND_BY_FACILITY[FACILITY_BY_KIND[k]] = k;
// ROK 1:1 采集：每兵负载（攻城车>步兵>弓兵>骑兵），与兵种等级无关的基础排序
const LOAD_PER_TROOP: Record<string, number> = { '步兵': 12, '弓兵': 10, '骑兵': 8, '攻城车': 15 };
// ROK 基础采集速率：每小时采集量只与采集速度%有关（与部队规模/资源点等级无关）
const BASE_GATHER_PER_SEC = 400 / 60; // ≈6.67 资源/秒/部队（无加成）
// ROK 资源点储量梯度：金矿 Lv6=336000（权威锚点），每级约×2；农田/木材/石料略高于金矿
function resAmount(resType: string, level: number): number {
    const base = resType === 'gold' ? 10500 : 12000;
    return Math.round(base * Math.pow(2, level - 1));
}

/** 两个 #RRGGBB 颜色线性插值，t=0 取 a，t=1 取 b（用于战报卡片渐变） */
function lerpHex(a: string, b: string, t: number): string {
    const pa = parseInt(a.replace('#', ''), 16), pb = parseInt(b.replace('#', ''), 16);
    const ar = (pa >> 16) & 255, ag = (pa >> 8) & 255, ab = pa & 255;
    const br = (pb >> 16) & 255, bg = (pb >> 8) & 255, bb = pb & 255;
    const r = Math.round(ar + (br - ar) * t), g = Math.round(ag + (bg - ag) * t), bl = Math.round(ab + (bb - ab) * t);
    return '#' + ((1 << 24) | (r << 16) | (g << 8) | bl).toString(16).slice(1);
}

@ccclass('RokMain')
export default class RokMain extends Component {
    // 资源（对应ROK五条：食物/木材/石料/金币/宝石 + 积分）
    res = { food: 50000, wood: 50000, stone: 30000, gold: 20000, gem: 200, points: 0 };
    power = 12500;
    troops = 3000;
    vip = 6;
    unionName = '维度觉醒';
    // 积分/武将/兵种（万国觉醒风格）
    points = 0;
    pointsLabel: Label = null;
    troopType = '步兵';
    troopTypes = ['步兵', '弓兵', '骑兵', '攻城车'];
    generals = [
        { id: 'iron', name: '铁卫·罗恩', type: '步兵', star: 3, skill: '重甲壁垒：防御+8%', power: 2500, on: true, hex: '#4A6FA5', lv: 1, portrait: 'commander_iron', unlocked: true, attack: 82, defense: 96, troops: 3000 },
        { id: 'archer', name: '神射·艾琳', type: '弓兵', star: 2, skill: '疾风之矢：攻击+6%', power: 1800, on: false, hex: '#5A8A3C', lv: 1, portrait: 'commander_archer', unlocked: false, attack: 94, defense: 62, troops: 2600 },
        { id: 'cav', name: '疾风·凯尔', type: '骑兵', star: 2, skill: '铁蹄冲锋：移速+10%', power: 1900, on: false, hex: '#C47A2A', lv: 1, portrait: 'commander_cav', unlocked: false, attack: 90, defense: 70, troops: 2800 },
        { id: 'sage', name: '谋士·塞拉', type: '谋士', star: 3, skill: '战术预判：采集+8%', power: 2200, on: false, hex: '#7B5AA6', lv: 1, portrait: 'commander_sage', unlocked: false, attack: 76, defense: 84, troops: 2400 },
    ];
    activeGeneralId = 'iron';
    materials = { iron: 0, leather: 0, oak: 0, crystal: 0 };
    speedups = 0;
    forgeLevel = 0;
    /** 学院科技：经济 / 军事 / 后勤，每级提供固定加成（本地养成循环）。 */
    research = { economy: 0, military: 0, logistics: 0 };
    /** 每日签到：已签天数（0~7）与最后签到日期。 */
    signDay = 0;
    signDate = '';
    // 医院/伤兵（万国觉醒：战损入医院，随时间恢复）
    hospital = 0; hospitalCap = 2000;
    // 采集进度 UI 节流
    _lastGatherUi = 0;
    // ===== 抽奖/英雄养成/战斗报告/主线任务 =====
    gachaCount = 0;          // 累计招募次数
    gachaPity = 0;           // 保底计数（10抽必出英雄）
    heroShards: Record<string, number> = {};   // 英雄碎片（升级/升星）
    lastBattle: BattleReport | null = null;
    _pendingBattle: BattleReport | null = null;
    _reportQueued = false;
    /** 战前对峙「点击任意处跳过」后放行真实出征，避免重复弹窗 */
    _standoffConfirmed = false;
    mainChapter = 1;         // 主线章节
    mainStep = 0;            // 主线步骤
    mainTaskClaimed: Record<string, boolean> = {};
    mainCounts: Record<string, number> = {};  // 当前章节各类型进度
    mainChapters = [
        { name: '第一章·觉醒', steps: [
            { type: 'gather', label: '采集资源 ×1', need: 1 },
            { type: 'fight', label: '击败野蛮人 ×1', need: 1 },
            { type: 'flag', label: '建造联盟旗帜 ×1', need: 1 },
        ], reward: { gem: 200, points: 300, power: 500 } },
        { name: '第二章·征途', steps: [
            { type: 'gather', label: '采集资源 ×3', need: 3 },
            { type: 'capture', label: '攻破敌方领主城 ×1', need: 1 },
            { type: 'sanct', label: '占领圣坛 ×1', need: 1 },
        ], reward: { gem: 300, points: 500, power: 800 } },
        { name: '第三章·争锋', steps: [
            { type: 'fight', label: '击败野蛮人 ×3', need: 3 },
            { type: 'gather', label: '采集资源 ×5', need: 5 },
            { type: 'capture', label: '攻破敌方领主城 ×2', need: 2 },
        ], reward: { gem: 500, points: 800, power: 1200 } },
    ];
    dailyCounts: Record<string, number> = {};  // 每日任务计数
    dailyClaimed: Record<string, boolean> = {};
    dailyTasks = [
        { id: 'd_gather', label: '采集资源 ×3', need: 3, reward: 50 },
        { id: 'd_fight', label: '击败野蛮人 ×2', need: 2, reward: 60 },
        { id: 'd_gacha', label: '招募武将 ×1', need: 1, reward: 40 },
        { id: 'd_build', label: '升级建筑 ×1', need: 1, reward: 70 },
    ];
    taskTab = 'grow';
    enemyCities: MapObj[] = [];
    pointsShop = [
        { id: 'food', name: '食物 ×20000', cost: 200, kind: 'food', val: 20000 },
        { id: 'wood', name: '木材 ×20000', cost: 200, kind: 'wood', val: 20000 },
        { id: 'gold', name: '金币 ×15000', cost: 300, kind: 'gold', val: 15000 },
        { id: 'gem', name: '宝石 ×50', cost: 400, kind: 'gem', val: 50 },
        { id: 'iron_mat', name: '铁锭 ×10', cost: 150, kind: 'mat_iron', val: 10 },
        { id: 'speed', name: '通用加速 ×3', cost: 250, kind: 'speed', val: 3 },
    ];
    resLabels: Record<string, Label> = {};
    powerLabel: Label = null;
    // 交易行：各资源单价（粮/木/石/金）与价格排行榜展示
    marketPrices: Record<string, number> = { food: 8, wood: 10, stone: 14, gold: 25, gem: 120, points: 2 };
    marketTrend: Record<string, number> = { food: 3.2, wood: -1.5, stone: 0.8, gold: 5.6, gem: -2.4, points: 0 };
    // 视图
    worldRoot: Node = null; cityRoot: Node = null; hudRoot: Node = null;
    mapView: Node = null;  // 可拖动世界容器
    inCity = false;
    camPos = v2(12000, 12000);
    zoom = 0.1;
    // 对象
    objs: MapObj[] = [];
    marches: March[] = [];
    marchSeq = 0;
    cityPos = v2(12000, 12000);
    /** 主城名称下方的坐标标签（世界地图，水平居中于城池） */
    private cityCoordLabel: Label = null;
    flags: MapObj[] = [];
    // HUD refs
    queueNode: Node = null; chatNode: Node = null; minimapG: Graphics = null;
    selPanel: Node = null; selTarget: MapObj | null = null;
    buildPanel: Node = null;
    buildPanelKind = '';
    bp: any = null; // 建筑面板节点引用（局部刷新，不重建节点）
    queueBg: Graphics = null; queueBarG: Graphics = null; queueLabel: Label = null;
    // 服务端城池权威数据（设施等级 / 升级队列 / 服务器时间校准）
    private serverFacilities: any[] = [];
    private serverQueue: any[] = [];
    private serverTimeOffset = 0;
    private citySyncPending = false;
    cityBuildings: { kind: string; node: Node; level: number; x: number; y: number; lvLabel?: Label; prog?: Node; progG?: Graphics; name?: string }[] = [];
    buildJob: BuildJob | null = null;
    trainJob: TrainJob | null = null;
    dailyDate = '';
    lastSavedAt = 0;
    saveKey = 'sanguozhi_rok_save_v1';
    spriteCache: Record<string, SpriteFrame> = {};
    rok3d: Rok3D = null;
    /** 设置为服务端队伍 id 后，出征和攻城由 Go 服务端权威处理。0 保留离线演示。 */
    private serverArmyId = 0;
    private serverCityId = 0;
    serverArmy: ServerArmy | null = null;
    private armyProxy = ExtArmyProxy.getInstance();
    private generalProxy = ExtGeneralProxy.getInstance();
    private rankLoading = false;
    private seenServerReports = new Set<number>();
    private serverSyncPending = false;
    private serverBootstrapping = false;
    public enableServerArmy(armyId: number, cityId?: number): void {
        this.serverArmyId = Math.max(0, Math.floor(armyId || 0));
        this.serverCityId = Math.max(0, Math.floor(cityId || 0));
        if (cityId) this.syncServerArmy(cityId);
    }
    chatLines: string[] = [];
    troopLabel: Label = null;
    // 聊天（城堡4级解锁；默认关闭；服务端 chat.* 权威）
    chatUnlocked = false;          // 是否已解锁（城堡达到4级）
    chatOpen = false;              // 聊天面板是否展开（默认关闭）
    chatChannel: 'world' | 'union' = 'world';
    chatInput = '';                // 输入框文本（离线用系统键盘替代时保存）
    CHAT_UNLOCK_HALL_LV = 4;

    onLoad() {
        // Apply the responsive design policy before any HUD or video layout is
        // built. Native builds do not necessarily expose window, so keep all
        // runtime globals behind a guarded local reference.
        installAdaptiveResolution();
        const runtimeWindow: any = typeof window !== 'undefined' ? window : {};
        try { if (profiler && (profiler as any).hideStats) (profiler as any).hideStats(); } catch (e) {}
        EventMgr.on('ext.army.updated', this.onServerArmyPush, this);
        EventMgr.on('ext.warReport.updated', this.onServerWarPush, this);
        EventMgr.on('server.session.ready', this.onServerSessionReady, this);
        EventMgr.on('server.city.updated', this.onServerCityUpdated, this);
        EventMgr.on('ext.gold.sync', this.onServerGoldSync, this);
        // 城池升级队列 / 设施等级：服务端通过 WebSocket 实时推送，客户端局部刷新
        EventMgr.on('city.queue.push', this.onServerQueuePush, this);
        EventMgr.on('city.facility.update', this.onServerFacilityUpdate, this);
        // 服务端聊天广播
        EventMgr.on('chat.push', this.onServerChatPush, this);
        // 扩展模块（道具/锻造/装备/联盟领土/地图扩展）：加载三张配置并注册 ext.* 协议监听
        ExtModule.init();
        // 配置就绪后再联机，保证服务端推送能被扩展 Command 正确接收
        EventMgr.on('ext.ready', this.bootstrapServer, this);
        // 1) 启动即显示全屏加载页，盖住主界面与视频层
        LoadingView.show();
        LoadingView.setProgress(0.05);
        // 2) 视频层在下方准备；首帧 PLAYING（onReady）后关闭加载页，弹出全屏短视频
        if (GameSettings.data.autoDrama) {
            DramaPlayer.showGuide((done) => {
                if (!done) this.log('引导完成，祝你在维度裂隙中活下去。');
            }, true, () => {
                LoadingView.setProgress(1);
                LoadingView.hide();   // 视频已就绪，淡出加载页露出全屏短剧
            }, this.node);            // 视频期间临时隐藏游戏层，视频结束后自动恢复
        } else {
            LoadingView.setProgress(1);
            LoadingView.hide();
            this.log('已跳过开场短剧，可在「设置」中重新开启自动播放。');
        }
        // 3) 主界面在视频层下方异步构建，分阶段推进进度
        this.loadSprites().then(() => {
            LoadingView.setProgress(0.32);
            this.buildWorld();
            this.build3D();
            this.buildCity();
            LoadingView.setProgress(0.6);
            this.buildHUD();
            GameSettings.apply();
            this.loadGame();
            this.ensureDailyReset();
            // 登录/建角流程可在创建后写入 window.__SERVER_ARMY_ID__ 与 __SERVER_CITY_ID__。
            // 未提供时维持离线演示，避免预览环境因未登录而弹出网络错误。
            const serverArmyId = Number(runtimeWindow.__SERVER_ARMY_ID__ || 0);
            const serverCityId = Number(runtimeWindow.__SERVER_CITY_ID__ || 0);
            if (serverArmyId > 0) this.enableServerArmy(serverArmyId, serverCityId);
            // 聊天默认关闭：城堡达到4级才解锁；先按本地城级判断，联机后再由服务端校正
            this.refreshChatUnlock();
            this.startChat();
            LoadingView.setProgress(0.82);
            this.schedule(this.production, 5);
            this.schedule(this.refreshQueue, 1);
            this.log('欢迎来到维度觉醒。点击资源点采集，点击野蛮人攻击。');
            this.node.on(Node.EventType.MOUSE_WHEEL, this.onMouseWheel, this);
            runtimeWindow.__ROK__ = this;
            // 若扩展配置已就绪（ext.ready 早于本阶段触发），补一次联机引导
            if (ExtModule.ready) this.bootstrapServer();
            // 首次进入首页的引导页（仅首次，记住标记）
            this.scheduleOnce(() => this.maybeShowEntryGuide(), 0.6);
        });
    }

    /** 联机引导：连接 → 登录/注册 → 进入服务器 → ext 全量同步；失败自动退回离线演示 */
    private bootstrapServer(): void {
        if (this.serverBootstrapping) return;
        this.serverBootstrapping = true;
        ServerSession.bootstrap().then((ok) => {
            if (ok) this.log('已连接服务器：' + (ServerSession.role ? ServerSession.role.nickName : '') + '（服务端权威模式）');
            else this.log('未连接服务器，当前为离线演示模式。');
        });
    }

    /** 进服完成（含扩展数据同步）：自动切入服务端权威出征模式 */
    private onServerSessionReady(snap: any): void {
        const city = ServerSession.city;
        if (this.serverArmyId <= 0 && city && city.cityId) {
            this.enableServerArmy(0, Number(city.cityId));
        }
        this.refreshCityCoord();
        if (ServerSession.roleRes) {
            this.res.gold = Number(ServerSession.roleRes.gold || 0);
            this.updateRes();
        }
        this.log('服务器会话就绪：' + (snap && snap.nickName ? snap.nickName : ''));
        // 拉取主城设施等级与升级队列（服务端权威）
        this.syncCityFromServer();
        // 聊天解锁由服务端权威判定
        this.queryServerChatUnlock();
    }

    /** 服务端城市数据更新（role.myCity 回包） */
    private onServerCityUpdated(): void {
        this.refreshCityCoord();
        this.syncCityFromServer();
    }

    /** 服务端金币权威同步（ext.gold.sync 推送） */
    private onServerGoldSync(packet: any): void {
        if (!ServerSession.inRole) return;
        const gold = Number(extPayload(packet) || 0);
        if (Number.isFinite(gold)) {
            this.res.gold = gold;
            this.updateRes();
        }
    }

    loadSprites(): Promise<void> {
        const names = ['iso_hall','iso_farm','iso_lumber','iso_quarry','iso_barracks','iso_gold','iso_forge','iso_academy','iso_alliance',
            'map_barbarian','map_pass','map_sanctuary','map_flag','map_res_food','map_res_wood','map_res_stone','map_res_gold','lord_avatar',
            'btn_build','btn_switch','btn_bag','btn_activity','btn_alliance','btn_task','iso_castle_v2_alpha',
            'icon_trophy','icon_gear'];
        const extras: [string, string][] = [
            ['tile_grass', 'map/tile_grass'],
            ['commander_iron', 'portraits/commander_iron'],
            ['commander_archer', 'portraits/commander_archer'],
            ['commander_cav', 'portraits/commander_cav'],
            ['commander_sage', 'portraits/commander_sage'],
            // 背包/商店页道具图标（构建产物已含这些资源）
            ['mat_iron', 'item/mat_iron'], ['mat_crystal', 'item/mat_crystal'],
            ['mat_leather', 'item/mat_leather'], ['mat_oak', 'item/mat_oak'],
            ['book', 'item/item_book_knowledge'], ['spd_build', 'item/item_speedup_build'],
            ['spd_train', 'item/item_speedup_train'], ['spd_heal', 'item/item_speedup_heal'],
            ['spd_research', 'item/item_speedup_research'], ['attack_boost', 'item/item_attack_boost'],
            ['gather_boost', 'item/item_gather_boost'], ['shield', 'item/item_shield'],
            ['teleport', 'item/item_teleport_random'], ['equip_helmet', 'item/equip_helmet_t2'],
            ['equip_weapon', 'item/equip_weapon_t3'], ['equip_chest', 'item/equip_chest_t2'],
            ['res_food', 'map/res_food'], ['res_wood', 'map/res_wood'],
            ['res_stone', 'map/res_stone'], ['res_gold', 'map/res_gold'], ['res_crystal', 'map/res_crystal'],
        ];
        return Promise.all([
            ...names.map(n => new Promise<void>(res => {
                resources.load('rok/' + n + '/spriteFrame', SpriteFrame, (e, sf) => {
                    if (!e) this.spriteCache[n] = sf;
                    res();
                });
            })),
            ...extras.map(([key, path]) => new Promise<void>(res => {
                resources.load(path + '/spriteFrame', SpriteFrame, (e, sf) => {
                    if (!e) this.spriteCache[key] = sf;
                    res();
                });
            })),
        ]).then(() => {});
    }

    mk(name: string, parent: Node, x: number, y: number, w: number, h: number): Node {
        return UiKit.node(name, parent, x, y, w, h);
    }
    spr(n: Node, key: string, w?: number, h?: number) {
        const s = n.addComponent(Sprite); s.sizeMode = Sprite.SizeMode.CUSTOM;
        if (this.spriteCache[key]) s.spriteFrame = this.spriteCache[key];
        if (w) n.getComponent(UITransform).setContentSize(new Size(w, h || w));
        return s;
    }
    lab(n: Node, text: string, fs: number, color = UITheme.color.text): Label {
        return UiKit.label(n, text, fs, color);
    }
    /** 用 Graphics 绘制小图标（奖杯/齿轮），避免新增位图素材。 */
    private drawGlyph(n: Node, kind: 'trophy' | 'gear', color = UITheme.color.gold, bg = UITheme.color.slot): void {
        const g = n.addComponent(Graphics);
        g.fillColor = new Color().fromHEX(color);
        g.strokeColor = new Color().fromHEX(color);
        if (kind === 'gear') {
            const teeth = 8;
            for (let i = 0; i < teeth * 2; i++) {
                const ang = (i * Math.PI) / teeth - Math.PI / 2;
                const r = i % 2 === 0 ? 17 : 12;
                const x = Math.cos(ang) * r, y = Math.sin(ang) * r;
                if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
            }
            g.close(); g.fill();
            g.fillColor = new Color().fromHEX(bg); g.circle(0, 0, 6); g.fill();
        } else {
            g.lineWidth = 3;
            g.roundRect(-13, -2, 26, 16, 5); g.fill();
            g.arc(-13, 6, 7, Math.PI / 2, -Math.PI / 2, true); g.stroke();
            g.arc(13, 6, 7, -Math.PI / 2, Math.PI / 2, true); g.stroke();
            g.rect(-3, -12, 6, 11); g.fill();
            g.roundRect(-11, -17, 22, 5, 2); g.fill();
        }
    }
    btn(n: Node, cb: Function) {
        return UiKit.button(n, cb);
    }
    rect(n: Node, hex: string, alpha = 255, radius = 0) {
        return UiKit.rect(n, hex, alpha, radius);
    }
    animatePanel(n: Node) {
        UiKit.animateIn(n);
    }

    viewSize(): { width: number; height: number } {
        return viewSize();
    }

    // ================= 世界地图 =================
    buildWorld() {
        const size = this.viewSize();
        this.worldRoot = this.mk('World', this.node, 0, 0, size.width, size.height);
        this.mapView = this.mk('MapView', this.worldRoot, 0, 0, WORLD_W, WORLD_H);
        // 草地底色 + 地形装饰：保留河流/沙地，去掉云朵圆斑与灰色三角漂浮物
        const bg = this.mk('Bg', this.mapView, WORLD_W/2, WORLD_H/2, WORLD_W, WORLD_H);
        this.rect(bg, '#7DB85A');
        const deco = this.mk('Deco', this.mapView, 0, 0, WORLD_W, WORLD_H);
        deco.setSiblingIndex(1); // 压在 Bg 之上、所有城堡/资源/旗帜之下，避免盖住建筑
        const g = deco.addComponent(Graphics);
        // 河流（蓝带）
        g.strokeColor = new Color(74, 142, 196, 200); g.lineWidth = 600;
        g.moveTo(0, 17000); g.bezierCurveTo(6000, 16000, 9000, 19000, 14000, 18000); g.bezierCurveTo(19000, 17000, 21000, 20000, 24000, 19500); g.stroke();
        // 沙地区
        g.fillColor = new Color(212, 184, 140, 230);
        g.circle(20000, 5000, 3300); g.fill();
        // 玩家主城（世界中的城）
        const myCity = this.mk('MyCity', this.mapView, this.cityPos.x, this.cityPos.y, 2000, 2000);
        this.spr(myCity, 'iso_hall', 2000, 2000);
        // 主城外圈：城墙（石砌墙基 + 顶部城垛），替代原来的椭圆框
        const ring = this.mk('CityRing', this.mapView, this.cityPos.x, this.cityPos.y-200, 2400, 1200);
        const rg = ring.addComponent(Graphics);
        // 墙基：深浅两层椭圆描边，做出石砌厚度
        rg.strokeColor = new Color().fromHEX('#5c5240'); rg.lineWidth = 56;
        rg.ellipse(0, 0, 1200, 500); rg.stroke();
        rg.strokeColor = new Color().fromHEX('#b8a67a'); rg.lineWidth = 26;
        rg.ellipse(0, 0, 1200, 500); rg.stroke();
        // 城垛：沿椭圆均匀分布的小方块（雉堞）
        const crenelN = 40;
        for (let i = 0; i < crenelN; i++) {
            const a = (i / crenelN) * Math.PI * 2;
            const cx = Math.cos(a) * 1200, cy = Math.sin(a) * 500;
            const cw = 62, ch = 46;
            rg.fillColor = new Color().fromHEX('#cbb98c');
            rg.rect(cx - cw / 2, cy - ch / 2, cw, ch); rg.fill();
        }
        // 城池名称 + 坐标：两者共用 cityPos.x 作为水平中心，label 默认居中对齐，避免坐标相对城名错位
        this.lab(this.mk('CityName', this.mapView, this.cityPos.x, this.cityPos.y+1180, 2200, 300), '维度觉醒·主城', 180, '#FFFFFF');
        this.cityCoordLabel = this.lab(this.mk('CityCoord', this.mapView, this.cityPos.x, this.cityPos.y+880, 1600, 260), this.cityCoordText(), 150, '#FFE08A');
        // 资源点
        const resDefs = [
            ['food', 9000, 15000, 2], ['food', 15000, 9000, 3], ['wood', 7000, 10000, 2], ['wood', 17000, 14000, 4],
            ['stone', 10000, 7000, 3], ['stone', 19000, 11000, 2], ['gold', 14000, 17000, 4], ['gold', 6000, 18000, 3],
            ['food', 21000, 9000, 5], ['wood', 4000, 6000, 3], ['stone', 22000, 16000, 4], ['gold', 3000, 13000, 5],
        ];
        resDefs.forEach(([t, x, y, lv], i) => this.addObj('map_res_' + t, 'res', x as number, y as number, lv as number, resAmount(t as string, lv as number), { resType: t }));
        // 野蛮人
        [[8000, 8000, 1], [16000, 6000, 2], [20000, 13000, 3], [5000, 16000, 2], [13000, 21000, 4], [19000, 20000, 5]].forEach(([x, y, lv]) =>
            this.addObj('map_barbarian', 'barb', x, y, lv, 0));
        // 关卡/圣坛
        this.addObj('map_pass', 'pass', 12000, 3000, 1, 0, { name: '关一' });
        this.addObj('map_pass', 'pass', 22000, 12000, 2, 0, { name: '关二' });
        this.addObj('map_sanctuary', 'sanct', 4000, 20000, 1, 0, { name: '丰饶圣所', buff: '采集+10%' });
        this.addObj('map_sanctuary', 'sanct', 20000, 3000, 2, 0, { name: '征伐圣坛', buff: '攻击+5%' });
        // 敌方领主城（可攻打，夺资源；iso_hall 复用为城，红色领土圈区分）
        const enemyDefs: [string, number, number, number, number][] = [
            ['敌方·赤焰堡', 3000, 16000, 5, 8000],
            ['敌方·黑铁城', 20000, 8000, 6, 10000],
            ['敌方·苍狼寨', 7000, 5000, 4, 6000],
        ];
        enemyDefs.forEach(([name, x, y, lv, garrison]) => {
            const o = this.addObj('iso_hall', 'enemy', x as number, y as number, lv as number, garrison as number, { name, resType: 'city' });
            const ring = this.mk('EnemyRing', o.node, 0, -200, 2400, 1200);
            const rg = ring.addComponent(Graphics); rg.strokeColor = new Color().fromHEX('#C43A2A'); rg.lineWidth = 40;
            rg.ellipse(0, 0, 1200, 500); rg.stroke();
            const et = this.mk('ET', o.node, 0, 260, 1200, 120);
            this.rect(et, '#7A1F1F', 220, 10);
            this.lab(et, name, 60, '#FFD0D0');
            this.enemyCities.push(o);
        });
        // 初始联盟旗帜（领土）
        this.addFlag(11000, 11000, true);
        // 拖动/缩放
        this.worldRoot.on(Node.EventType.TOUCH_START, this.onTouchStart, this);
        this.worldRoot.on(Node.EventType.TOUCH_MOVE, this.onTouchMove, this);
        this.worldRoot.on(Node.EventType.TOUCH_END, this.onTouchEnd, this);
        this.applyCam();
    }

    // ================= 3D 模型层（polyfork 低模，primitive 程序化构建） =================
    build3D() {
        // 1. 初始化 3D 渲染层（相机 + 灯光 + 3D 根）
        this.rok3d = this.getComponent(Rok3D) || this.addComponent(Rok3D);
        const size = this.viewSize();
        this.rok3d.init(WORLD_W, WORLD_H, size.width, size.height);
        // 2. 调整现有 2D 相机：去掉 UI_3D 层，避免与 3D 相机重复渲染
        const cam2d = this.node.parent ? this.node.parent.getComponentInChildren(Camera) : null;
        if (cam2d) cam2d.visibility = Layers.Enum.UI_2D;
        // 3. 在世界地图放置 3D 城堡 / NPC / 植物 / 草坪
        const r3 = this.rok3d;
        // 玩家主城（新城堡素材替换扁平3D占位）
        this.spawnCastleSprite(this.cityPos.x, this.cityPos.y, 2000);
        // 敌方领主城（新城堡素材）
        this.enemyCities.forEach((o) => this.spawnCastleSprite(o.x, o.y, 1700));
        // 资源点周边植物/农田（对应各资源点位置）
        this.objs.forEach((o) => {
            if (o.kind === 'res') {
                const t = o.data && o.data.resType;
                if (t === 'food') r3.placeModel('field', o.x, o.y, 1);
                else if (t === 'wood') r3.placeModel('tree', o.x, o.y, 1);
                else if (t === 'stone') r3.placeModel('tower', o.x, o.y, 0.7);
                else if (t === 'gold') this.spawnCastleSprite(o.x, o.y, 1400);
                else r3.placeModel('tree', o.x, o.y, 0.8);
            } else if (o.kind === 'barb') {
                r3.placeModel('npc', o.x, o.y, 1.1, 'red');
            } else if (o.kind === 'sanct') {
                r3.placeModel('tower', o.x, o.y, 0.9, 'blue');
            } else if (o.kind === 'pass') {
                this.spawnCastleSprite(o.x, o.y, 1600);
            }
        });
        // 4. 不再随机散布 3D 植物/草坪/NPC：这些漂浮装饰（绿色圆环/树冠）会盖住地图与顶栏，按要求关闭
        // 5. 同步初始相机
        this.applyCam();
        this.log('已引入 3D 模型层（资源点/据点低模）。');
    }

    /** 新城堡素材（积分生成的等距城堡），替换扁平 3D 城堡占位 */
    spawnCastleSprite(x: number, y: number, size: number) {
        const n = this.mk('CastleV2_' + this.objs.length, this.mapView, x, y, size, size);
        this.spr(n, 'iso_castle_v2_alpha', size, size);
        return n;
    }

    addObj(sprite: string, kind: string, x: number, y: number, level: number, amount: number, data?: any): MapObj {
        const size = kind === 'res' ? 1100 : kind === 'barb' ? 1500 : 1700;
        const n = this.mk(kind + '_' + this.objs.length, this.mapView, x, y, size, size);
        this.spr(n, sprite, size, size);
        // 等级角标
        const badge = this.mk('Lv', n, size/2 - 140, size/2 - 140, 340, 340);
        this.rect(badge, '#1A2230', 220, 80);
        this.lab(badge, '' + level, 180, '#F5C542');
        const o: MapObj = { id: kind + this.objs.length, kind, node: n, x, y, level, amount, data };
        n.on(Node.EventType.TOUCH_END, (e: EventTouch) => { e.propagationStopped = true; this.selectObj(o); }, this);
        this.objs.push(o);
        return o;
    }

    addFlag(x: number, y: number, silent = false) {
        const n = this.mk('Flag' + this.flags.length, this.mapView, x, y, 900, 1300);
        this.spr(n, 'map_flag', 900, 1300);
        // 领土圈
        const ter = this.mk('Ter', this.mapView, x, y - 300, 3000, 1500);
        const tg = ter.addComponent(Graphics); tg.fillColor = new Color().fromHEX('#2E6FD8'); tg.fillColor.a = 30;
        tg.ellipse(0, 0, 1500, 650); tg.fill();
        tg.strokeColor = new Color().fromHEX('#2E6FD8'); tg.lineWidth = 30; tg.strokeColor.a = 120; tg.ellipse(0, 0, 1500, 650); tg.stroke();
        const o: MapObj = { id: 'flag' + this.flags.length, kind: 'flag', node: n, x, y, level: 1, amount: 10000 };
        this.flags.push(o); this.objs.push(o);
        if (!silent) { this.log(`联盟旗帜建成 (${x},${y})，领土扩张。`); this.saveGame(); }
        return o;
    }

    // 相机可视半径（世界单位）——地图必须始终完全盖住屏幕，否则边缘露出相机底色（黑边）。
    // Bg 覆盖 mapView 局部 [0,WORLD]；世界点 wx 落在屏幕节点坐标 (wx - camPos.x) * zoom，
    // 屏幕中心显示 camPos。camPos 距地图任一边的可视半径不得小于半屏，否则该边露出黑边。
    private camHalfView(): { hw: number; hh: number; minX: number; maxX: number; minY: number; maxY: number } {
        const size = this.viewSize();
        const hw = size.width / 2 / this.zoom;
        const hh = size.height / 2 / this.zoom;
        return {
            hw, hh,
            minX: hw, maxX: WORLD_W - hw,
            minY: hh, maxY: WORLD_H - hh,
        };
    }
    /** 统一边界钳制：任何修改 camPos / zoom 的地方都必须调用，保证地图边缘永不进入屏幕。 */
    clampCam() {
        const size = this.viewSize();
        // 缩放下限：地图尺寸至少要铺满屏幕，否则无论怎么钳制都会露边。
        // WORLD * zoom >= screen  ⇒  zoom >= screen / WORLD
        const minZoom = Math.max(size.width / WORLD_W, size.height / WORLD_H);
        if (this.zoom < minZoom) this.zoom = minZoom;
        const b = this.camHalfView();
        // 若屏幕比整张地图还大，则锁死在地图中心（此时无法避免露边，只能居中）
        this.camPos.x = b.minX <= b.maxX ? Math.max(b.minX, Math.min(b.maxX, this.camPos.x)) : WORLD_W / 2;
        this.camPos.y = b.minY <= b.maxY ? Math.max(b.minY, Math.min(b.maxY, this.camPos.y)) : WORLD_H / 2;
    }

    // 相机
    applyCam() {
        const size = this.viewSize();
        this.clampCam();
        // 地图节点定位必须与 screenToWorld / 拖拽 / 小地图使用同一套语义：
        // Bg 覆盖 mapView 局部 [0,WORLD]，故世界点 wx 相对 mapView 锚点的偏移就是 wx。
        // 屏幕节点坐标 = mapView.position + wx*zoom；让世界点 camPos 落在屏幕中心(0,0)
        // ⇒ mapView.position = -camPos*zoom（再下移 MAP_TOP 给顶部吸顶资源栏让位）。
        // 原写法 size.width/2 - camPos*zoom 会让可视世界整体偏移一整屏宽，拖到边界即露黑边。
        this.mapView.setPosition(v3(
            -this.camPos.x * this.zoom,
            -this.camPos.y * this.zoom - MAP_TOP,
            0));
        this.mapView.setScale(v3(this.zoom, this.zoom, 1));
        // 同步 3D 相机（拖动/缩放跟随，含顶部让位偏移）
        if (this.rok3d) this.rok3d.syncCam(this.camPos.x, this.camPos.y, this.zoom, size.width, size.height, MAP_TOP);
    }
    private dragStart: Vec2 = null; private dragCam: Vec2 = null; private moved = false;
    onTouchStart(e: EventTouch) { this.dragStart = v2(e.getUILocation().x, e.getUILocation().y); this.dragCam = this.camPos.clone(); this.moved = false; }
    onTouchMove(e: EventTouch) {
        if (!this.dragStart) return;
        const p = e.getUILocation();
        const dx = p.x - this.dragStart.x, dy = p.y - this.dragStart.y;
        if (Math.abs(dx) + Math.abs(dy) > 8) this.moved = true;
        this.camPos = v2(this.dragCam.x - dx / this.zoom, this.dragCam.y - dy / this.zoom);
        this.applyCam(); // 内部统一 clamp，地图边缘不会进入屏幕
    }
    onTouchEnd(e: EventTouch) {
        if (!this.moved && !this.inCity) {
            // 点击空地 → 取消选择 / 或建旗模式
            const wp = this.screenToWorld(e.getUILocation());
            if (this.buildFlagMode) {
                // 建旗模式只在成功落旗后退出；资源不足/不连通时允许重新选址。
                const placed = this.tryBuildFlag(wp.x, wp.y);
                if (placed) { this.buildFlagMode = false; this.log('建旗模式结束'); }
            } else this.hideSel();
        }
        this.dragStart = null;
    }
    screenToWorld(p: { x: number, y: number }): Vec2 {
        const size = this.viewSize();
        // 地图下移 MAP_TOP：屏幕 y 换算回世界 y 时要加回该偏移
        return v2((p.x - size.width / 2) / this.zoom + this.camPos.x,
            (p.y - size.height / 2 + MAP_TOP) / this.zoom + this.camPos.y);
    }
    onMouseWheel(e: any) {
        if (this.inCity || this.modulePanel) return;
        const next = Math.max(0.075, Math.min(0.24, this.zoom * (e.getScrollY() > 0 ? 1.12 : 0.89)));
        if (Math.abs(next - this.zoom) < 0.0001) return;
        this.zoom = next;
        this.applyCam(); // 内部统一 clamp，地图边缘不会进入屏幕
    }

    // ================= 选择面板（底部信息卡，主流 SLG 样式） =================
    selectObj(o: MapObj) {
        this.selTarget = o;
        const vs = this.viewSize();
        const w = Math.min(vs.width - 24, 660), h = 220;
        if (!this.selPanel) {
            this.selPanel = this.mk('Sel', this.hudRoot || this.node, 0, 0, w, h);
        }
        this.selPanel.removeAllChildren();
        this.selPanel.active = true;
        this.selPanel.getComponent(UITransform).setContentSize(new Size(w, h));
        const bottomOffset = Math.min(380, Math.max(300, vs.height * 0.4));
        this.selPanel.setPosition(v3(0, UiKit.bottom(bottomOffset), 0));
        this.rect(this.selPanel, UITheme.color.panel, 245, 18);
        const border = this.mk('Border', this.selPanel, 0, 0, w, h);
        const bg = border.addComponent(Graphics);
        bg.strokeColor = new Color().fromHEX(UITheme.color.gold); bg.lineWidth = 2; bg.strokeColor.a = 110;
        bg.roundRect(-w / 2, -h / 2, w, h, 18); bg.stroke();
        this.animatePanel(this.selPanel);

        const accent = this.mk('Accent', this.selPanel, -w / 2 + 16, h / 2 - 30, 6, 36);
        this.rect(accent, UITheme.color.gold, 255, 3);
        const names: any = { res: '资源点', barb: '野蛮人', pass: '关卡', sanct: '圣坛', flag: '联盟旗帜', enemy: '敌方领主城' };
        let t = names[o.kind] || o.kind;
        if (o.kind === 'res') t = { food: '农田', wood: '伐木场', stone: '石矿床', gold: '金矿床' }[o.data.resType] + ' Lv.' + o.level;
        if (o.kind === 'barb') t = '野蛮人 Lv.' + o.level;
        if (o.kind === 'enemy') t = (o.data?.name || '敌方领主城') + ' Lv.' + o.level + (o.data?.captured ? '（已占领）' : '');
        if (o.data?.name && o.kind !== 'enemy') t = o.data.name;
        const title = this.lab(this.mk('T', this.selPanel, -w / 2 + 36, h / 2 - 30, w - 130, 34), t, 22, UITheme.color.gold);
        title.horizontalAlign = Label.HorizontalAlign.LEFT;
        const closeTop = this.mk('CloseTop', this.selPanel, w / 2 - 34, h / 2 - 30, 44, 38);
        this.rect(closeTop, UITheme.color.close, 255, 10);
        this.lab(closeTop, '×', 24);
        this.btn(closeTop, () => this.hideSel());

        let d = '';
        if (o.kind === 'res') {
            // ROK 1:1：显示等级/储量/出兵上限/预计采集时间/采集加成
            const t2 = o.data.resType;
            const cap = Math.floor(1000 * (LOAD_PER_TROOP[this.troopType] || 10));
            const gb = this.generalBonus();
            const rate = BASE_GATHER_PER_SEC * (1 + gb.gather / 100);
            const gain = Math.min(cap, o.amount);
            const secs = gain / rate;
            const eta = secs < 60 ? Math.round(secs) + '秒' : (secs / 60).toFixed(1) + '分钟';
            const name = { food: '农田', wood: '伐木场', stone: '石矿床', gold: '金矿床' }[t2];
            d = `储量 ${this.fmt(o.amount)} · 出兵≤1000（${this.troopType}载${LOAD_PER_TROOP[this.troopType] || 10}/兵）\n预计采集 ${eta}${gb.gather > 0 ? '（采集+' + gb.gather + '%）' : ''}`;
        }
        if (o.kind === 'barb') d = '击败可获得资源与统帅经验';
        if (o.kind === 'pass') d = '联盟占领后开放跨区域行军';
        if (o.kind === 'sanct') d = `占领增益：${o.data.buff}（同名不叠加）`;
        if (o.kind === 'flag') d = `耐久 ${o.amount} · 领土连通中`;
        if (o.kind === 'enemy') d = o.data?.captured ? '已归我方 · 少量驻军' : `守军 ${o.amount} · 攻城可夺资源\n${this.troopType}克制${this.counterBonus('city') > 0 ? '城 +30%' : '—'}`;
        const desc = this.lab(this.mk('D', this.selPanel, 0, 12, w - 48, 70), d, 14, UITheme.color.sub);
        desc.horizontalAlign = Label.HorizontalAlign.LEFT;

        const mkBtn = (x: number, text: string, hex: string, cb: Function) => {
            const b = this.mk('B', this.selPanel, x, -70, 180, 56);
            this.rect(b, hex, 255, 12); this.lab(b, text, 19); this.btn(b, cb);
        };
        if (o.data?.captured) {
            const b = this.mk('B', this.selPanel, -100, -70, 180, 56);
            this.rect(b, UITheme.color.disabled, 255, 12); this.lab(b, '已占领', 18, UITheme.color.dim);
        } else if (o.kind === 'res') mkBtn(-100, '采集', UITheme.color.slotActive, () => this.sendMarch(o, 'gather'));
        else if (o.kind === 'barb') mkBtn(-100, '攻击', UITheme.color.danger, () => this.sendMarch(o, 'attack'));
        else if (o.kind === 'enemy') mkBtn(-100, '攻城', UITheme.color.danger, () => this.sendMarch(o, 'attack'));
        else if (o.kind === 'pass' || o.kind === 'sanct') mkBtn(-100, '集结', UITheme.color.danger, () => this.sendMarch(o, 'rally'));
        mkBtn(120, '关闭', UITheme.color.slot, () => this.hideSel());
    }
    hideSel() { if (this.selPanel) this.selPanel.active = false; this.selTarget = null; }

    private onServerArmyPush(packet: any): void {
        // 服务端 army.push 负载为 proto.Army 本体；同时兼容 { army: ... } 包装
        const payload: any = extPayload(packet);
        const army = payload ? (payload.army || (payload.id !== undefined && payload.cityId !== undefined ? payload : null)) : null;
        if (army && Number(army.id) === this.serverArmyId) {
            this.serverArmy = army;
            this.syncServerArmy(Number(army.cityId || 0));
        }
    }
    private onServerWarPush(packet: any): void {
        if (this.serverArmyId > 0) this.openServerReports();
    }


    syncServerArmy(cityId: number): void {
        if (this.serverSyncPending || !cityId) return;
        this.serverSyncPending = true;
        this.armyProxy.list(cityId).then(result => {
            if (result.code !== 0 || !result.msg) {
                this.log(armyErrorMessage(result.code));
                return;
            }
            const armies = result.msg.armys || [];
            const army = armies.find(a => a.id === this.serverArmyId) || armies[0];
            if (army) {
                this.serverArmy = army;
                this.serverArmyId = army.id;
                const target = this.objs.find(o => Math.round(o.x) === army.to_x && Math.round(o.y) === army.to_y) || null;
                if (army.cmd !== ArmyCommand.idle && army.end > Math.floor(Date.now() / 1000)) {
                    this.createServerMarch(army, army.cmd === ArmyCommand.attack ? 'attack' : 'defend', target);
                }
                this.log(`已同步第${army.order}队，兵力 ${army.soldiers.reduce((a, b) => a + b, 0)}`);
            }
        }).catch(() => this.log('出征服务暂不可用，当前仍可使用离线演示。'))
          .then(() => { this.serverSyncPending = false; }, () => { this.serverSyncPending = false; });
    }

    /** 在服务端返回成功后创建纯表现行军，不参与任何本地战斗结算。 */
    private createServerMarch(army: ServerArmy, action: string, target: MapObj): void {
        const from = v2(army.from_x, army.from_y), to = v2(army.to_x, army.to_y);
        const unit = this.mk('ServerMarch' + army.id, this.mapView, from.x, from.y, 2000, 2000);
        const ug = unit.addComponent(Graphics);
        ug.fillColor = new Color().fromHEX('#4A6FA5');
        for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) { ug.circle((c - 1) * 300, (r - 1) * 300 - 260, 130); ug.fill(); }
        ug.fillColor = new Color().fromHEX('#C9A64A'); ug.rect(-40, 0, 80, 640); ug.fill();
        ug.fillColor = new Color().fromHEX('#B44738'); ug.moveTo(40, 640); ug.lineTo(500, 500); ug.lineTo(40, 360); ug.close(); ug.fill();
        const line = this.mk('ServerLine' + army.id, this.mapView, 0, 0, 10, 10).addComponent(Graphics);
        const now = Math.floor(Date.now() / 1000);
        const dur = Math.max(1.5, army.end - army.start);
        const elapsed = Math.max(0, now - army.start);
        const existing = this.marches.find(m => m.server && m.serverArmyId === army.id);
        if (existing) {
            existing.from = from; existing.to = to; existing.dur = dur; existing.t = Math.min(1, elapsed / dur);
            existing.returning = army.cmd === ArmyCommand.back; existing.target = target;
            if (unit.isValid) unit.destroy();
            if (line.node.isValid) line.node.destroy();
            return;
        }
        const m: March = { id: this.marchSeq++, unit, line, from, to, t: Math.min(1, elapsed / dur), dur, target, action, returning: army.cmd === ArmyCommand.back, troops: army.soldiers.reduce((a, b) => a + b, 0), gathered: 0, loadCap: 0, gatherRate: 0, gathering: false, prog: null, cart: null, server: true, serverArmyId: army.id };
        this.marches.push(m);
        this.lab(this.mk('ServerAct' + m.id, unit, 0, 330, 600, 56), action === 'attack' ? '攻城行军' : '服务端行军', 30, '#FFFFFF');
        this.hideSel();
        this.refreshQueue();
    }

    private dispatchServerMarch(target: MapObj, action: string): void {
        if (!this.serverArmyId || this.serverSyncPending) return;
        const cmd = action === 'attack' ? ArmyCommand.attack : ArmyCommand.defend;
        this.serverSyncPending = true;
        this.armyProxy.assign(this.serverArmyId, cmd, Math.round(target.x), Math.round(target.y)).then(result => {
            if (result.code !== 0 || !result.msg || !result.msg.army) {
                this.log(armyErrorMessage(result.code));
                return;
            }
            this.serverArmy = result.msg.army;
            this.createServerMarch(result.msg.army, action, target);
            GameSettings.vibrate(10);
            this.log(`服务端已受理${action === 'attack' ? '攻城' : '驻守'}，预计 ${this.formatDuration(Math.max(0, result.msg.army.end - Math.floor(Date.now() / 1000)))} 到达`);
        }).catch(() => this.log('服务器连接失败，未发起出征。'))
          .then(() => { this.serverSyncPending = false; }, () => { this.serverSyncPending = false; });
    }

    private syncServerAfterArrival(m: March, index: number): void {
        this.armyProxy.reports().then(result => {
            const report = result.msg && result.msg.list && result.msg.list.find((r: any) => !this.seenServerReports.has(Number(r.id)));
            if (result.code === 0 && report) {
                this.seenServerReports.add(Number(report.id));
                GameSettings.vibrate(report.result === 2 ? 24 : 40);
                this.log(`战报已生成：${report.result === 2 ? '战斗胜利' : '战斗失败'}（${report.x},${report.y}）`);
                this.lastBattle = this.serverReportView(report, report.result === 2 ? '攻城胜利' : '攻城结果', [
                    `目标坐标：${report.x},${report.y}`,
                    `耐久摧毁：${report.destroy || 0}`,
                    report.occupy ? '已获得占领权' : '目标未被占领',
                ]);
                this.showBattleReport();
            }
        }).catch(() => this.log('战报同步失败，请稍后打开战报查看。'));
        this.syncServerArmy(this.serverCityId);
        this.finishMarch(index);
    }

    // ================= 行军 =================
    sendMarch(target: MapObj, action: string) {
        // 战前对峙预览：战斗类出征先弹出 VS 对比，点击任意处后才真正出征（采集不拦截）
        if ((action === 'attack' || action === 'rally') && !this._standoffConfirmed) {
            if (target.data?.captured) { this.log('目标已在我方控制下，无需重复出征。'); return; }
            this.showPreBattleStandoff(target, action);
            return;
        }
        this._standoffConfirmed = false;
        if (this.serverArmyId > 0) {
            if (action === 'gather') { this.log('服务端队伍暂不支持本地采集目标，请选择城池或据点。'); return; }
            if (this.marches.some(m => m.server && m.serverArmyId === this.serverArmyId)) { this.log('该队伍正在行军。'); return; }
            this.dispatchServerMarch(target, action);
            return;
        }

        if (target.data?.captured) { this.log('目标已在我方控制下，无需重复出征。'); return; }
        if (this.marches.length >= 5) { this.log('行军队列已满，请等待部队返回。'); return; }
        if (this.troops < 100) { this.log('兵力不足，请先征兵。'); return; }
        const troops = Math.min(this.troops, action === 'gather' ? 1000 : 2000);
        this.troops -= troops; this.updateTroopLabel();
        const unit = this.mk('March' + this.marchSeq, this.mapView, this.cityPos.x, this.cityPos.y, 2000, 2000);
        // 部队=小方阵（3x3点）+蓝旗；采集部队改用 2D 车队（车斗+顶盖+双轮+小旗，参考开源 army-supply-cart 结构）
        // 尺寸用世界单位（mapView zoom 很小，需放大到与主城 sprite 同比例才可见）
        const ug = unit.addComponent(Graphics);
        if (action === 'gather') {
            // 2D 车队：俯视车斗 + 顶盖 + 双轮 + 小旗（地图 2D 层，与资源点同层，稳定显示）
            ug.fillColor = new Color().fromHEX('#5a3a22');
            ug.circle(-300, -180, 110); ug.fill(); ug.circle(300, -180, 110); ug.fill();  // 双轮（车斗两侧）
            ug.fillColor = new Color().fromHEX('#8a6a3c');
            ug.roundRect(-360, -260, 720, 330, 60); ug.fill();                            // 车斗
            ug.fillColor = new Color().fromHEX('#9a7a4c');
            ug.roundRect(-395, 70, 790, 150, 55); ug.fill();                              // 顶盖
            ug.fillColor = new Color().fromHEX('#6a5a3c'); ug.rect(-25, 220, 50, 330); ug.fill();  // 旗杆
            ug.fillColor = new Color().fromHEX('#2E6FD8');
            ug.moveTo(25, 550); ug.lineTo(290, 440); ug.lineTo(25, 330); ug.close(); ug.fill();    // 小旗
        } else {
            ug.fillColor = new Color().fromHEX('#2E6FD8');
            for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) { ug.circle((c-1)*300, (r-1)*300 - 260, 130); ug.fill(); }
            ug.fillColor = new Color().fromHEX('#F5C542'); ug.rect(-50, 0, 100, 640); ug.fill();
            ug.fillColor = new Color().fromHEX('#2E6FD8'); ug.moveTo(50, 640); ug.lineTo(500, 500); ug.lineTo(50, 360); ug.close(); ug.fill();
        }
        const line = this.mk('Line' + this.marchSeq, this.mapView, 0, 0, 10, 10).addComponent(Graphics);
        const dist = Math.hypot(target.x - this.cityPos.x, target.y - this.cityPos.y);
        const gb = this.generalBonus();
        const speedMul = 1 + (gb.speed / 100) + (this.troopType === '骑兵' ? 0.1 : 0);
        // ROK 1:1：采集部队负载按兵种（攻城车>步兵>弓兵>骑兵），采集速率只受采集速度%加成
        const loadCap = action === 'gather' ? Math.floor(troops * (LOAD_PER_TROOP[this.troopType] || 10)) : 0;
        const gatherRate = action === 'gather' ? BASE_GATHER_PER_SEC * (1 + gb.gather / 100) : 0;
        const m: March = { id: this.marchSeq++, unit, line, from: this.cityPos.clone(), to: v2(target.x, target.y), t: 0, dur: Math.max(1.5, dist / (2200 * speedMul)), target, action, returning: false, troops, gathered: 0, loadCap, gatherRate, gathering: false, prog: null, cart: null };
        // 采集进度条（挂在世界层，默认隐藏；驻留采集时显示采集进度）
        if (action === 'gather') {
            const prog = this.mk('Prog' + m.id, this.mapView, target.x, target.y, 800, 140);
            prog.addComponent(Graphics);
            this.lab(this.mk('PL', prog, 0, 0, 700, 60), '', 26, '#FFFFFF');
            prog.active = false;
            m.prog = prog;
        }
        this.marches.push(m);
        // 行动状态标签（部队头上：行军时显示行动类型；采集时由进度条取代）
        this.lab(this.mk('ActTag' + m.id, unit, 0, 330, 420, 56), action === 'gather' ? '采集' : action === 'attack' ? '攻击' : '集结', 30, '#FFFFFF');
        this.hideSel();
        this.log(`部队出发 ${action === 'gather' ? '采集' : action === 'attack' ? '攻击' : '集结'} (${target.x},${target.y})，兵力${troops}`);
        this.refreshQueue();
    }

    update(dt: number) {
        dt = Math.min(0.25, Math.max(0, dt));
        this.serverStatusTimer += dt;
        if (this.serverArmyId > 0 && this.serverCityId > 0 && this.serverStatusTimer >= 5) {
            this.serverStatusTimer = 0; this.syncServerArmy(this.serverCityId);
        }
        this.ensureDailyReset();
        this.updateBuildJob();
        this.updateTrainJob();
        for (let i = this.marches.length - 1; i >= 0; i--) {
            const m = this.marches[i];
            // ROK 1:1：驻留采集（gathering=true）时单位停在目标点持续采集，不移动
            if (m.gathering) {
                if (m.cart) m.cart.setPosition(v3(m.unit.position.x, 0, m.unit.position.y));
                this.tickGather(m, dt);
                continue;
            }
            // 行军/返回：隐藏采集进度条（若存在）
            if (m.prog) this.updateProg(m);
            m.t += dt / m.dur;
            const k = Math.min(1, m.t);
            const p = v2(m.from.x + (m.to.x - m.from.x) * k, m.from.y + (m.to.y - m.from.y) * k);
            m.unit.setPosition(v3(p.x, p.y, 0));
            if (m.cart) m.cart.setPosition(v3(p.x, 0, p.y)); // 车队跟随部队移动
            // 行军线（流动虚线箭头）
            m.line.clear();
            m.line.strokeColor = new Color().fromHEX(m.returning ? '#8FB0B8' : '#3AA6FF');
            m.line.lineWidth = 50; m.line.strokeColor.a = 160;
            m.line.moveTo(m.from.x, m.from.y); m.line.lineTo(m.to.x, m.to.y); m.line.stroke();
            const phase = (Date.now() / 400) % 1;
            for (let a = 0; a < 4; a++) {
                const t = (phase + a / 4) % 1;
                const ax = m.from.x + (m.to.x - m.from.x) * t, ay = m.from.y + (m.to.y - m.from.y) * t;
                const ang = Math.atan2(m.to.y - m.from.y, m.to.x - m.from.x);
                m.line.fillColor = new Color().fromHEX(m.returning ? '#8FB0B8' : '#3AA6FF');
                m.line.moveTo(ax + Math.cos(ang) * 100, ay + Math.sin(ang) * 100);
                m.line.lineTo(ax + Math.cos(ang + 2.5) * 80, ay + Math.sin(ang + 2.5) * 80);
                m.line.lineTo(ax + Math.cos(ang - 2.5) * 80, ay + Math.sin(ang - 2.5) * 80);
                m.line.close(); m.line.fill();
            }
            if (m.t >= 1) {
                if (m.server) {
                    this.syncServerAfterArrival(m, i);
                } else if (!m.returning) { this.arrive(m); }
                else { this.finishMarch(i); }
            }
        }
        this.drawMinimap();
    }

    // ROK 1:1 持续采集：每帧按速率采集，满载或资源点耗尽后自动返回
    tickGather(m: March, dt: number) {
        const o = m.target;
        if (!o || m.action !== 'gather') return;
        const gain = Math.min(m.gatherRate * dt, m.loadCap - m.gathered, o.amount);
        if (gain > 0) {
            m.gathered += gain;
            o.amount -= gain;
            const t = o.data.resType;
            this.res[t] += gain;
        }
        // 更新资源数值（采集进度可视化）
        this.updateRes();
        // 部队头上采集进度条
        this.updateProg(m);
        // 节流刷新行军队列中的采集进度（约每 0.4 秒）
        const nowUi = Date.now();
        if (nowUi - this._lastGatherUi > 400) {
            this._lastGatherUi = nowUi;
            this.refreshQueue();
        }
        if (m.gathered >= m.loadCap || o.amount <= 0) {
            const t = o.data.resType;
            const total = Math.floor(m.gathered);
            this.log(`采集完成 +${total} ${ {food:'食物',wood:'木材',stone:'石料',gold:'金币'}[t] }`);
            this.floatText(o.x, o.y, '+' + total, '#F5C542');
            const p = Math.floor(total / 20);
            if (p > 0) this.addPoints(p, '采集');
            if (o.amount <= 0) { o.node.destroy(); this.objs = this.objs.filter(x => x !== o); }
            m.gathering = false;
            this.advanceMain('gather');
            this.dailyCounts['d_gather'] = (this.dailyCounts['d_gather'] || 0) + 1;
            this.beginReturn(m);
            this.saveGame();
        }
    }

    // 采集/战斗结算后统一返回逻辑
    beginReturn(m: March) {
        m.returning = true; m.t = 0;
        // 恢复行军线（驻留采集时被隐藏）
        m.line.node.active = true;
        // 行动标签改为"返回"
        const tag = m.unit.getChildByName('ActTag' + m.id);
        if (tag) { const lb = tag.getComponent(Label); if (lb) lb.string = '返回'; }
        const tmp = m.from; m.from = m.to; m.to = tmp;
        m.dur = Math.max(1.5, m.dur * 0.7);
        this.refreshQueue();
    }

    // 采集进度条：显示在资源点头上，实时反映 gathered/loadCap（Graphics 每帧重绘，不重建节点）
    updateProg(m: March) {
        if (!m.prog) return;
        const show = m.gathering && !m.returning;
        m.prog.active = show;
        // 行动标签与进度条互斥（采集时只显示进度条）
        const tag = m.unit.getChildByName('ActTag' + m.id);
        if (tag) tag.active = !show;
        if (!show) return;
        const o = m.target;
        if (!o) return;
        const g = m.prog.getComponent(Graphics);
        if (!g) return;
        const pct = m.loadCap > 0 ? Math.min(1, m.gathered / m.loadCap) : 0;
        g.clear();
        // 背景条
        g.fillColor = new Color().fromHEX('#0A141C'); g.fillColor.a = 215;
        g.roundRect(-300, -37, 600, 74, 14); g.fill();
        // 填充条（按资源类型着色）
        const colors: any = { food: '#F5C542', wood: '#B8E986', stone: '#C0C8D0', gold: '#FFD700' };
        g.fillColor = new Color().fromHEX(colors[o.data.resType] || '#3AA6FF'); g.fillColor.a = 235;
        if (pct > 0) { g.roundRect(-300, -37, Math.max(12, 600 * pct), 74, 12); g.fill(); }
        // 边框
        g.strokeColor = new Color().fromHEX('#FFFFFF'); g.lineWidth = 3; g.strokeColor.a = 95;
        g.roundRect(-300, -37, 600, 74, 14); g.stroke();
        // 标签（百分比 + 已采/负载）
        const pl = m.prog.getChildByName('PL');
        if (pl) {
            const lb = pl.getComponent(Label);
            if (lb) lb.string = `${Math.floor(pct * 100)}% · ${Math.floor(m.gathered)}/${m.loadCap}`;
        }
    }

    arrive(m: March) {
        const o = m.target;
        if (m.action === 'gather' && o) {
            // ROK 1:1：到达后驻留持续采集（速率只受采集速度%影响），满载/耗尽后自动返回
            if (o.amount <= 0) {
                // 资源点已被其他部队采空，直接返回
                if (o.node) o.node.destroy();
                this.objs = this.objs.filter(x => x !== o);
                this.log('资源点已采空，部队返回。');
                this.beginReturn(m);
                return;
            }
            m.gathering = true;
            m.t = 1;
            m.unit.setPosition(v3(o.x, o.y, 0));
            // 驻留采集：隐藏行军线（部队已到位）
            m.line.node.active = false;
            this.log(`部队开始采集 ${ {food:'农田',wood:'伐木场',stone:'石矿床',gold:'金矿床'}[o.data.resType] } Lv${o.level}，速率 ${m.gatherRate.toFixed(1)}/秒，负载上限 ${m.loadCap}`);
            this.refreshQueue();
            return;
        } else if (m.action === 'attack' && o) {
            this.resolveAttack(m, o);
            this.updateRes(); this.updatePower(); this.updateTroopLabel();
        } else if (m.action === 'rally' && o) {
            if (o.data?.captured) {
                this.log(`${o.data?.name || '目标'} 已在我方控制下，无需重复集结。`);
            } else {
                this.log(`集结占领 ${o.data?.name || '目标'} 成功！联盟增益生效。`);
                this.floatText(o.x, o.y, '占领!', '#F5C542');
                this.power += 500; this.updatePower();
                this.addPoints(150, '占领');
                o.data.captured = true;
                if (o.kind === 'sanct') this.advanceMain('sanct');
            }
        }
        // 返回（attack/rally）
        this.beginReturn(m);
    }

    // 兵种克制：骑兵>步兵>弓兵>骑兵；攻城车克城弱于对兵
    counterBonus(defKind: string): number {
        if (defKind === 'city') return this.troopType === '攻城车' ? 0.30 : this.troopType === '弓兵' ? 0.05 : 0;
        if (defKind === 'barb') return 0;
        const m: Record<string, Record<string, number>> = { '步兵': { '弓兵': 0.15 }, '弓兵': { '骑兵': 0.15 }, '骑兵': { '步兵': 0.15 } };
        return (m[this.troopType] && m[this.troopType][defKind]) || 0;
    }

    // 战损：按比例扣兵，伤兵入医院（容量内），超容阵亡；剩余 m.troops 在 finishMarch 返回
    applyBattleLoss(m: March, pct: number): number {
        const loss = Math.min(m.troops, Math.floor(m.troops * pct));
        const wounded = Math.min(this.hospitalCap - this.hospital, loss);
        this.hospital += wounded;
        const dead = loss - wounded;
        m.troops -= loss;
        if (wounded > 0) this.log(`伤兵+${wounded}（医院 ${this.hospital}/${this.hospitalCap}）`);
        if (dead > 0) this.log(`阵亡 ${dead}`);
        return loss;
    }

    resolveAttack(m: March, o: MapObj): void {
        const gb = this.generalBonus();
        const ctr = this.counterBonus(o.kind === 'enemy' ? 'city' : 'barb');
        const atkPow = m.troops * (1 + gb.attack / 100 + ctr);
        const queueReport = (report: BattleReport) => {
            // 补齐 VS 对比界面所需的结构化数据（武将/兵力/攻防/克制提示）
            const gen = this.generals.find(g => g.on);
            const enemyName = o.data?.name || (o.kind === 'enemy' ? '敌方领主城' : '野蛮人营地');
            const selfTroops = Math.max(0, m.troops);
            const enemyTroops = o.kind === 'enemy' ? Math.max(0, o.amount) : Math.max(0, Math.round(o.level * 800 / 10));
            const asOne = (n: number) => Math.round(n * 10) / 10;
            const enriched: BattleReport = {
                ...report,
                subtitle: report.subtitle || `${enemyName} Lv${o.level}`,
                selfName: report.selfName || (gen ? gen.name : this.troopType + '部队'),
                selfTroops: report.selfTroops != null ? report.selfTroops : selfTroops,
                selfAttack: report.selfAttack != null ? report.selfAttack : asOne(10 + gb.attack * 0.4 + this.troopBonus() * 0.05),
                selfDefense: report.selfDefense != null ? report.selfDefense : asOne(8 + gb.defense * 0.4),
                enemyName: report.enemyName || enemyName,
                enemyTroops: report.enemyTroops != null ? report.enemyTroops : enemyTroops,
                enemyLevel: report.enemyLevel != null ? report.enemyLevel : o.level,
                enemyAttack: report.enemyAttack != null ? report.enemyAttack : asOne(8 + o.level * 1.8),
                enemyDefense: report.enemyDefense != null ? report.enemyDefense : asOne(6 + o.level * 1.6),
                tag: report.tag || (ctr > 0 ? `${this.troopType}克制目标 · 伤害 +${Math.round(ctr * 100)}%` : '势力均敌 · 无克制加成'),
            };
            this._pendingBattle = enriched;
            if (this._reportQueued) return;
            this._reportQueued = true;
            this.scheduleOnce(() => {
                this._reportQueued = false;
                this.lastBattle = this._pendingBattle;
                this._pendingBattle = null;
                if (this.lastBattle) this.showBattleReport();
            }, 1.0);
        };
        if (o.kind === 'enemy') {
            // 敌方领主城：守军 o.amount 防御，城级加成
            const defPow = o.amount * (1 + o.level * 0.10);
            const win = atkPow > defPow;
            if (win) {
                const loot = o.level * 5000 + Math.floor(o.amount * 0.5);
                GameSettings.vibrate(24);
                this.res.food += loot; this.res.gold += Math.floor(loot / 2); this.res.wood += Math.floor(loot / 3);
                this.power += o.level * 400;
                this.addPoints(o.level * 100, '攻城');
                const loss = this.applyBattleLoss(m, 0.06);
                o.amount = Math.max(0, o.amount - Math.floor(m.troops * 1.1));
                this.log(`攻破${o.data.name}！夺 ${loot}食物 +${Math.floor(loot/2)}金币，战力+${o.level*400}`);
                this.floatText(o.x, o.y, '攻城胜利!', '#5CD97A');
                queueReport({ title: '攻城胜利', win: true, lines: [`目标：${o.data.name} Lv${o.level}`, `战果：${loot}食物 / ${Math.floor(loot/2)}金币 / ${Math.floor(loot/3)}木材`, `战损：${loss} 兵力（医院收治）`, `战力 +${o.level*400} · 积分 +${o.level*100}`] });
                if (o.amount <= 0) this.captureEnemyCity(o);
            } else {
                const loss = this.applyBattleLoss(m, 0.30);
                GameSettings.vibrate(40);
                o.amount = Math.max(0, o.amount - Math.floor(m.troops * 0.3));
                this.log(`攻城失败，${o.data.name}守军仍 ${o.amount}。`);
                this.floatText(o.x, o.y, '攻城失败', '#E85C5C');
                queueReport({ title: '攻城失败', win: false, lines: [`目标：${o.data.name} Lv${o.level}`, `结果：未能攻破，守军仍 ${o.amount}`, `战损：${loss} 兵力（医院收治）`] });
            }
        } else {
            const defNeed = o.level * 800;
            const win = atkPow > defNeed * (1 + gb.defense / 100);
            if (win) {
                const reward = o.level * 3000;
                this.res.food += reward; this.res.gold += Math.floor(reward / 2);
                this.power += o.level * 200;
                this.addPoints(o.level * 60, '战斗');
                const loss = this.applyBattleLoss(m, 0.05);
                this.log(`击败野蛮人Lv.${o.level}！+${reward}食物 +${Math.floor(reward/2)}金币，战力+${o.level*200}`);
                this.floatText(o.x, o.y, '胜利!', '#5CD97A');
                queueReport({ title: '战斗胜利', win: true, lines: [`目标：野蛮人 Lv${o.level}`, `战果：${reward}食物 / ${Math.floor(reward/2)}金币`, `战损：${loss} 兵力（医院收治）`, `战力 +${o.level*200} · 积分 +${o.level*60}`] });
                this.advanceMain('fight');
                this.dailyCounts['d_fight'] = (this.dailyCounts['d_fight'] || 0) + 1;
                o.node.destroy(); this.objs = this.objs.filter(x => x !== o);
            } else {
                const loss = this.applyBattleLoss(m, 0.25);
                this.log('攻击失败，部队受损。');
                this.floatText(o.x, o.y, '失败', '#E85C5C');
                queueReport({ title: '战斗失败', win: false, lines: [`目标：野蛮人 Lv${o.level}`, `结果：未能击败`, `战损：${loss} 兵力（医院收治）`] });
            }
        }
        this.saveGame();
    }

    markObjCaptured(o: MapObj): void {
        if (!o.data) o.data = {};
        o.data.captured = true;
        const ring = o.node.getChildByName('EnemyRing');
        if (ring) {
            const rg = ring.getComponent(Graphics);
            if (rg) { rg.clear(); rg.strokeColor = new Color().fromHEX('#3AA6FF'); rg.lineWidth = 40; rg.ellipse(0, 0, 1200, 500); rg.stroke(); }
        }
        const et = o.node.getChildByName('ET');
        if (et) et.destroy();
        if (!o.node.getChildByName('CapturedTag')) {
            const tag = this.mk('CapturedTag', o.node, 0, 520, 520, 90);
            this.rect(tag, '#2E6FD8', 235, 18);
            this.lab(tag, '已占领', 42, '#FFFFFF');
        }
        if (o.kind === 'enemy') this.enemyCities = this.enemyCities.filter(x => x !== o);
    }
    captureEnemyCity(o: MapObj): void {
        this.power += 1000; this.addPoints(500, '占领城');
        this.res.gold += 20000;
        this.markObjCaptured(o);
        o.amount = 2000;
        this.log(`占领${o.data.name}！+20000金币 战力+1000`);
        this.floatText(o.x, o.y, '已占领!', '#F5C542');
        this.advanceMain('capture');
        this.saveGame();
    }

    finishMarch(i: number) {
        const m = this.marches[i];
        this.troops += m.troops; this.updateTroopLabel();
        m.unit.destroy(); m.line.node.destroy();
        if (m.prog) m.prog.destroy();
        if (m.cart) m.cart.destroy(); // 采集车队随部队返回后销毁
        this.marches.splice(i, 1);
        this.refreshQueue();
    }

    floatText(x: number, y: number, text: string, hex: string) {
        const n = this.mk('Float', this.mapView, x, y + 600, 2000, 400);
        this.lab(n, text, 240, hex);
        const op = n.addComponent(UIOpacity);
        tween(n).by(1.2, { position: v3(0, 600, 0) }).start();
        tween(op).delay(0.6).to(0.6, { opacity: 0 }).call(() => n.destroy()).start();
    }

    // ================= 主城 =================
    buildCity() {
        const size = this.viewSize();
        this.cityRoot = this.mk('City', this.node, 0, 0, size.width, size.height);
        this.cityRoot.active = false;
        const bg = this.mk('CityBg', this.cityRoot, 0, 0, size.width, size.height);
        // 基础草地色 + 平铺草地贴图（资源缺失时仍有底色），再叠一层暗角提升层次
        this.rect(bg, '#6FA84E');
        if (this.spriteCache['tile_grass']) {
            const grass = this.mk('GrassTile', bg, 0, 0, size.width, size.height);
            const gs = grass.addComponent(Sprite);
            gs.sizeMode = Sprite.SizeMode.CUSTOM;
            gs.type = Sprite.Type.TILED;
            gs.spriteFrame = this.spriteCache['tile_grass'];
        }
        const vignette = this.mk('Vignette', this.cityRoot, 0, 0, size.width, size.height);
        const vg = vignette.addComponent(Graphics);
        vg.fillColor = new Color().fromHEX('#122016'); vg.fillColor.a = 46;
        vg.rect(-size.width / 2, size.height / 2 - 150, size.width, 150); vg.fill();
        vg.rect(-size.width / 2, -size.height / 2, size.width, 180); vg.fill();
        // 城墙
        const wall = this.mk('Wall', this.cityRoot, 0, -40, 660, 900);
        const wg = wall.addComponent(Graphics);
        wg.strokeColor = new Color().fromHEX('#9a8a6a'); wg.lineWidth = 14;
        wg.roundRect(-330, -450, 660, 900, 30); wg.stroke();
        const defs: [string, number, number, string][] = [
            ['iso_hall', 0, 220, '主城'], ['iso_farm', -220, 60, '农田'], ['iso_lumber', 220, 60, '伐木场'],
            ['iso_quarry', -220, -180, '采石场'], ['iso_gold', 220, -180, '金矿'], ['iso_barracks', 0, -20, '兵营'],
            ['iso_forge', -110, -300, '铁匠铺'], ['iso_academy', 110, -300, '学院'], ['iso_alliance', 0, -390, '联盟中心'],
        ];
        defs.forEach(([spr, x, y, name]) => {
            const b = this.mk(name, this.cityRoot, x, y, 170, 170);
            // 建筑落地阴影
            const shadow = this.mk('Shadow', b, 0, -50, 150, 40);
            const sg = shadow.addComponent(Graphics);
            sg.fillColor = new Color().fromHEX('#10200F'); sg.fillColor.a = 90;
            sg.ellipse(0, 0, 70, 16); sg.fill();
            this.spr(b, spr, 170, 170);
            // 等级角标：金边小胶囊
            const lv = this.mk('Lv', b, 58, 66, 52, 28);
            this.rect(lv, UITheme.color.panelDeep, 235, 14);
            const lvRing = this.mk('LvRing', lv, 0, 0, 52, 28);
            const lrg = lvRing.addComponent(Graphics);
            lrg.strokeColor = new Color().fromHEX(UITheme.color.gold); lrg.lineWidth = 1.5; lrg.strokeColor.a = 180;
            lrg.roundRect(-26, -14, 52, 28, 14); lrg.stroke();
            const lvl = this.lab(this.mk('Num', lv, 0, 0, 48, 24), '1', 14, UITheme.color.gold);
            // 名称底条
            const nm = this.mk('N', b, 0, -95, 116, 26);
            this.rect(nm, UITheme.color.bg, 170, 13);
            this.lab(this.mk('NT', nm, 0, 0, 110, 22), name, 14, UITheme.color.text);
            // 升级进度条（默认隐藏，升级中由局部刷新更新进度）
            const prog = this.mk('Prog', b, 0, -116, 96, 8);
            const progG = prog.addComponent(Graphics);
            prog.active = false;
            const rec = { kind: spr, node: b, level: 1, x, y, lvLabel: lvl, name, prog, progG } as any;
            this.cityBuildings.push(rec);
            b.on(Node.EventType.TOUCH_END, (e: EventTouch) => { e.propagationStopped = true; this.openBuilding(rec); }, this);
        });
    }

    openBuilding(b: any) {
        // 点击建筑：同一建筑只做局部刷新，不重建面板（页面不刷新）；
        // 切换建筑时才重建面板内容。所有升级进度由 WebSocket 推送局部更新。
        if (this.buildPanel && this.buildPanel.isValid && this.buildPanelKind === b.kind) {
            this.updateBuildingPanel(b);
        } else {
            this.buildBuildingPanel(b);
        }
        if (this.onlineCityId > 0) this.syncCityFromServer();
    }

    /** 构建建筑面板（仅在首次打开 / 切换建筑时执行） */
    private buildBuildingPanel(b: any) {
        if (this.buildPanel && this.buildPanel.isValid) this.buildPanel.destroy();
        this.buildPanelKind = b.kind;
        const bpW = Math.min(560, this.viewSize().width - 24);
        this.buildPanel = this.mk('BPanel', this.hudRoot, 0, UiKit.bottom(Math.max(280, this.viewSize().height * 0.28)), bpW, 300);
        this.rect(this.buildPanel, UITheme.color.panelAlt, 240, UITheme.radius.panel);
        this.animatePanel(this.buildPanel);
        const title = this.lab(this.mk('T', this.buildPanel, -80, 115, 360, 38), `${b.name} Lv.${b.level}`, 24, UITheme.color.gold);
        const status = this.lab(this.mk('D', this.buildPanel, 0, 68, 500, 34), '', 16, '#B8C4D0');
        const buttons: Record<string, any> = {};
        const mkBtn = (name: string, x: number, y: number, text: string, hex: string, cb: () => void, enabled = true) => {
            const n = this.mk(name, this.buildPanel, x, y, 150, 52);
            this.rect(n, enabled ? hex : '#394650', 255, 10);
            const l = this.lab(n, text, 16, enabled ? '#FFFFFF' : '#8FB0B8');
            // 始终挂载点击监听，启用状态由 setButtonState 控制（避免重建节点）
            this.btn(n, cb);
            const rec = { node: n, label: l, hex };
            buttons[name] = rec;
            this.setButtonState(rec, enabled, text);
            return rec;
        };
        const refs: any = { b, title, status, buttons, extra: {} };

        mkBtn('Up', -110, 12, '升级', '#2E6FD8', () => {
            if (!this.startBuildingUpgrade(refs.b)) return;
            this.updateBuildingPanel(refs.b);
        }, true);
        mkBtn('Speed', 110, 12, '加速', '#B8860B', () => {
            if (this.useBuildSpeedup()) this.updateBuildingPanel(refs.b);
        }, false);

        if (b.kind === 'iso_barracks') {
            mkBtn('Tr', -170, -62, '征兵 500', '#C43A2A', () => {
                if (!this.startTraining()) return;
                this.updateBuildingPanel(refs.b);
            }, true);
            mkBtn('Heal', 0, -62, '治疗 200', '#3B6F9C', () => {
                if (this.hospital <= 0) { this.log(`医院无伤兵（${this.hospital}/${this.hospitalCap}）。`); return; }
                const n = Math.min(this.hospital, 200, this.troopCap() - this.troops);
                if (n <= 0) { this.log('兵力已满，无法治疗。'); return; }
                this.hospital -= n; this.troops += n; this.updateTroopLabel(); this.saveGame();
                this.log(`治疗 ${n} 名伤兵。剩余 ${this.hospital}/${this.hospitalCap}`);
                this.updateBuildingPanel(refs.b);
            }, true);
            refs.extra.hosp = this.lab(this.mk('Hosp', this.buildPanel, 170, -62, 140, 52), '', 13, '#B8C4D0');
        }
        if (b.kind === 'iso_forge') {
            mkBtn('Fg', -100, -62, '锻造装备', '#F5C542', () => this.craftEquipment(refs.b), true);
            mkBtn('ExtFg', 100, -62, '服务端锻造', '#3B6F9C', () => {
                if (!ExtModule.ready) { this.log('扩展配置尚未就绪'); return; }
                ExtModule.sync();
                ExtUIRouter.open({ name: 'Forge' });
            }, true);
            refs.extra.fgInfo = this.lab(this.mk('FgInfo', this.buildPanel, 0, -115, 500, 34), '', 14, '#B8C4D0');
        }
        if (b.kind === 'iso_academy') {
            mkBtn('Tech', 0, -62, '学院科技', '#5B7040', () => this.openResearch(), true);
            refs.extra.techInfo = this.lab(this.mk('TechInfo', this.buildPanel, 0, -115, 500, 34), '', 13, UITheme.color.sub);
        }
        const cl = this.mk('Cl', this.buildPanel, 235, 115, 50, 40);
        this.rect(cl, '#684744', 255, 8); this.lab(cl, '×', 22);
        this.btn(cl, () => this.closeBuildingPanel());
        this.bp = refs;
        this.updateBuildingPanel(b);
    }

    /** 局部刷新建筑面板（只改文本/颜色/按钮可用态，不销毁重建节点） */
    private updateBuildingPanel(b?: any) {
        const refs = this.bp;
        if (!refs || !this.buildPanel || !this.buildPanel.isValid) return;
        const target = b || refs.b;
        if (!target) return;
        refs.b = target;
        const lv = target.level;
        const maxed = lv >= 10;
        const cost = lv * 2000;
        const duration = Math.round(60 * Math.pow(2.2, lv - 1));
        const job = this.buildJob;
        const busy = !!job;
        const online = this.onlineCityId > 0;
        if (refs.title) refs.title.string = `${target.name} Lv.${lv}`;
        let status: string;
        if (job) {
            const remain = this.formatDuration((job.endAt - this.serverNow()) / 1000);
            status = `建造中：${job.name} → Lv.${job.targetLevel} · ${remain}`;
        } else if (maxed) {
            status = '建筑已满级';
        } else {
            status = `升级消耗：食物${cost} 木材${cost} · ${this.formatDuration(duration)}`;
        }
        if (refs.status) {
            refs.status.string = status;
            refs.status.color = new Color().fromHEX(job ? '#7FDBFF' : '#B8C4D0');
        }
        const afford = this.res.food >= cost && this.res.wood >= cost;
        this.setButtonState(refs.buttons['Up'], !busy && !maxed && afford && !this.citySyncPending, maxed ? '已满级' : '升级');
        // 加速按钮：离线演示可用；联机由服务端权威计时，暂不提供客户端加速
        const speedRec = refs.buttons['Speed'];
        if (speedRec) {
            speedRec.node.active = !!job && !online;
            this.setButtonState(speedRec, this.speedups > 0, `加速 ×${this.speedups}`);
        }
        if (target.kind === 'iso_barracks') {
            const trRec = refs.buttons['Tr'];
            if (trRec) this.setButtonState(trRec, !this.trainJob && this.res.food >= 1000 && this.troops < this.troopCap(), this.trainJob ? '征兵中' : '征兵 500');
            const healRec = refs.buttons['Heal'];
            if (healRec) this.setButtonState(healRec, this.hospital > 0 && this.troops < this.troopCap(), '治疗 200');
            if (refs.extra.hosp) {
                const remain = this.trainJob ? this.formatDuration((this.trainJob.endAt - this.serverNow()) / 1000) : '空闲';
                refs.extra.hosp.string = `医院 ${this.hospital}/${this.hospitalCap}\n征兵 ${remain}`;
            }
        }
        if (target.kind === 'iso_forge') {
            const ironCost = 5 + this.forgeLevel * 2;
            const goldCost = 5000 + this.forgeLevel * 2500;
            const fgRec = refs.buttons['Fg'];
            if (fgRec) this.setButtonState(fgRec, this.materials.iron >= ironCost && this.res.gold >= goldCost, '锻造装备');
            if (refs.extra.fgInfo) refs.extra.fgInfo.string = `装备 Lv.${this.forgeLevel} · 铁锭${ironCost} · 金币${goldCost}\n全统帅攻击/防御 +${this.forgeLevel * 2}%`;
        }
        if (target.kind === 'iso_academy') {
            if (refs.extra.techInfo) refs.extra.techInfo.string =
                `经济 Lv.${this.research.economy} · 军事 Lv.${this.research.military} · 后勤 Lv.${this.research.logistics}\n科技提供产出/攻击/兵力上限加成`;
        }
    }

    /** 设置按钮可用态/文本/配色（原地重绘 Graphics，不重建节点） */
    private setButtonState(rec: any, enabled: boolean, text: string) {
        if (!rec || !rec.node || !rec.node.isValid) return;
        this.rect(rec.node, enabled ? rec.hex : '#394650', 255, 10);
        if (rec.label && rec.label.isValid) {
            rec.label.string = text;
            rec.label.color = new Color().fromHEX(enabled ? '#FFFFFF' : '#8FB0B8');
        }
        const btn = rec.node.getComponent(Button);
        if (btn) btn.interactable = enabled;
    }

    /** 关闭建筑面板（仅销毁面板节点） */
    closeBuildingPanel() {
        if (this.buildPanel && this.buildPanel.isValid) this.buildPanel.destroy();
        this.buildPanel = null; this.buildPanelKind = ''; this.bp = null;
    }

    craftEquipment(b: any): boolean {
        const ironCost = 5 + this.forgeLevel * 2;
        const goldCost = 5000 + this.forgeLevel * 2500;
        if (this.materials.iron < ironCost || this.res.gold < goldCost) { this.log('锻造材料不足。'); return false; }
        this.materials.iron -= ironCost; this.res.gold -= goldCost; this.forgeLevel++;
        this.power += 300; this.updateRes(); this.updatePower(); this.saveGame();
        this.log(`锻造完成！装备升至 Lv.${this.forgeLevel}，全统帅攻击/防御+${this.forgeLevel * 2}%`);
        this.updateBuildingPanel(b);
        return true;
    }

    /** 学院科技：经济（产出）/ 军事（攻击）/ 后勤（兵力上限），最高 10 级。 */
    openResearch() {
        const panel = this.openModalPanel('ResearchPanel', 620, 700);
        const contentTop = this.panelHeader(panel, '学院科技', '消耗资源永久提升基地与出征能力');
        const pw = panel.getComponent(UITransform).width;
        const rowW = pw - 52;
        const techs: { key: 'economy' | 'military' | 'logistics'; name: string; icon: string; hex: string;
                       effect: string; costText: (lv: number) => string; afford: (lv: number) => boolean; pay: (lv: number) => void }[] = [
            {
                key: 'economy', name: '经济', icon: 'iso_farm', hex: UITheme.color.green,
                effect: `资源产出 +${this.research.economy * 6}%（每级 +6%）`,
                costText: lv => `食物 ${this.fmt(8000 * (lv + 1))} · 木材 ${this.fmt(8000 * (lv + 1))}`,
                afford: lv => this.res.food >= 8000 * (lv + 1) && this.res.wood >= 8000 * (lv + 1),
                pay: lv => { this.res.food -= 8000 * (lv + 1); this.res.wood -= 8000 * (lv + 1); },
            },
            {
                key: 'military', name: '军事', icon: 'iso_barracks', hex: UITheme.color.danger,
                effect: `出征攻击 +${this.research.military * 3}%（每级 +3%）`,
                costText: lv => `金币 ${this.fmt(6000 * (lv + 1))} · 铁锭 ${3 * (lv + 1)}`,
                afford: lv => this.res.gold >= 6000 * (lv + 1) && (this.materials.iron || 0) >= 3 * (lv + 1),
                pay: lv => { this.res.gold -= 6000 * (lv + 1); this.materials.iron -= 3 * (lv + 1); },
            },
            {
                key: 'logistics', name: '后勤', icon: 'iso_quarry', hex: UITheme.color.cyan,
                effect: `兵力上限 +${this.research.logistics * 200}（每级 +200）`,
                costText: lv => `食物 ${this.fmt(5000 * (lv + 1))} · 石料 ${this.fmt(4000 * (lv + 1))}`,
                afford: lv => this.res.food >= 5000 * (lv + 1) && this.res.stone >= 4000 * (lv + 1),
                pay: lv => { this.res.food -= 5000 * (lv + 1); this.res.stone -= 4000 * (lv + 1); },
            },
        ];
        techs.forEach((t, i) => {
            const lv = this.research[t.key];
            const y = contentTop - 60 - i * 128;
            const row = this.mk('Tech' + t.key, panel, 0, y, rowW, 112);
            this.rect(row, UITheme.color.panelAlt, 220, 14);
            const ico = this.mk('Ico', row, -rowW / 2 + 46, 6, 56, 56);
            this.spr(ico, t.icon, 52, 52);
            this.textNode(row, 'Name', -rowW / 2 + 92, 26, rowW - 200, 28, `${t.name}  Lv.${lv} / 10`, 18, t.hex);
            this.textNode(row, 'Eff', -rowW / 2 + 92, 0, rowW - 200, 22, t.effect, 12, UITheme.color.sub);
            this.textNode(row, 'Cost', -rowW / 2 + 92, -24, rowW - 200, 22, lv >= 10 ? '已满级' : t.costText(lv), 12,
                lv >= 10 ? UITheme.color.gold : UITheme.color.dim);
            const btn = this.mk('Up', row, rowW / 2 - 62, 0, 108, 54);
            const can = lv < 10 && t.afford(lv);
            this.rect(btn, can ? t.hex : UITheme.color.disabled, 245, 12);
            this.lab(btn, lv >= 10 ? '满级' : '升级', 16, can ? '#FFFFFF' : UITheme.color.dim);
            if (can) {
                this.btn(btn, () => {
                    t.pay(lv);
                    this.research[t.key]++;
                    this.power += 200;
                    this.updateRes(); this.updatePower(); this.updateTroopLabel(); this.saveGame();
                    this.log(`${t.name}科技升至 Lv.${this.research[t.key]}，战力 +200`);
                    this.openResearch();
                });
            }
        });
        this.textNode(panel, 'Foot', 0, -panel.getComponent(UITransform).height / 2 + 28, pw - 40, 22,
            '科技为永久本地成长，重置存档后清空', 11, UITheme.color.dim, Label.HorizontalAlign.CENTER);
    }

    // ================= HUD =================
    buildHUD() {
        const vs = this.viewSize();
        this.hudRoot = this.mk('HUD', this.node, 0, 0, vs.width, vs.height);
        // 顶部背景条全宽铺满（含刘海区域），交互内容在 layoutHud 中避让安全区
        this.topBg = this.mk('TopBg', this.hudRoot, 0, 0, vs.width, TOP_STRIP_H);
        this.rect(this.topBg, UITheme.color.bg, 150, 0);
        this.topShade = this.mk('TopStrip', this.hudRoot, 0, 0, vs.width, TOP_STRIP_H);
        const stripW = this.topShade.getComponent(UITransform).width;
        const mkStripIcon = (x: number, icon: 'trophy' | 'gear' | string, label: string, cb: Function) => {
            const b = this.mk('StripBtn', this.topShade, x, 8, 48, 48);
            this.rect(b, UITheme.color.slot, 180, 12);
            const ring = this.mk('Ring', b, 0, 0, 42, 42);
            const rg2 = ring.addComponent(Graphics);
            rg2.strokeColor = new Color().fromHEX(UITheme.color.gold); rg2.lineWidth = 1.5; rg2.strokeColor.a = 150;
            rg2.circle(0, 0, 20); rg2.stroke();
            const ico = this.mk('Ico', b, 0, 0, 34, 34);
            // 顶部图标改用 AI 生成的精致图标
            if (icon === 'trophy') this.spr(ico, 'icon_trophy', 34, 34);
            else if (icon === 'gear') this.spr(ico, 'icon_gear', 34, 34);
            else this.spr(ico, icon, 34, 34);
            this.lab(this.mk('Lb', this.topShade, x, -24, 90, 16), label, 10, UITheme.color.gold);
            this.btn(b, cb);
        };
        mkStripIcon(-stripW / 2 + 52, 'trophy', '英雄榜', () => this.openHeroRank());
        mkStripIcon(stripW / 2 - 52, 'gear', '设置', () => this.openSettings());
        // 顶部不再显示「离线演示/在线」文字（保留 serverStatusLabel 引用为空，更新逻辑自动跳过）
        // 资源栏透明浮在地图上：头像+VIP+战力+资源图标（整组随顶部安全区定位）
        const topBar = this.mk('TopBar', this.hudRoot, 0, 0, Math.min(vs.width - 24, 1160), 180);
        const avX = -topBar.getComponent(UITransform).width / 2 + 60; // 头像贴左
        const av = this.mk('Avatar', topBar, avX, 0, 90, 90);
        this.spr(av, 'lord_avatar', 90, 90);
        const avRing = this.mk('AvRing', topBar, avX, 0, 96, 96);
        const rg = avRing.addComponent(Graphics); rg.strokeColor = new Color().fromHEX(UITheme.color.gold); rg.lineWidth = 3; rg.circle(0, 0, 46); rg.stroke();
        const vip = this.mk('VIP', topBar, avX + 42, -35, 44, 26);
        this.rect(vip, UITheme.color.gold, 255, 8); this.lab(vip, 'V' + this.vip, 15, '#1A2230');
        const nameLb = this.lab(this.mk('LordName', topBar, avX + 108, 24, 210, 28), '织网者', 17, UITheme.color.text);
        nameLb.horizontalAlign = Label.HorizontalAlign.LEFT;
        this.powerLabel = this.lab(this.mk('Power', topBar, avX + 108, -8, 210, 26), '战力 ' + this.power, 15, UITheme.color.gold);
        this.powerLabel.horizontalAlign = Label.HorizontalAlign.LEFT;
        const resW = Math.min(560, Math.max(360, topBar.getComponent(UITransform).width - 480));
        const resBar = this.mk('ResBar', topBar, topBar.getComponent(UITransform).width / 2 - resW / 2 - 12, 0, resW, 88);
        // 半透明胶囊底：主流 SLG 的资源条样式，保证地图上可读
        const resBg = this.mk('ResBg', resBar, 0, 0, resW + 14, 76);
        this.rect(resBg, UITheme.color.panelDeep, 120, 38);
        // 粮木石金等换成图标（精灵），图标与数值上下排列，避免重叠
        const resDefs: [string, string, string, string][] = [
            ['food', 'map_res_food', '#F5C542', 'food'],
            ['wood', 'map_res_wood', '#B8E986', 'wood'],
            ['stone', 'map_res_stone', '#C0C8D0', 'stone'],
            ['gold', 'map_res_gold', '#FFD700', 'gold'],
            ['gem', 'iso_gold', '#7FDBFF', 'gem'],
            ['points', 'iso_gold', '#FF9E5E', 'points'],
        ];
        const cellW = resW / resDefs.length;
        const iconS = 40; // 放大资源图标，便于识别
        resDefs.forEach(([k, iconKey, hex, resKey], i) => {
            const cx = -resW / 2 + cellW * (i + 0.5);
            // 图标（上）
            const ico = this.mk('I' + k, resBar, cx, 18, iconS, iconS);
            this.spr(ico, iconKey, iconS, iconS);
            // 数值（下），带描边感的深色字底提升在地图上的可读性
            const val = this.mk('V' + k, resBar, cx, -20, cellW - 2, 26);
            this.lab(val, this.fmt(this.res[resKey as keyof typeof this.res]), 15, hex);
            this.resLabels[k] = val.getComponent(Label);
        });
        // 右中功能钮（固定，不受安全区影响）
        const sideBtns: [string, string, Function][] = [
            ['btn_bag', '背包', () => this.openModule('bag')],
            ['icon_trophy', '商店', () => this.openShopView()],
            ['btn_activity', '服务', () => Lifecycle.open()],
            ['btn_activity', '活动', () => this.openModule('activity')],
            ['btn_alliance', '联盟', () => this.openModule('alliance')],
            ['btn_task', '任务', () => this.openModule('task')],
            ['btn_task', '战报', () => this.openServerReports()],
            ['btn_task', '短剧', () => this.openStorylet()],
        ];
        const sideX = UiKit.right(56); // 右侧竖排按钮贴右边缘（已含安全区）
        // 整体上提：紧贴资源栏下方（原 vs.height * 0.27 会压到屏幕中部）
        const sideTop = UiKit.top(TOP_STRIP_H + 180);
        const sideBottom = UiKit.bottom(300);
        const sideGap = sideBtns.length > 1
            ? Math.min(96, Math.max(54, (sideTop - sideBottom) / (sideBtns.length - 1)))
            : 0;
        sideBtns.forEach(([icon, name, cb], i) => {
            const b = this.mk('Side' + i, this.hudRoot, sideX, sideTop - i * sideGap, 62, 62);
            // 背景透明：只保留极淡的描边勾勒图标范围，不再绘制深色实心圆底
            const ring = this.mk('Ring', b, 0, 0, 58, 58);
            const rg2 = ring.addComponent(Graphics);
            rg2.strokeColor = new Color().fromHEX(UITheme.color.gold); rg2.lineWidth = 1.5; rg2.strokeColor.a = 90;
            rg2.circle(0, 0, 29); rg2.stroke();
            this.spr(b, icon, 46, 46); this.btn(b, cb);
            const lb = this.lab(this.mk('SideName' + i, b, 0, -41, 76, 18), name, 11, UITheme.color.text);
            lb.overflow = Label.Overflow.SHRINK;
            if (name === '活动') {
                this.activityDot = this.mk('Dot', b, 22, 24, 14, 14);
                this.rect(this.activityDot, '#E2413A', 255, 7);
            }
        });
        // 底部安全区：锤子(图片)+队列/聊天信息条+小地图+切换(图片)+兵力
        const botW = Math.min(vs.width - 24, 1160);
        const botBar = this.mk('BotBar', this.hudRoot, 0, 0, botW, 230);
        const hammer = this.mk('Hammer', botBar, UiKit.left(72), 50, 84, 84);
        this.spr(hammer, 'btn_build', 84, 84);
        this.btn(hammer, () => this.openModule('build'));
        // 任务队列 + 聊天：合并为底部信息条，各占一行（参考主界面样式）
        const infoW = Math.max(280, botW - 300);
        const infoX = -botW / 2 + 130 + infoW / 2;
        // 任务条在上、两行聊天条在下（参考主界面样式：气泡图标 + 两行世界频道消息）
        this.queueNode = this.mk('Queue', botBar, infoX, 86, infoW, 34);
        this.chatNode = this.mk('Chat', botBar, infoX, -12, infoW, 110);
        const mm = this.mk('Minimap', botBar, UiKit.right(82), 50, 130, 130);
        this.rect(mm, UITheme.color.panelDeep, 220, 10);
        this.minimapG = this.mk('MMG', mm, 0, 0, 120, 120).addComponent(Graphics);
        mm.on(Node.EventType.TOUCH_END, (e: EventTouch) => {
            const p = e.getUILocation();
            const box = mm.getComponent(UITransform).getBoundingBoxToWorld();
            const nx = Math.max(0, Math.min(1, (p.x - box.x) / box.width));
            const ny = Math.max(0, Math.min(1, (p.y - box.y) / box.height));
            this.camPos = v2(nx * WORLD_W, ny * WORLD_H);
            this.applyCam(); // 内部统一 clamp，点小地图四角也不会露出黑边
        }, this);
        const sw = this.mk('Switch', botBar, UiKit.right(82), -40, 130, 44);
        this.spr(sw, 'btn_switch', 130, 44);
        this.swLabel = this.lab(sw, '进入主城', 17);
        this.btn(sw, () => this.toggleCity());
        this.troopLabel = this.lab(this.mk('Troop', botBar, UiKit.left(100), 140, 180, 28), '兵力 ' + this.troops, 16, '#FFFFFF');
        // 最底部：全屏横向常驻主菜单（图标 + 小字标签）
        const menuW = vs.width;
        // 背景条全宽铺满（含手势条区域），内容避让安全区
        this.menuBg = this.mk('MenuBg', this.hudRoot, 0, 0, menuW, 100);
        this.rect(this.menuBg, UITheme.color.panelDeep, 238, 0);
        const menuBar = this.mk('MenuBar', this.hudRoot, 0, 0, menuW, 100);
        // 图标 key 均来自已加载的 spriteCache，无需额外资源
        const menuDefs: [string, string, Function][] = [
            ['iso_hall',      '主城', () => { this.closeModule(); if (!this.inCity) this.toggleCity(); }],
            ['lord_avatar',   '统帅', () => this.openCommanderList()],
            ['map_barbarian', '出征', () => this.openMainTab('出征')],
            ['btn_alliance',  '联盟', () => this.openModule('alliance')],
            ['btn_activity',  '赛季', () => this.openMainTab('赛季')],
        ];
        const menuCell = menuW / menuDefs.length;
        this.menuButtons = []; this.menuLabels = []; this.menuIcons = [];
        menuDefs.forEach(([icon, label, cb], i) => {
            const bx = -menuW / 2 + menuCell * (i + 0.5);
            const b = this.mk('Menu' + i, menuBar, bx, 0, Math.min(116, menuCell - 8), 92);
            this.rect(b, UITheme.color.slot, 220, 12);
            // 图标（上方）
            const ico = this.mk('Icon', b, 0, 12, 50, 50);
            this.spr(ico, icon, 50, 50);
            // 文字标签（下方）
            const lb = this.lab(this.mk('Label', b, 0, -30, 108, 22), label, 13, UITheme.color.sub);
            // 选中态金色下划线
            const ind = this.mk('Indicator', b, 0, -43, 42, 4);
            this.rect(ind, UITheme.color.gold, 255, 2);
            ind.active = false;
            this.menuButtons.push(b); this.menuLabels.push(lb); this.menuIcons.push(ico);
            this.btn(b, () => { this.setMenuActive(i); cb(); });
        });
        this.setMenuActive(0);
        this.topBar = topBar; this.botBar = botBar; this.menuBar = menuBar;
        this.pointsLabel = this.resLabels['points'];
        this.layoutHud();
        this.scheduleOnce(() => this.layoutHud(), 0);
        view.on('canvas-resize', this.layoutHud, this);
        this.updateRes();
        this.updateServerStatus();
    }
    /** 活动入口红点：签到 / 每日任务 / 竞技场奖励有可领取项时显示。 */
    private updateActivityDot(): void {
        if (!this.activityDot || !this.activityDot.isValid) return;
        const today = this.todayKey();
        const signReady = this.signDate !== today && this.signDay < 7;
        const dailyReady = this.dailyTasks.some(t => (this.dailyCounts[t.id] || 0) >= t.need && !this.dailyClaimed[t.id]);
        const arenaReady = !this.arenaClaimed && this.arenaRank <= 200;
        this.activityDot.active = signReady || dailyReady || arenaReady;
    }
    private updateServerStatus(): void {
        if (!this.serverStatusLabel || !this.serverStatusLabel.isValid) return;
        if (this.serverArmyId <= 0) {
            this.serverStatusLabel.string = '离线演示';
            this.serverStatusLabel.color = new Color().fromHEX(UITheme.color.dim);
            return;
        }
        const active = this.marches.some(m => m.server && m.serverArmyId === this.serverArmyId);
        this.serverStatusLabel.string = active ? '在线 · 行军中' : '在线 · 服务端结算';
        this.serverStatusLabel.color = new Color().fromHEX(active ? UITheme.color.gold : UITheme.color.green);
    }
    topBar: Node = null; botBar: Node = null; menuBar: Node = null; topShade: Node = null;
    topBg: Node = null; menuBg: Node = null;
    menuButtons: Node[] = []; menuLabels: Label[] = []; menuIcons: Node[] = []; menuActive = 0;
    private setMenuActive(i: number): void {
        this.menuActive = i;
        this.menuButtons.forEach((b, idx) => {
            if (!b || !b.isValid) return;
            const ind = b.getChildByName('Indicator');
            if (ind) ind.active = idx === i;
            if (this.menuLabels[idx] && this.menuLabels[idx].isValid) {
                this.menuLabels[idx].color = new Color().fromHEX(idx === i ? UITheme.color.gold : UITheme.color.sub);
            }
            if (this.menuIcons[idx] && this.menuIcons[idx].isValid) {
                const s = idx === i ? 1.08 : 1;
                this.menuIcons[idx].setScale(s, s, 1);
            }
        });
    }
    serverStatusLabel: Label = null;
    activityDot: Node = null;
    private serverStatusTimer = 0;
    layoutHud() {
        if (!this.topBar || !this.botBar || !this.menuBar) return;
        const size = this.viewSize();
        const safe = safeInsets();
        const MENU_H = 100;
        // 顶部背景条强吸顶：向上多铺 8px 越过物理顶部，并在改尺寸后重绘 Graphics（否则仍按旧高度绘制，顶部会漏出地图缝隙）
        if (this.topBg && this.topBg.isValid) {
            const topH = TOP_STRIP_H + safe.top + 8;
            this.topBg.setPosition(0, size.height / 2 - topH / 2 + 4);
            this.topBg.getComponent(UITransform).setContentSize(new Size(size.width, topH));
            UiKit.rect(this.topBg, UITheme.color.bg, 255, 0);
        }
        if (this.topShade && this.topShade.isValid) {
            this.topShade.setPosition(0, size.height / 2 - safe.top - TOP_STRIP_H / 2);
            this.topShade.getComponent(UITransform).setContentSize(new Size(size.width, TOP_STRIP_H));
        }
        // 资源栏浮在地图上：紧贴顶栏下沿（头像半高约45）
        this.topBar.setPosition(0, size.height / 2 - safe.top - TOP_STRIP_H - 46);
        this.topBar.getComponent(UITransform).setContentSize(new Size(Math.min(size.width - safe.left - safe.right - 16, 1160), 180));
        this.worldRoot?.getComponent(UITransform)?.setContentSize(new Size(size.width, size.height));
        this.cityRoot?.getComponent(UITransform)?.setContentSize(new Size(size.width, size.height));
        this.hudRoot?.getComponent(UITransform)?.setContentSize(new Size(size.width, size.height));
        // 底部背景条同样向下多铺 8px 越过物理底部，改尺寸后重绘
        if (this.menuBg && this.menuBg.isValid) {
            const menuBgH = MENU_H + safe.bottom + 8;
            this.menuBg.setPosition(0, -size.height / 2 + menuBgH / 2 - 4);
            this.menuBg.getComponent(UITransform).setContentSize(new Size(size.width, menuBgH));
            UiKit.rect(this.menuBg, UITheme.color.panelDeep, 238, 0);
        }
        const menuY = -size.height / 2 + safe.bottom + MENU_H / 2;
        this.menuBar.setPosition(0, menuY);
        this.menuBar.getComponent(UITransform).setContentSize(new Size(size.width, MENU_H));
        this.botBar.setPosition(0, menuY + MENU_H / 2 + 116);
        this.botBar.getComponent(UITransform).setContentSize(new Size(Math.min(size.width - safe.left - safe.right - 16, 1160), 230));
        this.applyCam();
    }
    swLabel: Label = null;
    buildFlagMode = false;

    toggleCity() {
        this.inCity = !this.inCity;
        if (this.inCity) this.visitedCity = true;
        this.closeModule();
        this.worldRoot.active = !this.inCity;
        this.cityRoot.active = this.inCity;
        this.swLabel.string = this.inCity ? '返回世界' : '进入主城';
        this.hideSel();
        this.closeBuildingPanel();
        this.log(this.inCity ? '进入主城。点击建筑升级/征兵。' : '返回世界地图。');
        // 进入主城：拉取服务端权威设施与队列（局部刷新，不重建页面）
        if (this.inCity && this.onlineCityId > 0) this.syncCityFromServer();
    }

    // 本地可玩的五个入口：数据只存在本次运行内，不冒充在线活动或联盟服务器。
    modulePanel: Node = null;
    bag = { food: 2, wood: 2, stone: 1, gold: 1 };
    activityClaimed = false;
    visitedCity = false;
    allianceCredits = 0;
    allianceDonations = 0;
    allianceLv = 3;
    allianceMembers = 28;
    allianceTech: Record<string, number> = { gather: 1, attack: 0, build: 0 };
    allianceNotice = '本周目标：拿下关一，铺旗连通圣所。';
    seasonStage = 0;
    seasonClaimed: Record<string, boolean> = {};
    taskClaimed: Record<string, boolean> = {};
    // ===== 新增玩法：竞技场 / 寻宝 / 世界BOSS / 每日试炼 =====
    arenaAttempts = 5; arenaRank = 128; arenaWins = 0; arenaClaimed = false;
    treasureAttempts = 3; treasureLog: string[] = [];
    bossHp = 100000; bossMaxHp = 100000; bossClaimed = false; bossOpen = true;
    trialStage = 0; trialClaimed: Record<number, boolean> = {};
    gameplayTab = 'arena';

    closeModule() {
        if (this.modulePanel) { this.modulePanel.destroy(); this.modulePanel = null; }
    }

    /** 签到奖励（day 为 0 基下标）。 */
    private applySignReward(day: number): void {
        switch (day) {
            case 0: this.res.gem += 100; break;
            case 1: this.res.food += 5000; break;
            case 2: this.res.wood += 5000; break;
            case 3: this.res.stone += 3000; break;
            case 4: this.res.gold += 10000; break;
            case 5: this.materials.iron = (this.materials.iron || 0) + 20; break;
            case 6: this.res.gem += 300; break;
        }
        this.updateRes();
    }
    /**
     * 统一弹窗入口：全屏遮罩 + 自适应面板 + 统一底色/圆角/动画。
     * 返回面板节点（以中心为原点），内容沿用既有逻辑写入即可。
     * 面板尺寸随可见区域收缩，不再写死 570×660。
     */
    openModalPanel(name: string, w = 570, h = 660): Node {
        this.closeModule();
        const vs = this.viewSize();
        const safe = safeBounds();
        const layer = UiKit.node(name + 'Layer', this.hudRoot, 0, 0, vs.width, vs.height);
        this.modulePanel = layer;
        const mask = UiKit.node('Mask', layer, 0, 0, vs.width, vs.height);
        UiKit.rect(mask, UITheme.color.mask, 200);
        UiKit.button(mask, () => this.closeModule());
        // 面板尺寸受安全区约束，避免全面屏刘海/手势条压住标题或底部按钮。
        const pw = Math.min(w, safe.width - 16), ph = Math.min(h, safe.height - 16);
        const panel = UiKit.node(name, layer, 0, 0, pw, ph);
        UiKit.rect(panel, UITheme.color.panel, 248, UITheme.radius.panel);
        const border = UiKit.node('Border', panel, 0, 0, pw, ph);
        const bg = border.addComponent(Graphics);
        bg.strokeColor = new Color().fromHEX(UITheme.color.gold); bg.lineWidth = 2; bg.strokeColor.a = 110;
        bg.roundRect(-pw / 2, -ph / 2, pw, ph, UITheme.radius.panel); bg.stroke();
        UiKit.animateIn(panel);
        return panel;
    }
    moduleAction(name: string, y: number, text: string, cb: () => void, enabled = true) {
        const b = this.mk(name, this.modulePanel, 0, y, 480, 50);
        this.rect(b, enabled ? '#3B6F9C' : '#394650', 245, 10);
        this.lab(b, text, 17, enabled ? '#FFFFFF' : '#AAB9C3');
        if (enabled) this.btn(b, cb);
    }
    openModule(kind: 'bag' | 'activity' | 'alliance' | 'task' | 'build') {
        this.closeModule();
        if (kind === 'alliance') { this.openAlliancePanel(); return; }
        const title = {bag:'背包',activity:'活动',alliance:'联盟',task:'任务',build:'建造'}[kind];
        const panel = this.openModalPanel('ModulePanel', 570, 660);
        this.lab(this.mk('Title', panel, -80, 275, 300, 42), title, 26, '#F5C542');
        const close = this.mk('Close', panel, 245, 275, 50, 45);
        this.rect(close, '#684744', 255, 8); this.lab(close, '×', 28);
        this.btn(close, () => this.closeModule());
        if (kind === 'bag') {
            // 背包已迁移到 openBagView（参考图风格）：网格道具 + 分类标签 + 服务端背包入口
            this.closeModule();
            this.openBagView();
        } else if (kind === 'activity') {
            // 活动中心：竞技场 / 寻宝 / 世界BOSS / 每日试炼 / 签到
            const tabs: [string, string][] = [['arena', '竞技场'], ['treasure', '寻宝'], ['boss', '世界BOSS'], ['trial', '试炼'], ['sign', '签到']];
            const cur = this.gameplayTab || 'arena';
            const tabW = Math.min(106, (panel.getComponent(UITransform).width - 30) / tabs.length);
            const startX = -((tabs.length - 1) * tabW) / 2;
            tabs.forEach(([id, name], i) => {
                const tx = startX + i * tabW;
                const tb = this.mk('GTab' + i, panel, tx, 195, tabW - 6, 46);
                this.rect(tb, cur === id ? UITheme.color.slotActive : UITheme.color.slot, 255, 10);
                this.lab(tb, name, 13, cur === id ? '#FFFFFF' : UITheme.color.sub);
                this.btn(tb, () => { this.gameplayTab = id; this.openModule('activity'); });
            });
            if (cur === 'sign') {
                const rewards = ['宝石 ×100', '食物 ×5000', '木材 ×5000', '石料 ×3000', '金币 ×10000', '铁锭 ×20', '宝石 ×300'];
                const today = this.todayKey();
                const canClaim = this.signDate !== today && this.signDay < 7;
                this.lab(this.mk('SignH', panel, 0, 148, 510, 50),
                    `每日签到 · 已签 ${this.signDay}/7 天\n${canClaim ? '今日可签到，领取第 ' + (this.signDay + 1) + ' 天奖励' : this.signDay >= 7 ? '本轮签到已完成' : '今日已签到，明日再来'}`, 16, UITheme.color.text);
                rewards.forEach((reward, i) => {
                    const col = i % 4, row = Math.floor(i / 4);
                    const bx = -195 + col * 130, by = 78 - row * 118;
                    const claimed = i < this.signDay;
                    const isNext = i === this.signDay && canClaim;
                    const card = this.mk('Sign' + i, panel, bx, by, 118, 104);
                    this.rect(card, isNext ? UITheme.color.slotActive : claimed ? UITheme.color.panelAlt : UITheme.color.panelDeep, 235, 12);
                    this.lab(this.mk('Day', card, 0, 34, 100, 24), `第${i + 1}天`, 13, isNext ? '#FFFFFF' : UITheme.color.sub);
                    this.lab(this.mk('Rw', card, 0, 2, 108, 42), reward, 12, claimed ? UITheme.color.dim : UITheme.color.gold);
                    this.lab(this.mk('St', card, 0, -32, 100, 22), claimed ? '已领取' : isNext ? '可领取' : '未开始', 11,
                        claimed ? UITheme.color.dim : isNext ? '#FFFFFF' : UITheme.color.dim);
                });
                this.moduleAction('Sign', -175, canClaim ? `签到领取第 ${this.signDay + 1} 天奖励` : this.signDay >= 7 ? '本轮已签满' : '今日已签到', () => {
                    if (!canClaim) return;
                    this.applySignReward(this.signDay);
                    this.signDay = Math.min(7, this.signDay + 1);
                    this.signDate = today;
                    this.addPoints(30, '签到'); this.updateRes(); this.saveGame();
                    this.log(`签到成功：第 ${this.signDay} 天奖励已领取`);
                    this.openModule('activity');
                }, canClaim);
            } else if (cur === 'arena') {
                this.lab(this.mk('AH', panel, 0, 150, 510, 60),
                    `竞技场 · 排名 #${this.arenaRank}   胜场 ${this.arenaWins}\n剩余挑战 ${this.arenaAttempts}/5`, 17);
                this.moduleAction('Arena', 80, this.arenaAttempts > 0 ? '发起挑战（消耗 1 次）' : '今日次数已用完', () => {
                    if (this.arenaAttempts <= 0) return;
                    this.arenaAttempts--;
                    const win = Math.random() > 0.4;
                    if (win) { this.arenaWins++; this.arenaRank = Math.max(1, this.arenaRank - 3); this.res.gem += 20; this.addPoints(80, '竞技场'); this.log('竞技场胜利！排名上升，宝石 +20'); }
                    else { this.arenaRank = Math.min(999, this.arenaRank + 1); this.log('竞技场惜败，排名微降'); }
                    this.updateRes(); this.openModule('activity');
                }, this.arenaAttempts > 0);
                this.moduleAction('ArenaRank', -10, `领取排名奖励（#${this.arenaRank}）`, () => {
                    if (this.arenaClaimed) return;
                    this.arenaClaimed = true;
                    const gem = this.arenaRank <= 50 ? 300 : this.arenaRank <= 200 ? 150 : 60;
                    this.res.gem += gem; this.updateRes(); this.log(`排名奖励：宝石 +${gem}`); this.openModule('activity');
                }, !this.arenaClaimed);
            } else if (cur === 'treasure') {
                this.lab(this.mk('TH', panel, 0, 150, 510, 60),
                    `寻宝探秘 · 剩余次数 ${this.treasureAttempts}/3\n消耗 10000 金币，随机获得资源/券/材料`, 17);
                this.moduleAction('Treasure', 80, this.treasureAttempts > 0 ? (this.res.gold >= 10000 ? '开启寻宝（10000 金币）' : '金币不足 10000') : '今日次数已用完', () => {
                    if (this.treasureAttempts <= 0 || this.res.gold < 10000) return;
                    this.treasureAttempts--; this.res.gold -= 10000;
                    const roll = Math.random();
                    let msg = '';
                    if (roll < 0.4) { this.res.gold += 20000; msg = '金币 +20000'; }
                    else if (roll < 0.7) { this.bag.gold++; this.gachaPity = Math.min(9, this.gachaPity + 1); msg = '招募券 ×1'; }
                    else if (roll < 0.9) { this.materials.crystal += 5; msg = '晶簇 ×5'; }
                    else { this.materials.iron += 10; msg = '铁锭 ×10'; }
                    this.treasureLog.unshift(msg); this.treasureLog = this.treasureLog.slice(0, 3);
                    this.log(`寻宝获得：${msg}`); this.updateRes(); this.openModule('activity');
                }, this.treasureAttempts > 0 && this.res.gold >= 10000);
                this.lab(this.mk('TLog', panel, 0, -20, 510, 90),
                    '最近寻宝：\n' + (this.treasureLog.length ? this.treasureLog.join('　') : '暂无记录'), 15, '#9FC3D6');
            } else if (cur === 'boss') {
                const pct = Math.round(this.bossHp / this.bossMaxHp * 100);
                this.lab(this.mk('BH', panel, 0, 150, 510, 70),
                    `世界BOSS·黑曜巨像\n血量 ${this.bossHp}/${this.bossMaxHp}（${pct}%）`, 17);
                this.moduleAction('BossHit', 80, '发起进攻（造成 8000~15000 伤害）', () => {
                    if (this.bossHp <= 0) return;
                    const dmg = 8000 + Math.floor(Math.random() * 7000);
                    this.bossHp = Math.max(0, this.bossHp - dmg);
                    this.res.gold += Math.floor(dmg / 100);
                    this.log(`对BOSS造成 ${dmg} 伤害，金币 +${Math.floor(dmg / 100)}`);
                    this.updateRes(); this.openModule('activity');
                }, this.bossHp > 0);
                this.moduleAction('BossClaim', -10, this.bossHp <= 0 ? (this.bossClaimed ? '奖励已领取' : '领取击杀奖励（宝石 ×500）') : 'BOSS 未击杀', () => {
                    if (this.bossHp > 0 || this.bossClaimed) return;
                    this.bossClaimed = true; this.res.gem += 500; this.addPoints(1000, '世界BOSS');
                    this.updateRes(); this.log('世界BOSS击杀奖励：宝石 +500'); this.openModule('activity');
                }, this.bossHp <= 0 && !this.bossClaimed);
            } else {
                const trials = ['采集试炼：采集 3 次资源', '征战试炼：击败 2 个野蛮人', '守护试炼：治疗 500 伤兵'];
                this.lab(this.mk('TrH', panel, 0, 150, 510, 50), `每日试炼 · 当前进度 ${this.trialStage}/3`, 17);
                trials.forEach((t, i) => {
                    const done = i < this.trialStage;
                    const claimed = this.trialClaimed[i];
                    this.moduleAction('Trial' + i, 90 - i * 78,
                        `${done ? '✓' : '▶'} ${t}   ${claimed ? '已领取' : done ? '领取 50 宝石' : '未完成'}`,
                        () => {
                            if (!done || claimed) return;
                            this.trialClaimed[i] = true; this.res.gem += 50; this.updateRes();
                            this.log(`试炼奖励：宝石 +50`); this.openModule('activity');
                        }, done && !claimed);
                });
                this.moduleAction('TrialNext', -200, '完成下一项试炼（演示推进）', () => {
                    if (this.trialStage < 3) { this.trialStage++; this.log(`试炼推进至 ${this.trialStage}/3`); this.openModule('activity'); }
                }, this.trialStage < 3);
            }
            // 限时活动保留原有演示领奖
            this.moduleAction('Claim', -265, this.activityClaimed ? '限时奖励已领取' : '限时活动：领 100 宝石 + 200 积分', () => {
                if (this.activityClaimed || this.res.food < 50000) return;
                this.activityClaimed = true; this.res.gem += 100; this.addPoints(200, '活动'); this.updateRes();
                this.log('活动奖励：宝石 +100，积分 +200'); this.openModule('activity');
            }, this.res.food >= 50000 && !this.activityClaimed);
        } else if (kind === 'task') {
            // 任务分页：成长 / 每日 / 主线
            const tabs: [string, string][] = [['grow', '成长'], ['daily', '每日'], ['main', '主线']];
            const curTab = (this.taskTab || 'grow');
            this.lab(this.mk('TabH', panel, 0, 228, 510, 34), '— 任务 —', 15, '#8FB0B8');
            tabs.forEach(([id, name], i) => {
                const tx = -160 + i * 160;
                const tb = this.mk('Tab' + i, panel, tx, 195, 140, 48);
                this.rect(tb, curTab === id ? '#2E6FD8' : '#22344A', 255, 10);
                this.lab(tb, name, 16, curTab === id ? '#FFFFFF' : '#8FB0B8');
                this.btn(tb, () => { this.taskTab = id; this.openModule('task'); });
            });
            if (curTab === 'grow') {
                const tasks = [
                    { id: 'power', label: '战力达到 12500', done: this.power >= 12500, reward: 50 },
                    { id: 'city', label: '进入主城', done: this.visitedCity, reward: 30 },
                    { id: 'flag', label: '建造一面旗帜', done: this.flags.length > 0, reward: 80 },
                    { id: 'points', label: '获得 500 积分', done: this.points >= 500, reward: 120 },
                ];
                this.lab(this.mk('Hint', panel, 0, 150, 510, 30), '成长任务 · 奖励为本地模拟宝石+积分', 15);
                tasks.forEach((t, i) => this.moduleAction('Task' + i, 95 - i * 80,
                    `${t.label}   ${this.taskClaimed[t.id] ? '已领取' : t.done ? '领取 ' + t.reward : '进行中'}`,
                    () => { if (!t.done || this.taskClaimed[t.id]) return;
                        this.taskClaimed[t.id] = true; this.res.gem += t.reward; this.addPoints(Math.floor(t.reward * 1.5), '任务'); this.updateRes();
                        this.log(`任务奖励：宝石 +${t.reward}，积分 +${Math.floor(t.reward*1.5)}`); this.openModule('task');
                    }, t.done && !this.taskClaimed[t.id]));
            } else if (curTab === 'daily') {
                this.lab(this.mk('Hint', panel, 0, 150, 510, 30), '每日任务 · 每日刷新（本地演示）', 15);
                this.dailyTasks.forEach((t, i) => {
                    const cnt = Math.min(this.dailyCounts[t.id] || 0, t.need);
                    const done = cnt >= t.need;
                    this.moduleAction('Daily' + i, 95 - i * 80,
                        `${t.label}  ${cnt}/${t.need}   ${this.dailyClaimed[t.id] ? '已领取' : done ? '领取 ' + t.reward : '进行中'}`,
                        () => { if (!done || this.dailyClaimed[t.id]) return;
                            this.dailyClaimed[t.id] = true; this.res.gem += t.reward; this.addPoints(Math.floor(t.reward * 1.2), '任务'); this.updateRes();
                            this.log(`每日奖励：宝石 +${t.reward}`); this.openModule('task');
                        }, done && !this.dailyClaimed[t.id]);
                });
                this.moduleAction('Reset', -240, '重置每日任务（演示）', () => {
                    this.dailyCounts = {}; this.dailyClaimed = {};
                    this.log('每日任务已重置。'); this.openModule('task');
                });
            } else {
                // 主线 tab：内嵌章节进度
                const ch = this.mainChapters[this.mainChapter - 1];
                if (!ch) {
                    this.lab(this.mk('Done', panel, 0, 60, 500, 50), '主线已全部完成！', 20, '#5CD97A');
                } else {
                    this.lab(this.mk('MTitle', panel, 0, 150, 510, 32), ch.name, 18, '#F5C542');
                    ch.steps.forEach((s, i) => {
                        const cur = i === this.mainStep;
                        const done = i < this.mainStep;
                        const cnt = done ? s.need : (this.mainCounts[s.type] || 0);
                        this.moduleAction('MT' + i, 100 - i * 62,
                            `${done ? '✓' : (cur ? '▶ ' : '')}${s.label} ${Math.min(cnt, s.need)}/${s.need}`,
                            () => this.openMainTask(), done || cur);
                    });
                }
                this.moduleAction('MainGo', -250, '主线详情 / 前往目标', () => this.openMainTask());
            }
        } else {
            const options = this.cityBuildings.slice(0, 5);
            this.lab(this.mk('Hint', panel, 0, 230, 510, 32), '选择建筑进入主城升级 · 世界地图可建旗帜', 16);
            options.forEach((b,i) => this.moduleAction('Build'+i, 155-i*80,
                `${['主城','农田','伐木场','采石场','金矿'][i]} Lv.${b.level} · 前往`, () => {
                    this.closeModule(); if (!this.inCity) this.toggleCity(); this.openBuilding(b);
                }));
            this.moduleAction('WorldFlag', -265, '建造联盟旗帜', () => {
                this.closeModule(); if (this.inCity) this.toggleCity();
                this.buildFlagMode = true; this.log('点击地图空地放置联盟旗帜');
            });
        }
    }
    openUnion() { this.openModule('alliance'); }

    // ================= 当前服英雄榜 / 设置 =================
    /** 弹窗统一头部：标题、可选副标题、金色强调条和关闭按钮，返回内容区顶部 y。 */
    private panelHeader(panel: Node, title: string, subtitle = ''): number {
        const ut = panel.getComponent(UITransform);
        const w = ut.width, h = ut.height, top = h / 2;
        const barH = subtitle ? 64 : 54;
        const bar = this.mk('Header', panel, 0, top - barH / 2 - 8, w - 20, barH);
        this.rect(bar, UITheme.color.panelDeep, 238, 14);
        const accent = this.mk('Accent', panel, -w / 2 + 26, top - barH / 2 - 8, 6, barH - 20);
        this.rect(accent, UITheme.color.gold, 255, 3);
        const tl = this.lab(this.mk('HT', panel, -w / 2 + 44, top - (subtitle ? 26 : 27), w - 130, 30), title, 23, UITheme.color.gold);
        tl.horizontalAlign = Label.HorizontalAlign.LEFT;
        if (subtitle) {
            const sl = this.lab(this.mk('HS', panel, -w / 2 + 44, top - 50, w - 130, 22), subtitle, 12, UITheme.color.dim);
            sl.horizontalAlign = Label.HorizontalAlign.LEFT;
            sl.overflow = Label.Overflow.SHRINK;
        }
        const close = this.mk('Close', panel, w / 2 - 38, top - barH / 2 - 8, 48, 40);
        this.rect(close, UITheme.color.close, 255, 10);
        this.lab(close, '×', 26);
        this.btn(close, () => this.closeModule());
        return top - barH - 20;
    }

    private textNode(parent: Node, name: string, x: number, y: number, w: number, h: number,
                     text: string, fs: number, color: string,
                     align: Label.HorizontalAlign = Label.HorizontalAlign.LEFT): Label {
        const l = this.lab(this.mk(name, parent, x, y, w, h), text, fs, color);
        l.horizontalAlign = align;
        l.overflow = Label.Overflow.SHRINK;
        return l;
    }

    openHeroRank() {
        if (this.rankLoading) return;
        this.rankLoading = true;
        const panel = this.openModalPanel('HeroRankPanel', 620, 740);
        const contentTop = this.panelHeader(panel, '本服英雄榜', '按武将战力排名 · 每名玩家仅展示最强武将');
        const pw = panel.getComponent(UITransform).width;
        const status = this.textNode(panel, 'Status', 0, contentTop - 18, pw - 60, 26, '正在读取当前服数据…', 13,
            UITheme.color.cyan, Label.HorizontalAlign.CENTER);
        const listRoot = this.mk('RankList', panel, 0, 0, pw - 20, contentTop - 60);
        const render = (entries: HeroRankEntry[], offline: boolean) => {
            if (!panel || !panel.isValid || !status || !status.isValid) return;
            status.string = offline ? '服务端未连接，展示本机阵容' : `共 ${entries.length} 名武将 · 实时数据`;
            status.color = new Color().fromHEX(offline ? UITheme.color.dim : UITheme.color.cyan);
            listRoot.removeAllChildren();
            if (!entries.length) {
                this.textNode(listRoot, 'Empty', 0, 40, pw - 80, 40, '榜单暂时没有数据', 15,
                    UITheme.color.dim, Label.HorizontalAlign.CENTER);
                return;
            }
            const rowW = pw - 48;
            entries.slice(0, 10).forEach((e, i) => {
                const y = contentTop - 76 - i * 54;
                const row = this.mk('Rank' + i, listRoot, 0, y, rowW, 48);
                this.rect(row, i % 2 === 0 ? UITheme.color.panelAlt : UITheme.color.panelDeep, 220, 10);
                const medal = i === 0 ? '#E8C45A' : i === 1 ? '#C9D3DC' : i === 2 ? '#C58A4A' : UITheme.color.dim;
                const badge = this.mk('No', row, -rowW / 2 + 30, 0, 34, 34);
                this.rect(badge, i < 3 ? medal : UITheme.color.slot, 235, 17);
                this.lab(badge, '' + (e.rank || i + 1), i < 3 ? 16 : 14, i < 3 ? '#2A2114' : UITheme.color.sub);
                const av = this.mk('Av', row, -rowW / 2 + 76, 0, 36, 36);
                const ag = av.addComponent(Graphics);
                const hue = ['#8A4B3A', '#3F5F7A', '#5B7040', '#6B5A86'][i % 4];
                ag.fillColor = new Color().fromHEX(hue); ag.circle(0, 0, 17); ag.fill();
                ag.strokeColor = new Color().fromHEX(i < 3 ? medal : UITheme.color.slot); ag.lineWidth = 2; ag.circle(0, 0, 17); ag.stroke();
                this.lab(av, (e.playerName || '侠').slice(0, 1), 16, '#F5EFE0');
                this.textNode(row, 'Player', -rowW / 2 + 102, 8, rowW * 0.46, 24,
                    e.playerName || '匿名玩家', 15, UITheme.color.text);
                const heroName = e.name || `武将 ${e.cfgId}`;
                const stars = '★'.repeat(Math.max(0, Math.min(5, e.star || 0)));
                this.textNode(row, 'Hero', -rowW / 2 + 102, -12, rowW * 0.5, 20,
                    `${heroName}  Lv.${e.level}  ${stars}`, 12, UITheme.color.sub);
                this.textNode(row, 'Power', rowW / 2 - 20 - 130, 0, 130, 26,
                    '战力 ' + this.fmt(e.power), 14, UITheme.color.gold, Label.HorizontalAlign.RIGHT);
            });
        };
        this.generalProxy.request(20).then(result => {
            if (result.code === 0 && result.msg) {
                render(result.msg.list || [], false);
            } else {
                render(this.localHeroRank(), true);
            }
        }).catch(() => render(this.localHeroRank(), true))
          .then(() => { this.rankLoading = false; });
    }

    /** 服务端不可用时的本机阵容，明确标注为离线数据，不冒充当前服。 */
    private localHeroRank(): HeroRankEntry[] {
        return this.generals.slice().sort((a, b) => b.power - a.power).map((g, i) => ({
            rank: i + 1, playerName: '本机·统帅', cfgId: i, name: g.name,
            level: g.lv, star: g.star, starLv: 0, power: g.power,
        }));
    }

    openSettings() {
        const panel = this.openModalPanel('SettingsPanel', 620, 740);
        const contentTop = this.panelHeader(panel, '设置', '声音、触感与剧情播放偏好 · 仅保存在本设备');
        const pw = panel.getComponent(UITransform).width;
        const left = -pw / 2 + 34;
        const rowW = pw - 68;
        const d = GameSettings.data;
        const refresh = () => { GameSettings.apply(); };

        // ---------- 声音 ----------
        UiKit.sectionTitle(panel, '声音', left + 8, contentTop - 18, rowW - 16);
        const soundRow = (y: number, label: string, on: boolean, vol: number,
                           onToggle: (v: boolean) => void, onVol: (v: number) => void) => {
            const row = this.mk('Set' + label, panel, 0, y, rowW, 78);
            this.rect(row, UITheme.color.panelAlt, 210, 12);
            this.textNode(row, 'L', -rowW / 2 + 20, 20, rowW - 140, 26, label, 16, UITheme.color.text);
            const state = { on, vol };
            const pct = this.textNode(row, 'P', rowW / 2 - 150, 20, 60, 24,
                Math.round((on ? vol : 0) * 100) + '%', 13, on ? UITheme.color.gold : UITheme.color.dim,
                Label.HorizontalAlign.RIGHT);
            const sync = () => { pct.string = Math.round((state.on ? state.vol : 0) * 100) + '%'; };
            UiKit.toggle(row, 'T', rowW / 2 - 40, 20, 62, 32, on, v => {
                state.on = v; onToggle(v); refresh(); sync();
            });
            UiKit.slider(row, 'S', -18, -20, rowW - 70, 30, vol, v => {
                state.vol = v; onVol(v); refresh(); sync();
            });
        };
        soundRow(contentTop - 68, '背景音乐', d.musicOn, d.musicVolume,
            v => { d.musicOn = v; }, v => { d.musicVolume = v; });
        soundRow(contentTop - 152, '游戏音效', d.sfxOn, d.sfxVolume,
            v => { d.sfxOn = v; }, v => { d.sfxVolume = v; });

        // ---------- 体验 ----------
        UiKit.sectionTitle(panel, '体验', left + 8, contentTop - 214, rowW - 16);
        const toggleRow = (y: number, label: string, desc: string, value: boolean, cb: (v: boolean) => void) => {
            const row = this.mk('Exp' + label, panel, 0, y, rowW, 62);
            this.rect(row, UITheme.color.panelAlt, 210, 12);
            this.textNode(row, 'L', -rowW / 2 + 20, 10, rowW - 150, 24, label, 15, UITheme.color.text);
            this.textNode(row, 'D', -rowW / 2 + 20, -12, rowW - 150, 20, desc, 11, UITheme.color.dim);
            UiKit.toggle(row, 'T', rowW / 2 - 40, 0, 62, 32, value, v => { cb(v); refresh(); });
        };
        toggleRow(contentTop - 262, '震动反馈', '出征、战斗结果时轻微震动', d.vibration, v => { d.vibration = v; });
        toggleRow(contentTop - 330, '自动播放剧情', '启动时自动播放开场短剧', d.autoDrama, v => { d.autoDrama = v; });

        // ---------- 存档 ----------
        UiKit.sectionTitle(panel, '存档', left + 8, contentTop - 392, rowW - 16);
        let armed = false;
        const clearBtn = this.mk('ClearSave', panel, 0, contentTop - 434, rowW, 50);
        this.rect(clearBtn, UITheme.color.close, 235, 10);
        const clearLabel = this.lab(clearBtn, '清理本地演示存档', 15, UITheme.color.text);
        this.btn(clearBtn, () => {
            if (!armed) {
                armed = true;
                clearLabel.string = '再次点击确认清理（服务端数据不受影响）';
                this.scheduleOnce(() => { armed = false; if (clearLabel.isValid) clearLabel.string = '清理本地演示存档'; }, 3);
                return;
            }
            try {
                sys.localStorage.removeItem(this.saveKey);
                sys.localStorage.removeItem('rok_guide_version_v1');
            } catch (e) {}
            this.log('本地演示存档已清理，服务端数据未改动。');
            this.closeModule();
        });

        this.textNode(panel, 'Foot', 0, -panel.getComponent(UITransform).height / 2 + 24, pw - 40, 22,
            this.serverArmyId > 0 ? '当前：服务端权威模式' : '当前：离线演示模式', 11, UITheme.color.dim,
            Label.HorizontalAlign.CENTER);
    }


    /** 价格排行榜：按当前单价从高到低展示六种资源（红涨绿跌，符合国内习惯） */
    openPriceRank() {
        this.closeModule();
        const panel = this.openModalPanel('PriceRankPanel', 600, 700);
        this.lab(this.mk('Title', panel, -70, 290, 340, 44), '价格排行榜', 26, '#F5C542');
        const close = this.mk('Close', panel, 250, 290, 50, 45);
        this.rect(close, '#684744', 255, 8); this.lab(close, '×', 28);
        this.btn(close, () => this.closeModule());
        this.lab(this.mk('Hint', panel, 0, 240, 520, 30), '交易行实时单价 · 每 30 秒随行市波动', 14, '#9FC3D6');
        const defs: [string, string, string][] = [
            ['food', '粮食', '#F5C542'], ['wood', '木材', '#B8E986'], ['stone', '石料', '#C0C8D0'],
            ['gold', '金币', '#FFD700'], ['gem', '宝石', '#7FDBFF'], ['points', '积分', '#FF9E5E'],
        ];
        const sorted = defs.slice().sort((a, b) => this.marketPrices[b[0]] - this.marketPrices[a[0]]);
        sorted.forEach(([k, name, hex], i) => {
            const y = 185 - i * 72;
            const row = this.mk('RankRow' + i, panel, 0, y, 520, 62);
            this.rect(row, i % 2 === 0 ? '#1A2230' : '#152638', 235, 10);
            this.lab(this.mk('No', row, -230, 0, 46, 34), '' + (i + 1), 22, i < 3 ? '#F5C542' : '#9FC3D6');
            const ico = this.mk('Ico', row, -170, 0, 30, 30);
            this.spr(ico, k === 'food' ? 'map_res_food' : k === 'wood' ? 'map_res_wood' : k === 'stone' ? 'map_res_stone' : 'iso_gold', 30, 30);
            this.lab(this.mk('Nm', row, -105, 0, 120, 34), name, 17, hex);
            this.lab(this.mk('P', row, 30, 0, 150, 34), '单价 ' + this.marketPrices[k].toFixed(1), 17, '#FFFFFF');
            const tr = this.marketTrend[k] || 0;
            this.lab(this.mk('Tr', row, 190, 0, 110, 34), (tr >= 0 ? '▲ ' : '▼ ') + Math.abs(tr).toFixed(1) + '%',
                15, tr >= 0 ? '#FF5B5B' : '#5CD97A');
        });
        this.lab(this.mk('Tip', panel, 0, -250, 520, 28), '价格可在「价格设置」中调整，作为本地展示参考', 14, '#8FB0B8');
        this.scheduleOnce(() => {
            this.marketTrend = { food: 3.2, wood: -1.5, stone: 0.8, gold: 5.6, gem: -2.4, points: 0 };
        }, 0);
    }

    /** 价格设置：增减各资源单价，实时写回交易行 */
    openPriceSetting() {
        this.closeModule();
        const panel = this.openModalPanel('PriceSetPanel', 600, 700);
        this.lab(this.mk('Title', panel, -70, 290, 340, 44), '价格设置', 26, '#F5C542');
        const close = this.mk('Close', panel, 250, 290, 50, 45);
        this.rect(close, '#684744', 255, 8); this.lab(close, '×', 28);
        this.btn(close, () => this.closeModule());
        this.lab(this.mk('Hint', panel, 0, 240, 520, 30), '点击 − / ＋ 调整单价（步长 1）', 14, '#9FC3D6');
        const defs: [string, string][] = [
            ['food', '粮食'], ['wood', '木材'], ['stone', '石料'],
            ['gold', '金币'], ['gem', '宝石'], ['points', '积分'],
        ];
        defs.forEach(([k, name], i) => {
            const y = 180 - i * 78;
            const row = this.mk('PRow' + i, panel, 0, y, 520, 64);
            this.rect(row, '#152638', 235, 10);
            this.lab(this.mk('PN', row, -205, 0, 90, 34), name, 17, '#EAF6F6');
            const minus = this.mk('PM', row, -95, 0, 54, 48);
            this.rect(minus, '#3B6F9C', 245, 10); this.lab(minus, '−', 26);
            this.btn(minus, () => { this.marketPrices[k] = Math.max(1, this.marketPrices[k] - 1); this.openPriceSetting(); });
            this.lab(this.mk('PV', row, 0, 0, 120, 40), this.marketPrices[k].toFixed(1), 22, '#F5C542');
            const plus = this.mk('PP', row, 95, 0, 54, 48);
            this.rect(plus, '#3B6F9C', 245, 10); this.lab(plus, '＋', 26);
            this.btn(plus, () => { this.marketPrices[k] = Math.min(9999, this.marketPrices[k] + 1); this.openPriceSetting(); });
        });
        this.lab(this.mk('Tip', panel, 0, -255, 520, 28), '设置后可在「价格排行榜」查看排序', 14, '#8FB0B8');
    }

    // ================= 积分系统（万国觉醒风格） =================
    addPoints(n: number, why = '') {
        this.points += n; this.res.points = this.points;
        if (this.pointsLabel) this.pointsLabel.string = this.fmt(this.points);
        if (why) this.log(`${why} 积分 +${n}`);
    }
    openPointsShop() {
        this.closeModule();
        const panel = this.openModalPanel('ModulePanel', 570, 660);
        this.lab(this.mk('Title', panel, -70, 275, 300, 42), '积分商店', 26, '#F5C542');
        this.lab(this.mk('Pt', panel, 190, 275, 120, 32), '积分 ' + this.fmt(this.points), 16, '#FF9E5E');
        const close = this.mk('Close', panel, 245, 275, 50, 45);
        this.rect(close, '#684744', 255, 8); this.lab(close, '×', 28);
        this.btn(close, () => this.closeModule());
        this.lab(this.mk('Hint', panel, 0, 225, 510, 34), '用积分兑换资源与道具 · 积分来自战斗/任务/采集', 15);
        this.pointsShop.forEach((it, i) => {
            const col = i % 2, row = Math.floor(i / 2);
            const bx = -130 + col * 260, by = 130 - row * 150;
            this.moduleAction('PS' + i, 0, '', () => {}, false);
            // 独立商品卡
            const card = this.mk('PSc' + i, panel, bx, by, 230, 130);
            this.rect(card, '#22344A', 245, 12);
            this.lab(this.mk('PSn' + i, card, 0, 38, 210, 28), it.name, 15, '#FFFFFF');
            const afford = this.points >= it.cost;
            const buy = this.mk('PSb' + i, card, 0, -28, 180, 44);
            this.rect(buy, afford ? '#2E6FD8' : '#3A4658', 255, 10);
            this.lab(buy, `${it.cost} 积分`, 16, afford ? '#FFFFFF' : '#8FB0B8');
            this.btn(buy, () => {
                if (this.points < it.cost) { this.log('积分不足。'); return; }
                this.points -= it.cost; this.res.points = this.points;
                if (this.pointsLabel) this.pointsLabel.string = this.fmt(this.points);
                if (it.kind === 'food' || it.kind === 'wood' || it.kind === 'gold' || it.kind === 'gem') {
                    this.res[it.kind] += it.val; this.updateRes();
                } else if (it.kind === 'mat_iron') {
                    this.materials.iron = (this.materials.iron || 0) + it.val;
                } else if (it.kind === 'speed') {
                    this.speedups = (this.speedups || 0) + it.val;
                }
                this.log(`兑换成功：${it.name}`);
                this.openPointsShop();
            });
        });
        this.lab(this.mk('Foot', panel, 0, -250, 510, 30), `材料：铁锭 ${this.materials.iron || 0} · 加速 ${this.speedups || 0}`, 14, '#8FB0B8');
    }

    // ================= 抽奖系统（英雄招募，万国觉醒风格） =================
    gachaResultPanel: Node = null;
    openGacha() {
        this.closeModule();
        const panel = this.openModalPanel('ModulePanel', 570, 660);
        this.lab(this.mk('Title', panel, -80, 275, 300, 42), '英雄招募', 26, '#F5C542');
        this.lab(this.mk('Gem', panel, 200, 275, 130, 32), '宝石 ' + this.fmt(this.res.gem), 16, '#7FDBFF');
        const close = this.mk('Close', panel, 245, 275, 50, 45);
        this.rect(close, '#684744', 255, 8); this.lab(close, '×', 28);
        this.btn(close, () => this.closeModule());
        this.lab(this.mk('Hint', panel, 0, 220, 510, 70),
            `招募武将增强阵容 · 已招募 ${this.gachaCount} 次\n保底：每 10 抽必得武将（当前 ${this.gachaPity}/10）`, 16, '#B8C4D0');
        // 单抽 / 十连
        const b1 = this.mk('G1', panel, -115, 120, 200, 74);
        this.rect(b1, this.res.gem >= 200 ? '#2E6FD8' : '#3A4658', 255, 12);
        this.lab(b1, '单抽 200💎', 18, this.res.gem >= 200 ? '#FFFFFF' : '#8FB0B8');
        this.btn(b1, () => this.doGacha(1));
        const b10 = this.mk('G10', panel, 115, 120, 200, 74);
        this.rect(b10, this.res.gem >= 1800 ? '#B8860B' : '#3A4658', 255, 12);
        this.lab(b10, '十连 1800💎', 18, this.res.gem >= 1800 ? '#FFFFFF' : '#8FB0B8');
        this.btn(b10, () => this.doGacha(10));
        // 碎片一览
        this.lab(this.mk('SH', panel, 0, 60, 510, 30), '— 武将碎片（升级/升星用） —', 15, '#8FB0B8');
        this.generals.forEach((g, i) => {
            const col = i % 2, row = Math.floor(i / 2);
            const cx = -130 + col * 260, cy = 15 - row * 62;
            const card = this.mk('GC' + i, panel, cx, cy, 230, 52);
            this.rect(card, '#22344A', 245, 10);
            const ag = card.addComponent(Graphics);
            ag.fillColor = new Color().fromHEX(g.hex); ag.circle(-88, 0, 20); ag.fill();
            this.lab(this.mk('GN' + i, card, -30, 10, 200, 24), g.name, 14, '#FFFFFF');
            this.lab(this.mk('GS' + i, card, -30, -14, 200, 20), `碎片 ${this.heroShards[g.id] || 0} · Lv${g.lv}`, 12, '#9FC3D6');
        });
        this.moduleAction('Hero', -215, '统帅选择（立绘/属性）', () => this.openCommanderSelect());
    }
    doGacha(times: number) {
        const cost = times === 10 ? 1800 : 200;
        if (this.res.gem < cost) { this.log(`宝石不足，需要 ${cost}。`); this.floatText(12000, 12000, '宝石不足', '#E85C5C'); return; }
        this.res.gem -= cost; this.updateRes();
        const results: { text: string; rarity: string }[] = [];
        let gotHero = false;
        for (let i = 0; i < times; i++) {
            const r = this.rollGacha();
            results.push(r);
            if (r.hero) gotHero = true;
        }
        this.gachaCount += times;
        this.dailyCounts['d_gacha'] = (this.dailyCounts['d_gacha'] || 0) + times;
        this.saveGame();
        this.log(`招募${times}连：${gotHero ? '获得武将!' : '未出武将'}`);
        this.showGachaResult(results, times);
    }
    rollGacha(): { text: string; hero?: boolean; rarity: string } {
        // 保底：每10抽必出武将
        if (Math.random() < 0.12 || this.gachaPity >= 9) {
            this.gachaPity = 0;
            // 优先抽未解锁统帅（按人物进度逐步获得），全解锁后随机给碎片
            const locked = this.generals.filter(x => !x.unlocked);
            const g = locked.length ? locked[Math.floor(Math.random() * locked.length)]
                : this.generals[Math.floor(Math.random() * this.generals.length)];
            const isNew = !g.unlocked;
            if (isNew) g.unlocked = true;
            this.heroShards[g.id] = (this.heroShards[g.id] || 0) + 10;
            this.power += 120; this.updatePower();
            return { text: isNew ? `★新统帅 ${g.name} 已解锁！（碎片+10）` : `武将 ${g.name} ★${g.star}（碎片+10）`, hero: true, rarity: '金' };
        } else {
            this.gachaPity++;
            const r2 = Math.random();
            if (r2 < 0.35) {
                const t = ['food', 'wood', 'stone', 'gold'][Math.floor(Math.random() * 4)];
                const amt = [5000, 5000, 3000, 3000][['food', 'wood', 'stone', 'gold'].indexOf(t)];
                this.res[t] += amt; this.updateRes();
                return { text: `${ { food: '食物', wood: '木材', stone: '石料', gold: '金币' }[t] } +${amt}`, rarity: '蓝' };
            } else if (r2 < 0.7) {
                const g = this.generals[Math.floor(Math.random() * this.generals.length)];
                const s = 3 + Math.floor(Math.random() * 3);
                this.heroShards[g.id] = (this.heroShards[g.id] || 0) + s;
                return { text: `${g.name} 碎片 +${s}`, rarity: '蓝' };
            } else {
                const g2 = 20 + Math.floor(Math.random() * 30);
                this.res.gem += g2; this.updateRes();
                return { text: `宝石 +${g2}`, rarity: '蓝' };
            }
        }
    }
    showGachaResult(results: { text: string; rarity: string }[], times: number) {
        this.closeModule();
        const panel = this.openModalPanel('GachaResult', 570, 660);
        this.lab(this.mk('Title', panel, 0, 275, 400, 42), `${times === 10 ? '十连' : '单抽'}结果`, 26, '#F5C542');
        const close = this.mk('Close', panel, 245, 275, 50, 45);
        this.rect(close, '#684744', 255, 8); this.lab(close, '×', 28);
        this.btn(close, () => this.closeModule());
        // 结果网格（单抽1格，十连10格）
        results.forEach((r, i) => {
            const col = i % 2, row = Math.floor(i / 2);
            const cx = -130 + col * 260, cy = 190 - row * 80;
            const card = this.mk('R' + i, panel, cx, cy, 230, 68);
            this.rect(card, r.rarity === '金' ? '#B8860B' : r.rarity === '紫' ? '#7B5AA6' : '#22344A', 245, 10);
            this.lab(this.mk('RT' + i, card, 0, 10, 210, 26), r.text, 13, r.rarity === '金' ? '#F5C542' : '#FFFFFF');
            this.lab(this.mk('RR' + i, card, 0, -16, 210, 20), r.rarity === '金' ? '★ 武将' : '普通', 11, '#9FC3D6');
        });
        this.moduleAction('Again', -255, times === 10 ? '再抽十连（1800💎）' : '再抽单抽（200💎）', () => this.doGacha(times), this.res.gem >= (times === 10 ? 1800 : 200));
        this.moduleAction('Back', -320, '返回招募', () => this.openGacha());
    }

    // ================= 英雄详情 / 升级（万国觉醒风格） =================
    openHeroDetail(id: string) {
        const g = this.generals.find(x => x.id === id);
        if (!g) return;
        const panel = this.openModalPanel('HeroDetail', 620, 740);
        const contentTop = this.panelHeader(panel, g.name, `${g.type} · ${g.skill}`);
        const pw = panel.getComponent(UITransform).width;
        const rowW = pw - 52;
        const left = -rowW / 2;
        const shards = this.heroShards[g.id] || 0;

        // 头像 + 基础信息
        const av = this.mk('HAv', panel, left + 78, contentTop - 78, 124, 124);
        const ag = av.addComponent(Graphics);
        ag.fillColor = new Color().fromHEX(g.hex); ag.circle(0, 0, 56); ag.fill();
        ag.strokeColor = new Color().fromHEX(UITheme.color.gold); ag.lineWidth = 4; ag.circle(0, 0, 56); ag.stroke();
        this.lab(av, g.name.slice(0, 1), 40, '#F5EFE0');
        const starText = '★'.repeat(Math.max(0, Math.min(5, g.star)));
        this.textNode(panel, 'HName', left + 160, contentTop - 44, rowW - 180, 30, `${g.name}  Lv.${g.lv}`, 21, UITheme.color.text);
        this.textNode(panel, 'HStar', left + 160, contentTop - 74, rowW - 180, 26, starText, 18, UITheme.color.gold);
        this.textNode(panel, 'HType', left + 160, contentTop - 100, rowW - 180, 24, `${g.type} · 碎片 ${shards}`, 13, UITheme.color.sub);
        this.textNode(panel, 'HPower', left + 160, contentTop - 126, rowW - 180, 24, `战力 ${this.fmt(g.power + g.lv * 150)}`, 14, UITheme.color.cyan);

        // 属性卡
        const stats = this.mk('HStats', panel, 0, contentTop - 220, rowW, 120);
        this.rect(stats, UITheme.color.panelAlt, 220, 14);
        const bonus = this.generalBonus();
        const lines: [string, string][] = [
            ['上阵加成', `攻击 +${bonus.attack}% · 防御 +${bonus.defense}% · 采集 +${bonus.gather}%`],
            ['当前兵种', `${this.troopType} · 兵种加成 +${this.troopBonus()}%`],
            ['学院科技', `军事 Lv.${this.research.military}（攻击 +${this.research.military * 3}%）`],
            ['升级消耗', `${10 + g.lv * 5} 碎片 / 级 · 升星 ${20 * Math.max(1, g.star)} 碎片`],
        ];
        lines.forEach(([k, v], i) => {
            const y = 38 - i * 26;
            this.textNode(stats, 'HK' + i, left + 18, y, 110, 22, k, 11, UITheme.color.dim);
            this.textNode(stats, 'HV' + i, left + 130, y, rowW - 150, 22, v, 12, UITheme.color.text);
        });

        // 操作按钮
        const need = 10 + g.lv * 5;
        const canLevel = shards >= need;
        const starCost = 20 * Math.max(1, g.star);
        const canStar = shards >= starCost && g.star < 5;
        const btnY = contentTop - 320;
        const bw = (rowW - 24) / 3;
        const mkAct = (name: string, i: number, text: string, color: string, enabled: boolean, cb: () => void) => {
            const b = this.mk(name, panel, left + bw / 2 + i * (bw + 12), btnY, bw, 58);
            this.rect(b, enabled ? color : UITheme.color.disabled, 245, 12);
            this.lab(b, text, 14, enabled ? '#FFFFFF' : UITheme.color.dim);
            if (enabled) this.btn(b, cb);
        };
        mkAct('HUp', 0, `升级 ${need}碎片`, UITheme.color.slotActive, canLevel, () => {
            if ((this.heroShards[g.id] || 0) < need) return;
            this.heroShards[g.id] -= need; g.lv++;
            this.power += 150; this.updatePower(); this.saveGame();
            this.log(`${g.name} 升到 Lv${g.lv}，战力 +150`);
            GameSettings.vibrate(12);
            this.openHeroDetail(id);
        });
        mkAct('HStar', 1, `升星 ${starCost}碎片`, UITheme.color.gold, canStar, () => {
            if ((this.heroShards[g.id] || 0) < starCost || g.star >= 5) return;
            this.heroShards[g.id] -= starCost; g.star++;
            this.power += 300; this.updatePower(); this.saveGame();
            this.log(`${g.name} 升至 ★${g.star}，战力 +300`);
            GameSettings.vibrate(12);
            this.openHeroDetail(id);
        });
        mkAct('HTog', 2, g.on ? '下阵' : '上阵', g.on ? UITheme.color.green : UITheme.color.slot, true, () => {
            if (g.on) { g.on = false; if (this.activeGeneralId === g.id) this.activeGeneralId = null; }
            else { this.generals.forEach(x => x.on = false); g.on = true; this.activeGeneralId = g.id; }
            this.log(`${g.name} ${g.on ? '上阵' : '下阵'}`);
            this.saveGame();
            this.openHeroDetail(id);
        });

        const footY = -panel.getComponent(UITransform).height / 2 + 52;
        UiKit.mkButton(panel, 'Back', 0, footY, rowW, 50, '返回武将编成', () => this.openMainTab('统帅'), UITheme.color.slot);
    }

    // ================= 战斗报告（万国觉醒风格结算浮层） =================
    openServerReports() {
        if (this.serverArmyId <= 0) { this.log('当前为离线演示，暂无服务端战报。'); return; }
        this.armyProxy.reports().then(result => {
            if (result.code !== 0 || !result.msg) { this.log(armyErrorMessage(result.code)); return; }
            const panel = this.openModalPanel('ServerReports', 600, 700);
            this.lab(this.mk('Title', panel, -100, 295, 360, 42), '战报', 26, UITheme.color.gold);
            const list = result.msg.list || [];
            if (!list.length) {
                this.lab(this.mk('Empty', panel, 0, 160, 500, 40), '暂无战报', 18, UITheme.color.sub);
                return;
            }
            list.slice(0, 5).forEach((report: any, i: number) => {
                const win = Number(report.result) === 2;
                const title = win ? '胜利' : Number(report.result) === 1 ? '平局' : '失败';
                const text = `${title} · 坐标(${report.x},${report.y}) · 摧毁 ${report.destroy || 0} 耐久${report.occupy ? ' · 已占领' : ''}`;
                this.moduleAction('Report' + i, 210 - i * 72, text, () => {
                    this.lastBattle = this.serverReportView(report, win ? '战斗胜利' : '战斗失败', [text, `战报编号：${report.id}`, '战斗结果由服务器结算']);
                    this.showBattleReport();
                });
            });
            this.armyProxy.markReportRead();
        }).catch(() => this.log('战报服务暂不可用。'));
    }

    /** 服务端战报（含 b_a_army / b_d_army 兵力数组）→ VS 对比数据 */
    private serverReportView(report: any, title: string, lines: string[]): BattleReport {
        const win = Number(report?.result) === 2;
        const parseArmy = (s: any): number => {
            try {
                const arr = typeof s === 'string' ? JSON.parse(s) : s;
                if (Array.isArray(arr)) return arr.reduce((sum: number, v: any) => sum + (Number(v) || 0), 0);
            } catch (e) { /* 忽略异常数据 */ }
            return 0;
        };
        const gb = this.generalBonus();
        const asOne = (n: number) => Math.round(n * 10) / 10;
        const gen = this.generals.find(g => g.on);
        const enemyLevel = Math.max(1, Number(report?.level) || 3);
        const selfTroops = parseArmy(report?.b_a_army) || Math.max(0, Math.round(this.troops));
        const enemyTroops = parseArmy(report?.b_d_army) || Math.max(0, Math.round(selfTroops * (win ? 0.8 : 1.2)));
        return {
            title, win, lines,
            subtitle: `${win ? '胜利' : '失利'} · 坐标(${report?.x || 0},${report?.y || 0}) · 耐久-${report?.destroy || 0}`,
            selfName: gen ? gen.name : this.troopType + '部队',
            selfTroops, selfAttack: asOne(10 + gb.attack * 0.4 + this.troopBonus() * 0.05), selfDefense: asOne(8 + gb.defense * 0.4),
            enemyName: report?.d_name || '敌方营地', enemyTroops, enemyLevel,
            enemyAttack: asOne(8 + enemyLevel * 1.8), enemyDefense: asOne(6 + enemyLevel * 1.6),
            tag: win ? '战斗胜利 · 战果已同步' : '战斗失利 · 战报已同步',
        };
    }

    /** 战前对峙预览：点击目标「攻击/攻城」先弹出，点击任意处跳过后才真正出征 */
    showPreBattleStandoff(target: MapObj, action: string): void {
        const gb = this.generalBonus();
        const gen = this.generals.find(g => g.on);
        const enemyName = target.data?.name || (target.kind === 'enemy' ? '敌方领主城' : '黄巾营地');
        const selfTroops = Math.max(1, Math.min(this.troops, 2000));
        const enemyTroops = target.kind === 'enemy' ? Math.max(0, target.amount) : Math.max(0, Math.round(target.level * 800 / 10));
        const asOne = (n: number) => Math.round(n * 10) / 10;
        const ctr = this.counterBonus(target.kind === 'enemy' ? 'city' : 'barb');
        const b: BattleReport = {
            title: action === 'attack' ? '即将出征' : '即将集结',
            win: true,
            lines: [`目标：${enemyName} Lv${target.level}`, `我方出征 ${selfTroops} 兵力`],
            subtitle: `${enemyName} Lv${target.level}`,
            selfName: gen ? gen.name : this.troopType + '部队',
            selfTroops,
            selfAttack: asOne(10 + gb.attack * 0.4 + this.troopBonus() * 0.05),
            selfDefense: asOne(8 + gb.defense * 0.4),
            enemyName, enemyTroops, enemyLevel: target.level,
            enemyAttack: asOne(8 + target.level * 1.8),
            enemyDefense: asOne(6 + target.level * 1.6),
            tag: ctr > 0 ? `${this.troopType}克制目标 · 伤害 +${Math.round(ctr * 100)}%` : '势力均敌 · 无克制加成',
        };
        // 用同一套 VS 界面渲染；点击任意处 = 跳过预览并出征
        this.renderStandoff(b, {
            title: '战 前 对 峙',
            hint: '即将开战 · 点击任意处跳过',
            onClick: () => { this._standoffConfirmed = true; this.sendMarch(target, action); },
        });
    }

    /** 战报结算（战后）：复用 VS 对比界面 */
    showBattleReport() {
        if (!this.lastBattle) return;
        const b = this.lastBattle;
        this.lastBattle = null;
        this.renderStandoff(b, { title: '战 报 结 算', hint: '战报详情 · 点击任意处关闭', onClick: null });
    }

    /** 通用 VS 对比渲染：全屏渐变底 + 双阵营卡片 + VS + 攻防兵力对比条 */
    private renderStandoff(b: BattleReport, opts: { title: string; hint: string; onClick: (() => void) | null }) {
        this.closeModule();
        const vs = this.viewSize();
        const safe = safeBounds();
        const col = (hex: string, a = 255) => { const c = new Color().fromHEX(hex); c.a = a; return c; };

        const layer = UiKit.node('BattleReportLayer', this.hudRoot, 0, 0, vs.width, vs.height);
        this.modulePanel = layer;
        const bg = UiKit.node('BRBg', layer, 0, 0, vs.width, vs.height);
        const bgg = bg.addComponent(Graphics);
        bgg.fillColor = col('#0D151D'); bgg.rect(-vs.width / 2, -vs.height / 2, vs.width, vs.height); bgg.fill();
        bgg.fillColor = col('#17324B', 155); bgg.circle(-vs.width * 0.34, vs.height * 0.26, vs.width * 0.62); bgg.fill();
        bgg.fillColor = col('#4A2026', 140); bgg.circle(vs.width * 0.40, -vs.height * 0.16, vs.width * 0.58); bgg.fill();
        UiKit.button(bg, () => { this.closeModule(); if (opts.onClick) opts.onClick(); });

        // 720×1280 基准内容，按安全区等比缩放；平板/折叠屏最多放大到 1.35
        const root = UiKit.node('BRContent', layer, 0, 0, 720, 1280);
        const sc = Math.max(0.62, Math.min(safe.width / 720, safe.height / 1280, 1.35));
        root.setScale(sc, sc);

        // 顶部标题 / 副标题
        const title = this.lab(this.mk('BRTitle', root, 0, 350, 640, 46), opts.title, 25, UITheme.color.text);
        title.horizontalAlign = Label.HorizontalAlign.CENTER;
        const sub = this.lab(this.mk('BRSub', root, 0, 316, 640, 32),
            `${b.title}${b.subtitle ? ' · ' + b.subtitle : ''}`, 16, b.win ? '#8FD3A0' : '#E88A8A');
        sub.horizontalAlign = Label.HorizontalAlign.CENTER;

        // 左：我军 / 右：敌军
        this.buildBattleCard(root, -184, 140, true, b, col, vs);
        this.buildBattleCard(root, 184, 140, false, b, col, vs);

        // 中央金色菱形 VS
        const diamond = this.mk('BRVs', root, 0, 158, 104, 104);
        diamond.angle = 45;
        const dg = diamond.addComponent(Graphics);
        dg.fillColor = col('#F5C542'); dg.roundRect(-52, -52, 104, 104, 14); dg.fill();
        dg.lineWidth = 3; dg.strokeColor = col('#FFE9A8'); dg.roundRect(-52, -52, 104, 104, 14); dg.stroke();
        const vsLab = this.lab(this.mk('BRVsText', root, 0, 158, 100, 64), 'VS', 34, '#3A2E12');
        vsLab.horizontalAlign = Label.HorizontalAlign.CENTER;

        // 兵力 / 攻击 / 防御 三条对比
        const cmp = this.mk('BRCompare', root, 0, -160, 660, 280);
        const cg = cmp.addComponent(Graphics);
        cg.fillColor = col('#1D252B', 238); cg.roundRect(-330, -140, 660, 280, 20); cg.fill();
        cg.lineWidth = 1.5; cg.strokeColor = col('#3B474F', 190); cg.roundRect(-330, -140, 660, 280, 20); cg.stroke();
        const one = (n: any) => Math.max(0, Math.round(Number(n) || 0));
        const dec = (n: any) => Math.round((Number(n) || 0) * 10) / 10;
        this.battleCompareRow(cmp, 90, '兵力对比', one(b.selfTroops != null ? b.selfTroops : this.troops), one(b.enemyTroops), '#3AA6FF', '#E86A6A', (v) => '' + v, col);
        this.battleCompareRow(cmp, 0, '攻击对比', dec(b.selfAttack != null ? b.selfAttack : 10 + this.generalBonus().attack * 0.4), dec(b.enemyAttack), '#3AA6FF', '#E86A6A', (v) => v.toFixed(1), col);
        this.battleCompareRow(cmp, -90, '防御对比', dec(b.selfDefense != null ? b.selfDefense : 8 + this.generalBonus().defense * 0.4), dec(b.enemyDefense), '#3AA6FF', '#E86A6A', (v) => v.toFixed(1), col);

        // 克制/结算提示胶囊
        const pill = this.mk('BRTag', root, 0, -338, 360, 50);
        const pg = pill.addComponent(Graphics);
        pg.fillColor = col('#28343B', 225); pg.roundRect(-180, -25, 360, 50, 25); pg.fill();
        pg.lineWidth = 1.5; pg.strokeColor = col('#4A5962', 200); pg.roundRect(-180, -25, 360, 50, 25); pg.stroke();
        const tagLab = this.lab(pill, b.tag || '势力均敌 · 无克制加成', 16, '#C6CFD4');
        tagLab.horizontalAlign = Label.HorizontalAlign.CENTER;

        // 战报明细（保留原有文字信息，压缩排在底部）
        const detail = b.lines.slice(0, 3).join('  |  ');
        const dl = this.lab(this.mk('BRDetail', root, 0, -430, 660, 44), detail, 13, '#AEBCC4');
        dl.horizontalAlign = Label.HorizontalAlign.CENTER;
        const hint = this.lab(this.mk('BRHint', root, 0, -585, 640, 34), opts.hint, 14, '#7E8C94');
        hint.horizontalAlign = Label.HorizontalAlign.CENTER;
    }

    /** 单个阵营卡片：标签 + 圆形头像 + 名字 + 兵力 + 兵种数量 */
    private buildBattleCard(root: Node, x: number, y: number, self: boolean, b: BattleReport,
                            col: (hex: string, a?: number) => Color, vs: { width: number; height: number }): void {
        const w = 300, h = 310;
        const main = self ? '#4FA8FF' : '#F26B6B';
        const card = this.mk(self ? 'BRSelf' : 'BREnemy', root, x, y, w, h);
        const g = card.addComponent(Graphics);
        // 竖向双色渐变（上浅下深），贴近参考图卡片质感
        const top = self ? '#1E4E78' : '#6A2626', bottom = self ? '#0F2940' : '#2E1214';
        const bands = 16, bandH = h / bands;
        for (let i = 0; i < bands; i++) {
            const t = i / (bands - 1);
            const hex = lerpHex(top, bottom, t);
            g.fillColor = col(hex, 238);
            g.roundRect(-w / 2 + 1, -h / 2 + i * bandH + 1, w - 2, bandH + 1, i === 0 ? 22 : i === bands - 1 ? 22 : 2);
            g.fill();
        }
        g.lineWidth = 2.5; g.strokeColor = col(main, 220); g.roundRect(-w / 2, -h / 2, w, h, 22); g.stroke();

        const badge = this.mk('Badge', card, 0, h / 2 - 28, 120, 40);
        const bg = badge.addComponent(Graphics);
        bg.fillColor = col(main); bg.roundRect(-60, -20, 120, 40, 20); bg.fill();
        const bl = this.lab(badge, self ? '我军' : '敌军', 18, '#FFFFFF');
        bl.horizontalAlign = Label.HorizontalAlign.CENTER;

        const av = this.mk('Avatar', card, 0, 58, 112, 112);
        const ag = av.addComponent(Graphics);
        ag.fillColor = col('#0E1B26'); ag.circle(0, 0, 56); ag.fill();
        // 圆形裁剪头像：Mask 椭圆遮罩 + 武将/蛮兵头像，贴近参考图圆形头像
        const clip = this.mk('Clip', av, 0, 0, 100, 100);
        const mask = clip.addComponent(Mask);
        mask.type = Mask.Type.GRAPHICS_ELLIPSE;
        const portrait = this.mk('Portrait', clip, 0, 0, 100, 100);
        this.spr(portrait, self ? 'lord_avatar' : 'map_barbarian', 100, 100);
        // 圆环描边叠在头像上方
        const ring = this.mk('Ring', av, 0, 0, 112, 112);
        const rg = ring.addComponent(Graphics);
        rg.lineWidth = 4; rg.strokeColor = col(main, 240); rg.circle(0, 0, 55); rg.stroke();

        const name = this.lab(this.mk('Name', card, 0, -20, w - 20, 34),
            self ? (b.selfName || '我军部队') : (b.enemyName || '敌军部队'), 21, '#FFFFFF');
        name.horizontalAlign = Label.HorizontalAlign.CENTER;
        const troopLab = this.lab(this.mk('TroopCap', card, 0, -54, 160, 26), '兵力', 14, '#9FB2BC');
        troopLab.horizontalAlign = Label.HorizontalAlign.CENTER;
        const num = this.lab(this.mk('TroopNum', card, 0, -90, 220, 48),
            '' + (self ? (b.selfTroops != null ? b.selfTroops : this.troops) : (b.enemyTroops != null ? b.enemyTroops : 0)), 34, main);
        num.horizontalAlign = Label.HorizontalAlign.CENTER;

        // 底部兵种小标记（避免新增位图，用小幅圆形+数量表示）
        const mark = this.mk('Units', card, 0, -132, w - 30, 34);
        const counts = self ? [Math.round((b.selfTroops != null ? b.selfTroops : this.troops) * 0.4), Math.round((b.selfTroops != null ? b.selfTroops : this.troops) * 0.6)]
            : [Math.max(0, b.enemyTroops != null ? b.enemyTroops : 0)];
        let cursor = -((counts.length - 1) * 100) / 2;
        counts.forEach((cnt, i) => {
            const unit = this.mk('U' + i, mark, cursor, 0, 92, 32);
            const ug = unit.addComponent(Graphics);
            ug.fillColor = col(self ? '#1E4B6B' : '#5A2226', 220); ug.roundRect(-46, -16, 92, 32, 16); ug.fill();
            const ul = this.lab(unit, `${self ? (i === 0 ? '步' : '骑') : '守'} ${cnt}`, 14, '#D8E4E8');
            ul.horizontalAlign = Label.HorizontalAlign.CENTER;
            cursor += 100;
        });
        void vs;
    }

    /** 一条对比：标题 + 左右数值 + 按占比着色的双向进度条 */
    private battleCompareRow(parent: Node, y: number, label: string, lv: number, rv: number,
                             lc: string, rc: string, fmt: (n: number) => string,
                             col: (hex: string, a?: number) => Color): void {
        const title = this.lab(this.mk('CL_' + label, parent, 0, y + 24, 300, 26), label, 14, '#C9D3D8');
        title.horizontalAlign = Label.HorizontalAlign.CENTER;
        const ll = this.lab(this.mk('CV_' + label, parent, -282, y - 12, 96, 30), fmt(lv), 18, lc);
        ll.horizontalAlign = Label.HorizontalAlign.CENTER;
        const rl = this.lab(this.mk('CV2_' + label, parent, 282, y - 12, 96, 30), fmt(rv), 18, rc);
        rl.horizontalAlign = Label.HorizontalAlign.CENTER;

        const barW = 440;
        const bar = this.mk('CB_' + label, parent, 0, y - 14, barW, 14);
        const g = bar.addComponent(Graphics);
        g.fillColor = col('#2B363D'); g.roundRect(-barW / 2, -7, barW, 14, 7); g.fill();
        const ratio = lv + rv > 0 ? Math.max(0.06, Math.min(0.94, lv / (lv + rv))) : 0.5;
        const lw = barW * ratio, rw = barW - lw;
        g.fillColor = col(lc); g.roundRect(-barW / 2, -7, lw, 14, 7); g.fill();
        g.fillColor = col(rc); g.roundRect(barW / 2 - rw, -7, rw, 14, 7); g.fill();
        g.fillColor = col('#D9E2E6', 190); g.rect(-1.5, -9, 3, 18); g.fill();
    }

    // ================= 主线任务（章节推进，万国觉醒风格） =================
    advanceMain(type: string) {
        const ch = this.mainChapters[this.mainChapter - 1];
        if (!ch) { this.log('主线已全部完成！'); return; }
        const step = ch.steps[this.mainStep];
        if (!step || step.type !== type) return;
        this.mainCounts[type] = (this.mainCounts[type] || 0) + 1;
        if (this.mainCounts[type] >= step.need) {
            this.mainCounts[type] = 0;
            this.mainStep++;
            this.log(`主线进度：${step.label} 完成！`);
            if (this.mainStep >= ch.steps.length) {
                const r = ch.reward;
                this.res.gem += r.gem; this.power += r.power;
                this.addPoints(r.points, '主线');
                this.updateRes(); this.updatePower();
                this.log(`🎉 ${ch.name} 完成！宝石+${r.gem} 积分+${r.points} 战力+${r.power}`);
                this.floatText(this.cityPos.x, this.cityPos.y, '章节完成!', '#F5C542');
                this.mainChapter++; this.mainStep = 0; this.mainCounts = {};
            }
        }
    }
    openMainTask() {
        this.closeModule();
        const panel = this.openModalPanel('MainTask', 600, 720);
        const ch = this.mainChapters[this.mainChapter - 1];
        const contentTop = this.panelHeader(panel, ch ? `主线 · ${ch.name}` : '主线 · 已全部完成',
            ch ? `第 ${this.mainChapter} 章 · 完成章节目标领取奖励` : '全部章节已完成');
        const pw = panel.getComponent(UITransform).width;
        const rowW = pw - 56;
        const left = -rowW / 2;
        if (!ch) {
            this.lab(this.mk('Done', panel, 0, 60, 500, 60), '全部章节完成，主线圆满！', 22, UITheme.color.green);
            UiKit.mkButton(panel, 'Back', 0, -220, rowW, 50, '返回', () => this.closeModule(), UITheme.color.slot);
            return;
        }
        // 章节总进度条（统一风格）
        const total = ch.steps.length;
        const pct = Math.min(1, this.mainStep / Math.max(1, total));
        const progBg = this.mk('ChProg', panel, 0, contentTop - 34, rowW, 20);
        this.rect(progBg, UITheme.color.panelDeep, 220, 10);
        const pg = progBg.addComponent(Graphics);
        pg.fillColor = new Color().fromHEX(UITheme.color.gold);
        pg.roundRect(-(rowW - 8) / 2, -7, (rowW - 8) * Math.max(0.02, pct), 14, 7); pg.fill();
        this.textNode(progBg, 'PT', 0, 0, rowW - 16, 18, `章节进度 ${this.mainStep}/${total}`, 11, UITheme.color.text, Label.HorizontalAlign.CENTER);

        UiKit.sectionTitle(panel, '章节目标', left + 8, contentTop - 74, rowW - 16);
        ch.steps.forEach((s, i) => {
            const cur = i === this.mainStep;
            const cnt = this.mainCounts[s.type] || 0;
            const done = i < this.mainStep;
            const prog = done ? s.need : cnt;
            const y = contentTop - 132 - i * 76;
            const row = this.mk('MS' + i, panel, 0, y, rowW, 68);
            this.rect(row, done ? UITheme.color.panelAlt : cur ? UITheme.color.slotActive : UITheme.color.panelDeep,
                done ? 210 : cur ? 238 : 200, 12);
            // 状态徽标
            const icon = this.mk('MI' + i, row, left + 34, 0, 40, 40);
            const ig = icon.addComponent(Graphics);
            const ic = done ? UITheme.color.green : cur ? UITheme.color.gold : UITheme.color.disabled;
            ig.fillColor = new Color().fromHEX(ic); ig.circle(0, 0, 20); ig.fill();
            this.lab(icon, done ? '✓' : String(i + 1), 18, done ? '#1A2230' : '#FFFFFF');
            // 目标名 + 进度
            this.textNode(row, 'ML' + i, left + 68, 14, rowW - 160, 26, s.label, 16,
                done ? UITheme.color.sub : UITheme.color.text);
            this.textNode(row, 'MP' + i, left + 68, -12, rowW - 160, 22,
                `进度 ${Math.min(prog, s.need)}/${s.need}`, 12, UITheme.color.dim);
            // 行内进度条
            const barW = 120;
            const bar = this.mk('MB' + i, row, rowW / 2 - barW / 2 - 16, 0, barW, 10);
            this.rect(bar, UITheme.color.panelDeep, 220, 5);
            const bg2 = bar.addComponent(Graphics);
            bg2.fillColor = new Color().fromHEX(done ? UITheme.color.green : UITheme.color.gold);
            bg2.roundRect(-barW / 2, -4, (barW - 4) * Math.min(1, prog / Math.max(1, s.need)), 8, 4); bg2.fill();
        });
        // 章节奖励（统一金色胶囊）
        const rewardY = contentTop - 132 - total * 76 - 14;
        const reward = this.mk('Reward', panel, 0, rewardY, rowW, 46);
        this.rect(reward, UITheme.color.panelAlt, 200, 12);
        this.textNode(reward, 'RL', 0, 0, rowW - 20, 24,
            `章节奖励  宝石+${ch.reward.gem} · 积分+${ch.reward.points} · 战力+${ch.reward.power}`,
            14, UITheme.color.gold, Label.HorizontalAlign.CENTER);
        const footY = -panel.getComponent(UITransform).height / 2 + 52;
        UiKit.mkButton(panel, 'Go', 0, footY, rowW, 50, '前往目标（世界地图）', () => {
            this.closeModule(); if (this.inCity) this.toggleCity();
            this.log('前往主线目标区域。');
        }, UITheme.color.slotActive);
    }

    // 兵种/武将战力加成（万国觉醒风格）
    troopBonus(): number {
        const tb: Record<string, number> = { '步兵': 0.1, '弓兵': 0.12, '骑兵': 0.15, '攻城车': 0.18 };
        return Math.round((tb[this.troopType] || 0) * 100);
    }
    generalBonus(): { attack: number; defense: number; gather: number; speed: number } {
        const g = this.generals.find(x => x.on);
        if (!g) return { attack: 0, defense: 0, gather: 0, speed: 0 };
        return { attack: (g.type === '弓兵' ? 6 : g.type === '谋士' ? 2 : 0) + this.forgeLevel * 2 + this.research.military * 3,
                 defense: (g.type === '步兵' ? 8 : 0) + this.forgeLevel * 2,
                 gather: g.type === '谋士' ? 8 : 0,
                 speed: g.type === '骑兵' ? 10 : 0 };
    }

    // ================= 统帅选择（独立立绘 + 属性 + 抽卡获得） =================
    commanderSelIndex = 0;
    /** 统帅选择页：左右切换统帅，展示独立立绘/战力/属性，未解锁的可抽卡获得 */
    openCommanderSelect(startIndex = 0) {
        this.closeModule();
        this.commanderSelIndex = Math.max(0, Math.min(this.generals.length - 1, startIndex));
        const panel = this.openModalPanel('CommanderSelect', 720, 1240);
        const contentTop = this.panelHeader(panel, '统帅选择', '独立造型 · 战力属性 · 抽卡解锁');
        const pw = panel.getComponent(UITransform).width;
        const ph = panel.getComponent(UITransform).height;
        const rowW = pw - 56;

        const render = () => {
            // 清掉旧内容节点（保留 panelHeader 生成的标题区）
            const old = panel.getChildByName('CSContent');
            if (old) old.destroy();
            const root = this.mk('CSContent', panel, 0, 0, pw, ph);
            const g = this.generals[this.commanderSelIndex];

            // 立绘大图区（独立造型）
            const artY = contentTop - 300;
            const art = this.mk('CSArt', root, 0, artY, rowW, 400);
            const ag = art.addComponent(Graphics);
            ag.fillColor = new Color().fromHEX(g.hex); ag.fillColor.a = 60;
            ag.roundRect(-rowW / 2, -200, rowW, 400, 16); ag.fill();
            const portrait = this.mk('CSPortrait', art, 0, 0, 300, 400);
            this.spr(portrait, g.portrait, 300, 400);
            // 未解锁：立绘置灰遮罩
            if (!g.unlocked) {
                const veil = this.mk('CSVeil', art, 0, 0, rowW, 400);
                this.rect(veil, UITheme.color.mask, 200, 16);
                const lock = this.lab(veil, '🔒 未招募', 28, UITheme.color.gold);
                lock.horizontalAlign = Label.HorizontalAlign.CENTER;
            }
            // 左右切换按钮
            const prev = this.mk('CSPrev', root, -rowW / 2 + 30, artY, 52, 52);
            this.rect(prev, UITheme.color.slot, 220, 26); this.lab(prev, '‹', 30, UITheme.color.text);
            this.btn(prev, () => { this.commanderSelIndex = (this.commanderSelIndex - 1 + this.generals.length) % this.generals.length; render(); });
            const next = this.mk('CSNext', root, rowW / 2 - 30, artY, 52, 52);
            this.rect(next, UITheme.color.slot, 220, 26); this.lab(next, '›', 30, UITheme.color.text);
            this.btn(next, () => { this.commanderSelIndex = (this.commanderSelIndex + 1) % this.generals.length; render(); });

            // 名字 / 星级 / 兵种
            const nameY = artY - 230;
            this.textNode(root, 'CSName', 0, nameY, rowW - 20, 38,
                `${g.name}  Lv.${g.lv}`, 26, g.unlocked ? UITheme.color.gold : UITheme.color.dim, Label.HorizontalAlign.CENTER);
            this.textNode(root, 'CSStar', 0, nameY - 34, rowW - 20, 26,
                `${'★'.repeat(Math.min(5, g.star))}  ${g.type}  ·  ${g.skill}`, 14, UITheme.color.sub, Label.HorizontalAlign.CENTER);

            // 属性面板（战力/攻击/防御/带兵）
            const statY = nameY - 110;
            const stats: [string, string, string][] = [
                ['战力', this.fmt(g.power + g.lv * 150), UITheme.color.gold],
                ['攻击', '' + (g.attack + g.star * 2), UITheme.color.danger],
                ['防御', '' + (g.defense + g.lv * 2), UITheme.color.cyan],
                ['带兵', this.fmt(g.troops + g.lv * 100), UITheme.color.green],
            ];
            const statBg = this.mk('CSStats', root, 0, statY, rowW, 96);
            this.rect(statBg, UITheme.color.panelAlt, 220, 14);
            const cw = rowW / stats.length;
            stats.forEach(([lab, val, hex], i) => {
                const cx = -rowW / 2 + cw * (i + 0.5);
                this.textNode(statBg, 'SL' + i, cx, 18, cw - 8, 22, lab, 12, UITheme.color.dim, Label.HorizontalAlign.CENTER);
                this.textNode(statBg, 'SV' + i, cx, -14, cw - 8, 28, val, 19, hex, Label.HorizontalAlign.CENTER);
            });

            // 碎片进度
            const shardY = statY - 74;
            this.textNode(root, 'CSShard', 0, shardY, rowW - 20, 24,
                `碎片 ${this.heroShards[g.id] || 0}/100  ·  集齐可升星`, 13, UITheme.color.sub, Label.HorizontalAlign.CENTER);

            // 底部操作：上阵 / 抽卡获得 / 详情
            const footY = -ph / 2 + 60;
            const gap = 10, bw = (rowW - gap * 2) / 3;
            if (g.unlocked) {
                UiKit.mkButton(root, 'CSOn', -rowW / 2 + bw / 2, footY, bw, 52,
                    g.on ? '已上阵' : '上阵', () => {
                        this.generals.forEach(x => x.on = false);
                        g.on = true; this.activeGeneralId = g.id;
                        this.log(`${g.name} 已上阵`); this.saveGame(); render();
                    }, g.on ? UITheme.color.green : UITheme.color.slotActive);
            } else {
                UiKit.mkButton(root, 'CSUnlock', -rowW / 2 + bw / 2, footY, bw, 52,
                    '抽卡获得', () => { this.closeModule(); this.openGacha(); }, UITheme.color.slotActive);
            }
            UiKit.mkButton(root, 'CSDetail', -rowW / 2 + bw * 1.5 + gap, footY, bw, 52,
                '详情强化', () => { this.closeModule(); this.openHeroDetail(g.id); }, UITheme.color.slot);
            UiKit.mkButton(root, 'CSBack', -rowW / 2 + bw * 2.5 + gap * 2, footY, bw, 52,
                '返回', () => this.closeModule(), UITheme.color.slot);
        };
        render();
    }

    // ================= 参考图风格：背包 / 英雄列表 / 商店 =================
    /** 品质渐变圆角卡（上浅下深），返回卡片节点，供图标/角标作为子节点挂载 */
    private refGradCard(parent: Node, name: string, x: number, y: number, w: number, h: number,
                        top: string, bottom: string, radius = 12): Node {
        const n = this.mk(name, parent, x, y, w, h);
        const g = n.addComponent(Graphics);
        const steps = 12, seg = h / steps;
        for (let i = 0; i < steps; i++) {
            g.fillColor = new Color().fromHEX(lerpHex(top, bottom, i / (steps - 1)));
            g.rect(-w / 2, h / 2 - (i + 1) * seg, w, seg + 1); g.fill();
        }
        const edge = this.mk('Edge', n, 0, 0, w, h);
        const eg = edge.addComponent(Graphics);
        const ec = new Color().fromHEX('#FFFFFF'); ec.a = 95;
        eg.strokeColor = ec; eg.lineWidth = 2;
        eg.roundRect(-w / 2, -h / 2, w, h, radius); eg.stroke();
        return n;
    }

    /** 参考图统一页头：棕色条 + 返回箭头 + 标题 + 右侧按钮，返回内容起始 y */
    private refPageHeader(panel: Node, title: string, rightText = '', rightCb?: Function): number {
        const ut = panel.getComponent(UITransform);
        const pw = ut.width, ph = ut.height, barH = 92;
        const bar = this.mk('RHeader', panel, 0, ph / 2 - barH / 2, pw, barH);
        this.rect(bar, '#6B4A32', 255, 0);
        const back = this.mk('RBack', bar, -pw / 2 + 48, 0, 56, 56);
        this.lab(back, '←', 42, '#5FD0D6');
        this.btn(back, () => this.closeModule());
        this.lab(this.mk('RTitle', bar, -pw / 2 + 96, 0, 320, 44), title, 30, '#FFF3DC');
        if (rightText) {
            const rb = this.mk('RRight', bar, pw / 2 - 104, 0, 172, 54);
            this.rect(rb, '#7A563C', 235, 14);
            this.lab(rb, rightText, 20, '#FFF3DC');
            if (rightCb) this.btn(rb, rightCb);
        }
        return ph / 2 - barH;
    }

    /** 背包页（参考图1）：分类标签 + 4 列道具网格 + 品质角标 + 数量 */
    openBagView() {
        this.closeModule();
        const panel = this.openModalPanel('BagView', 720, 1260);
        const pw = panel.getComponent(UITransform).width;
        const ph = panel.getComponent(UITransform).height;
        this.rect(panel, '#EAD9B5', 255, 18);
        const top = this.refPageHeader(panel, '背包', '整理', () => this.log('背包已整理'));

        const tabs: [string, string, boolean][] = [['res','资源',false], ['speed','加速',false],
            ['buff','增益',true], ['equip','装备',false], ['other','其他',true]];
        const cur = (this as any)._bagTab || 'res';
        const tabW = (pw - 28) / tabs.length;
        tabs.forEach(([id, name, dot], i) => {
            const x = -((tabs.length - 1) * tabW) / 2 + i * tabW;
            const on = cur === id;
            const tb = this.mk('BagTab' + i, panel, x, top - 46, tabW - 6, 58);
            this.rect(tb, on ? '#C9905A' : '#B08A62', 255, 12);
            this.lab(tb, name, 21, on ? '#FFFFFF' : '#F6EAD0');
            if (dot) { const d = this.mk('BDot', tb, tabW / 2 - 22, 20, 14, 14); this.rect(d, '#E2413A', 255, 7); }
            this.btn(tb, () => { (this as any)._bagTab = id; this.openBagView(); });
        });

        type BagItem = { key: string; badge: string; count: number; tier: number; name: string; use: () => void };
        const q = (n: number) => this.fmt(n);
        let items: BagItem[] = [];
        if (cur === 'res') {
            items = [
                { key:'iso_gold', badge:'1', count:290, tier:3, name:'宝石', use:()=>{ this.res.gem += 100; } },
                { key:'map_res_gold', badge:'10', count:20, tier:3, name:'宝石袋', use:()=>{ this.res.gem += 500; } },
                { key:'iso_castle_v2_alpha', badge:'100', count:9, tier:4, name:'宝箱', use:()=>{ this.res.gem += 2000; } },
                { key:'map_res_food', badge:'1万', count:this.bag.food, tier:2, name:'食物', use:()=>{ this.bag.food--; this.res.food += 10000; } },
                { key:'map_res_wood', badge:'1000', count:this.bag.wood, tier:2, name:'木材', use:()=>{ this.bag.wood--; this.res.wood += 1000; } },
                { key:'map_res_stone', badge:'1000', count:this.bag.stone, tier:1, name:'石料', use:()=>{ this.bag.stone--; this.res.stone += 1000; } },
                { key:'res_gold', badge:'100', count:this.bag.gold, tier:2, name:'金币', use:()=>{ this.bag.gold--; this.res.gold += 1000; } },
                { key:'mat_iron', badge:'100', count:this.materials.iron, tier:1, name:'铁锭', use:()=>{ this.log('铁锭用于锻造装备'); } },
                { key:'mat_crystal', badge:'100', count:this.materials.crystal, tier:3, name:'晶簇', use:()=>{ this.log('晶簇用于统帅升星'); } },
                { key:'res_crystal', badge:'100', count:this.materials.leather, tier:2, name:'皮革', use:()=>{ this.log('皮革用于装备打造'); } },
                { key:'mat_oak', badge:'100', count:this.materials.oak, tier:1, name:'橡木', use:()=>{ this.log('橡木用于装备打造'); } },
                { key:'map_res_gold', badge:'100', count:this.res.points, tier:4, name:'积分', use:()=>{ this.log('积分可在商店兑换'); } },
            ];
        } else if (cur === 'speed') {
            items = [
                { key:'spd_build', badge:'5分钟', count:this.speedups, tier:2, name:'建筑加速', use:()=>{ this.log('加速道具已在升级中自动消耗'); } },
                { key:'spd_train', badge:'1小时', count:this.speedups, tier:2, name:'训练加速', use:()=>{ this.log('加速道具已在训练中自动消耗'); } },
                { key:'spd_heal', badge:'5分钟', count:this.speedups, tier:1, name:'治疗加速', use:()=>{ this.log('伤兵恢复可使用加速'); } },
                { key:'spd_research', badge:'1小时', count:this.speedups, tier:3, name:'研究加速', use:()=>{ this.log('科技研究可使用加速'); } },
                { key:'teleport', badge:'1', count:2, tier:3, name:'定点迁城', use:()=>{ this.log('迁城道具'); } },
                { key:'map_flag', badge:'1', count:3, tier:2, name:'联盟旗帜', use:()=>{ this.log('联盟旗帜'); } },
            ];
        } else if (cur === 'buff') {
            items = [
                { key:'attack_boost', badge:'60分钟', count:2, tier:4, name:'攻击加成', use:()=>{ this.log('战斗攻击 +10%（短时间）'); } },
                { key:'gather_boost', badge:'8小时', count:4, tier:3, name:'采集加成', use:()=>{ this.log('采集速度 +10%（短时间）'); } },
                { key:'shield', badge:'1天', count:1, tier:4, name:'和平护盾', use:()=>{ this.log('商城道具：守护城市'); } },
                { key:'book', badge:'1', count:this.heroShards.iron || 0, tier:3, name:'统帅经验书', use:()=>{ this.log('用于统帅升级'); } },
            ];
        } else if (cur === 'equip') {
            items = [
                { key:'equip_helmet', badge:'T2', count:1, tier:3, name:'头盔', use:()=>{ this.log('统帅装备：头盔'); } },
                { key:'equip_weapon', badge:'T3', count:1, tier:4, name:'武器', use:()=>{ this.log('统帅装备：武器'); } },
                { key:'equip_chest', badge:'T2', count:1, tier:3, name:'胸甲', use:()=>{ this.log('统帅装备：胸甲'); } },
                { key:'iso_alliance', badge:'T2', count:1, tier:2, name:'套装', use:()=>{ this.log('集齐套装激活加成'); } },
            ];
        } else {
            items = [
                { key:'map_pass', badge:'1', count:5, tier:2, name:'通关令', use:()=>{ this.log('关卡通行道具'); } },
                { key:'map_sanctuary', badge:'1', count:2, tier:4, name:'圣坛印记', use:()=>{ this.log('圣坛占领凭证'); } },
                { key:'map_barbarian', badge:'1', count:8, tier:1, name:'蛮兵讨伐令', use:()=>{ this.log('讨伐野蛮人消耗'); } },
                { key:'iso_academy', badge:'1', count:1, tier:3, name:'科技卷轴', use:()=>{ this.log('学院科技道具'); } },
            ];
        }

        const tierColors: [string, string][] = [
            ['#9AA4AE','#6E7781'], ['#6FC25C','#3F8A36'], ['#5B9BE0','#2F63A6'],
            ['#A974DC','#6B42A2'], ['#F0A94E','#C06C18'],
        ];
        const cols = 4, gap = 14, cardW = (pw - 32 - gap * (cols - 1)) / cols, cardH = cardW + 6;
        items.forEach((it, i) => {
            const col = i % cols, row = Math.floor(i / cols);
            const x = -((cols - 1) * (cardW + gap)) / 2 + col * (cardW + gap);
            const y = top - 92 - cardH / 2 - row * (cardH + gap);
            const [tc, bc] = tierColors[Math.max(0, Math.min(4, it.tier))];
            const card = this.refGradCard(panel, 'BagItem' + i, x, y, cardW, cardH, tc, bc, 12);
            const bd = this.mk('B badge', card, -cardW / 2 + 30, cardH / 2 - 20, 56, 32);
            this.rect(bd, '#1A2230', 220, 16); this.lab(bd, it.badge, 15, '#F5C542');
            this.spr(this.mk('BIcon', card, 0, 4, cardW * 0.7, cardW * 0.7), it.key, cardW * 0.7, cardW * 0.7);
            const ct = this.mk('BCount', card, cardW / 2 - 32, -cardH / 2 + 20, 52, 30);
            this.rect(ct, '#1A2230', 220, 15); this.lab(ct, q(it.count), 15, '#FFFFFF');
            card.on(Node.EventType.TOUCH_END, (e: EventTouch) => {
                e.propagationStopped = true;
                it.use(); this.updateRes(); this.log(`使用 ${it.name}`); this.openBagView();
            }, this);
        });

        const footY = -ph / 2 + 46;
        UiKit.mkButton(panel, 'ServerBag', -96, footY, 180, 50, '服务端背包', () => {
            if (!ExtModule.ready) { this.log('扩展配置尚未就绪'); return; }
            ExtModule.sync(); ExtUIRouter.open({ name: 'ItemBag' });
        }, '#3B6F9C');
        UiKit.mkButton(panel, 'Forge', 96, footY, 180, 50, '铁匠铺', () => {
            if (!ExtModule.ready) { this.log('扩展配置尚未就绪'); return; }
            ExtModule.sync(); ExtUIRouter.open({ name: 'Forge' });
        }, '#7A563C');
    }

    /** 英雄列表页（参考图2）：4 列武将卡 + 兵种/等级/星级/碎片进度 + 底部英雄招募 */
    openCommanderList() {
        this.closeModule();
        const panel = this.openModalPanel('CommanderList', 720, 1260);
        const pw = panel.getComponent(UITransform).width;
        const ph = panel.getComponent(UITransform).height;
        this.rect(panel, '#EAD9B5', 255, 18);
        const top = this.refPageHeader(panel, '英雄列表', '实力 ▼', () => this.log('排序：按实力'));

        type Hero = { name: string; portrait: string; lv: number; star: number; type: string; shard: number; need: number; unlocked: boolean; idx: number };
        const heroes: Hero[] = this.generals.map((g, i) => ({
            name: g.name, portrait: g.portrait, lv: Math.max(1, g.lv * 7 + 6), star: g.star,
            type: g.type, shard: this.heroShards[g.id] || 0, need: 20, unlocked: g.unlocked, idx: i,
        }));
        const extraNames = ['赵云','关羽','张飞','吕布','貂蝉','诸葛亮','曹操','孙尚香','黄忠','马超','姜维','小乔'];
        extraNames.forEach((nm, i) => heroes.push({
            name: nm, portrait: this.generals[i % this.generals.length].portrait,
            lv: 1, star: 0, type: this.generals[i % this.generals.length].type,
            shard: 0, need: 20, unlocked: false, idx: -1,
        }));

        const cols = 4, gap = 12, cardW = (pw - 32 - gap * (cols - 1)) / cols, cardH = cardW * 1.28;
        heroes.forEach((h, i) => {
            const col = i % cols, row = Math.floor(i / cols);
            const x = -((cols - 1) * (cardW + gap)) / 2 + col * (cardW + gap);
            const y = top - 20 - cardH / 2 - row * (cardH + gap);
            const card = this.mk('HeroCard' + i, panel, x, y, cardW, cardH);
            const cg = card.addComponent(Graphics);
            cg.fillColor = new Color().fromHEX(h.unlocked ? (h.star >= 3 ? '#8E5FC0' : '#4F8FD0') : '#8A7358');
            cg.roundRect(-cardW / 2, -cardH / 2, cardW, cardH, 10); cg.fill();
            const hc = new Color().fromHEX('#FFFFFF'); hc.a = 100;
            cg.strokeColor = hc; cg.lineWidth = 2;
            cg.roundRect(-cardW / 2, -cardH / 2, cardW, cardH, 10); cg.stroke();
            // 立绘
            const art = this.mk('HArt', card, 0, 6, cardW - 8, cardH - 44);
            this.spr(art, h.portrait, cardW - 8, cardH - 44);
            if (!h.unlocked) {
                const veil = this.mk('HVeil', card, 0, 6, cardW - 8, cardH - 44);
                this.rect(veil, '#141820', 165, 10);
            }
            // 左上兵种图标
            const tp = this.mk('HType', card, -cardW / 2 + 18, cardH / 2 - 18, 30, 30);
            this.rect(tp, '#1A2230', 230, 15); this.lab(tp, h.type.slice(0, 1), 15, '#F5C542');
            // 左上等级
            this.lab(this.mk('HLv', card, -cardW / 2 + 40, cardH / 2 - 18, 80, 28), h.lv + '级', 15, '#FFF3DC');
            // 底部星级
            const stars = h.star > 0 ? '★'.repeat(Math.min(5, h.star)) : '☆☆☆☆☆';
            this.lab(this.mk('HStar', card, 0, -cardH / 2 + 16, cardW, 24), stars, 15, '#F5C542');
            // 碎片进度条 + need
            const barW = cardW - 20;
            const pb = this.mk('HProg', card, 0, -cardH / 2 - 4, barW, 8);
            const pg = pb.addComponent(Graphics);
            pg.fillColor = new Color().fromHEX('#1A2230'); pg.roundRect(-barW / 2, -4, barW, 8, 4); pg.fill();
            const ratio = Math.max(0, Math.min(1, h.shard / h.need));
            if (ratio > 0) { pg.fillColor = new Color().fromHEX('#5FD06A'); pg.roundRect(-barW / 2, -4, barW * ratio, 8, 4); pg.fill(); }
            this.lab(this.mk('HFrag', card, cardW / 2 - 26, -cardH / 2 + 22, 48, 20), `${h.shard}/${h.need}`, 12, '#FFF3DC');
            // 红点（可招募/有新）
            if (!h.unlocked) { const d = this.mk('HDot', card, cardW / 2 - 12, cardH / 2 - 12, 14, 14); this.rect(d, '#E2413A', 255, 7); }
            card.on(Node.EventType.TOUCH_END, (e: EventTouch) => {
                e.propagationStopped = true;
                if (h.unlocked && h.idx >= 0) this.openCommanderSelect(h.idx);
                else { this.closeModule(); this.openGacha(); }
            }, this);
        });

        const footY = -ph / 2 + 50;
        UiKit.mkButton(panel, 'Recruit', -92, footY, 182, 60, '英雄招募', () => { this.closeModule(); this.openGacha(); }, '#2BA6C4');
        UiKit.mkButton(panel, 'ShopGo', 92, footY, 182, 60, '前往商店', () => this.openShopView(), '#7A563C');
    }

    /** 商店页（参考图3）：倒计时横幅 + 3 列折扣商品 + 底部分类标签 */
    openShopView() {
        this.closeModule();
        const panel = this.openModalPanel('ShopView', 720, 1260);
        const pw = panel.getComponent(UITransform).width;
        const ph = panel.getComponent(UITransform).height;
        this.rect(panel, '#E8D6B2', 255, 18);
        const top = this.refPageHeader(panel, '商店', '💎 ' + this.fmt(this.res.gem), () => this.log('充值：钻石'));

        // 倒计时横幅
        const banner = this.mk('Refresh', panel, 0, top - 40, pw - 32, 54);
        this.rect(banner, '#C99A5E', 255, 12);
        this.lab(banner, '下次刷新：⏱ 1天 09:49:42', 19, '#FFF3DC');

        const cats = ['统帅商店','争霸赛商店','神剑商店','钻石商店'];
        const cur = (this as any)._shopTab || '统帅商店';
        type Good = { key: string; badge: string; disc: number; status: string; price: number; name: string; gain: () => void };
        const goods: Good[] = [
            { key:'map_res_food', badge:'1万', disc:60, status:'剩余：200', price:2, name:'食物', gain:()=>{ this.res.food += 10000; } },
            { key:'map_res_wood', badge:'1万', disc:60, status:'剩余：200', price:2, name:'木材', gain:()=>{ this.res.wood += 10000; } },
            { key:'map_res_stone', badge:'1万', disc:60, status:'统帅2级解锁', price:2, name:'石料', gain:()=>{ this.res.stone += 10000; } },
            { key:'map_res_gold', badge:'1万', disc:67, status:'统帅2级解锁', price:2, name:'金币', gain:()=>{ this.res.gold += 10000; } },
            { key:'mat_iron', badge:'10', disc:50, status:'统帅3级解锁', price:2, name:'铁锭', gain:()=>{ this.materials.iron += 10; } },
            { key:'iso_castle_v2_alpha', badge:'1', disc:50, status:'统帅3级解锁', price:2, name:'宝箱', gain:()=>{ this.res.gem += 200; } },
            { key:'book', badge:'1', disc:50, status:'统帅4级解锁', price:2, name:'经验书', gain:()=>{ this.heroShards.iron = (this.heroShards.iron||0)+10; } },
            { key:'spd_build', badge:'5分钟', disc:40, status:'统帅5级解锁', price:2, name:'加速', gain:()=>{ this.speedups += 1; } },
            { key:'mat_crystal', badge:'1', disc:50, status:'统帅5级解锁', price:2, name:'晶簇', gain:()=>{ this.materials.crystal += 5; } },
            { key:'equip_helmet', badge:'1', disc:50, status:'统帅6级解锁', price:2, name:'装备', gain:()=>{ this.materials.iron += 5; } },
            { key:'map_res_food', badge:'5000', disc:40, status:'剩余：88', price:2, name:'食物', gain:()=>{ this.res.food += 5000; } },
            { key:'map_flag', badge:'1', disc:50, status:'剩余：36', price:2, name:'旗帜', gain:()=>{ this.log('联盟旗帜'); } },
        ];

        const cols = 3, gap = 14, cardW = (pw - 32 - gap * (cols - 1)) / cols, cardH = cardW * 1.18;
        goods.forEach((gd, i) => {
            const col = i % cols, row = Math.floor(i / cols);
            const x = -((cols - 1) * (cardW + gap)) / 2 + col * (cardW + gap);
            const y = top - 84 - cardH / 2 - row * (cardH + gap);
            const card = this.refGradCard(panel, 'Good' + i, x, y, cardW, cardH, '#FBF1D8', '#EAD3A6', 12);
            // 折扣角标
            const disc = this.mk('Disc', card, -cardW / 2 + 34, cardH / 2 - 20, 60, 40);
            const dg = disc.addComponent(Graphics);
            dg.fillColor = new Color().fromHEX('#D64538'); dg.circle(0, 0, 24); dg.fill();
            this.lab(disc, gd.disc + '%', 14, '#FFFFFF');
            // 图标 + 数量角标
            this.spr(this.mk('GIcon', card, 0, 12, cardW * 0.58, cardW * 0.58), gd.key, cardW * 0.58, cardW * 0.58);
            const qb = this.mk('GQty', card, cardW / 2 - 30, cardH / 2 - 40, 52, 30);
            this.rect(qb, '#1A2230', 230, 15); this.lab(qb, gd.badge, 14, '#FFFFFF');
            // 状态
            this.lab(this.mk('GStatus', card, 0, -cardH / 2 + 40, cardW - 8, 24), gd.status, 15, '#6B4A32');
            // 价格
            const price = this.mk('GPrice', card, 0, -cardH / 2 + 12, cardW - 8, 32);
            this.rect(price, '#B08A62', 235, 14);
            this.lab(price, '💎 ' + gd.price, 18, '#FFFFFF');
            card.on(Node.EventType.TOUCH_END, (e: EventTouch) => {
                e.propagationStopped = true;
                if (this.res.gem < gd.price) { this.log('钻石不足'); return; }
                this.res.gem -= gd.price; gd.gain(); this.updateRes();
                this.log(`购买 ${gd.name} 成功`); this.openShopView();
            }, this);
        });

        // 底部分类标签
        const tabY = -ph / 2 + 40, tabW = (pw - 28) / cats.length;
        cats.forEach((c, i) => {
            const x = -((cats.length - 1) * tabW) / 2 + i * tabW;
            const on = cur === c;
            const tb = this.mk('ShopCat' + i, panel, x, tabY, tabW - 6, 56);
            this.rect(tb, on ? '#C9905A' : '#B08A62', 255, 12);
            this.lab(tb, c, 18, on ? '#FFFFFF' : '#F6EAD0');
            this.btn(tb, () => {
                (this as any)._shopTab = c;
                this.log(`切换到 ${c}${c === cur ? '' : '（商品数据演示）'}`);
                this.openShopView();
            });
        });
    }

    // 底部主菜单信息面板（统帅/出征/赛季，本地演示）
    // ================= 联盟面板（信息 / 功能 / 科技 / 旗帜 / 服务端领土） =================
    openAlliancePanel() {
        this.closeModule();
        const panel = this.openModalPanel('AlliancePanel', 640, 760);
        const contentTop = this.panelHeader(panel, '联盟', `${this.unionName} · 联盟等级 Lv.${this.allianceLv} · 成员 ${this.allianceMembers}`);
        const pw = panel.getComponent(UITransform).width;
        const rowW = pw - 52;
        const left = -rowW / 2;

        // 联盟信息卡
        const card = this.mk('AllianceCard', panel, 0, contentTop - 52, rowW, 96);
        this.rect(card, UITheme.color.panelAlt, 225, 16);
        this.textNode(card, 'AN', left + 20, 26, rowW - 40, 28, `${this.unionName}  Lv.${this.allianceLv}`, 18, UITheme.color.gold);
        this.textNode(card, 'AD', left + 20, -2, rowW - 40, 22, `公告：${this.allianceNotice}`, 11, UITheme.color.dim);
        const stats: [string, string, string][] = [
            ['成员', `${this.allianceMembers}/50`, UITheme.color.text],
            ['旗帜', `${this.flags.length} 面`, UITheme.color.cyan],
            ['贡献', this.fmt(this.allianceCredits), UITheme.color.gold],
            ['今日捐献', `${this.allianceDonations}/5`, UITheme.color.green],
        ];
        stats.forEach(([k, v, hex], i) => {
            const cx = left + rowW / 8 + i * rowW / 4;
            this.textNode(card, 'AK' + i, cx, -28, rowW / 4 - 8, 20, k, 10, UITheme.color.dim, Label.HorizontalAlign.CENTER);
            this.textNode(card, 'AV' + i, cx, -48, rowW / 4 - 8, 22, v, 14, hex, Label.HorizontalAlign.CENTER);
        });

        // 联盟功能网格（2 x 3）
        UiKit.sectionTitle(panel, '联盟功能', left + 8, contentTop - 122, rowW - 16);
        const canDonate = this.res.gold >= 1000 && this.allianceDonations < 5;
        const tiles: [string, string, Function, boolean][] = [
            ['捐献', canDonate ? '1000 金币 → 100 贡献' : '今日已捐满/金币不足', () => {
                if (this.res.gold < 1000 || this.allianceDonations >= 5) return;
                this.res.gold -= 1000; this.allianceDonations++; this.allianceCredits += 100;
                this.updateRes(); this.log('联盟捐献成功，贡献 +100'); this.openAlliancePanel();
            }, canDonate],
            ['帮助', '协助盟友加速建造', () => { this.allianceCredits += 10; this.log('已帮助盟友加速，贡献 +10'); this.openAlliancePanel(); }, true],
            ['成员', `${this.allianceMembers} 位领主在线`, () => {
                this.log(`联盟成员：${this.allianceMembers} 人（R5 盟主 1 · R4 官员 4 · 成员 ${this.allianceMembers - 5}）`);
            }, true],
            ['领土', '旗帜 / 要塞 / 科技', () => {
                if (!ExtModule.ready) { this.log('扩展配置尚未就绪'); return; }
                if (ServerSession.inRole) ExtUnionCommand.getInstance().proxy.requestTerritory();
                ExtUIRouter.open({ name: 'UnionTerritory' });
            }, ExtModule.ready],
            ['公告', '查看联盟公告', () => { this.log('联盟公告：' + this.allianceNotice); }, true],
            ['邮件', '给盟友发送邮件', () => { this.log('联盟邮件：已同步到服务端（离线演示）'); }, true],
        ];
        const tileW = (rowW - 16) / 3;
        tiles.forEach(([name, desc, cb, enabled], i) => {
            const col = i % 3, row = Math.floor(i / 3);
            const tx = left + 8 + tileW * (col + 0.5);
            const ty = contentTop - 162 - row * 66;
            const tile = this.mk('ATile' + i, panel, tx, ty, tileW - 8, 58);
            this.rect(tile, enabled ? UITheme.color.slot : UITheme.color.panelDeep, 240, 12);
            this.lab(this.mk('ATN' + i, tile, 0, 10, tileW - 16, 24), name, 15, enabled ? UITheme.color.text : UITheme.color.dim);
            const dl = this.lab(this.mk('ATD' + i, tile, 0, -13, tileW - 14, 18), desc, 10, UITheme.color.dim);
            dl.overflow = Label.Overflow.SHRINK;
            if (enabled) this.btn(tile, cb);
        });

        // 联盟科技
        UiKit.sectionTitle(panel, '联盟科技', left + 8, contentTop - 262, rowW - 16);
        const techDefs: [string, string, string][] = [
            ['gather', '采集加速', '全体成员采集速度 +4%/级'],
            ['attack', '部队攻击', '全体成员部队攻击 +3%/级'],
            ['build', '建造加速', '全体成员建造速度 +3%/级'],
        ];
        techDefs.forEach(([key, name, effect], i) => {
            const lv = this.allianceTech[key] || 0;
            const y = contentTop - 300 - i * 46;
            const row = this.mk('ATech' + i, panel, 0, y, rowW, 40);
            this.rect(row, UITheme.color.panelAlt, 210, 10);
            this.textNode(row, 'TN' + i, left + 14, 0, rowW * 0.34, 24, `${name}  Lv.${lv}`, 14, UITheme.color.text);
            this.textNode(row, 'TE' + i, left + rowW * 0.38, 0, rowW * 0.34, 22, effect, 11, UITheme.color.sub);
            const cost = 100 * (lv + 1);
            const can = this.allianceCredits >= cost && lv < 5;
            const up = this.mk('TU' + i, row, rowW / 2 - 58, 0, 92, 30);
            this.rect(up, can ? UITheme.color.slotActive : UITheme.color.disabled, 240, 8);
            this.lab(up, lv >= 5 ? '满级' : `${cost} 贡献`, 11, can ? '#FFFFFF' : UITheme.color.dim);
            if (can) this.btn(up, () => {
                this.allianceCredits -= cost;
                this.allianceTech[key] = lv + 1;
                this.log(`联盟科技「${name}」升至 Lv.${lv + 1}`);
                this.openAlliancePanel();
            });
        });

        // 联盟旗帜
        UiKit.sectionTitle(panel, '联盟旗帜', left + 8, contentTop - 448, rowW - 16);
        const flagRow = this.mk('AFlagRow', panel, 0, contentTop - 488, rowW, 44);
        this.rect(flagRow, UITheme.color.panelAlt, 210, 10);
        const flagText = this.flags.length
            ? `已建 ${this.flags.length} 面旗帜 · 领土圈覆盖主城周边`
            : '尚未建造旗帜，前往世界地图放置第一面旗帜';
        this.textNode(flagRow, 'AFT', left + 14, 0, rowW - 170, 22, flagText, 12, UITheme.color.text);
        const place = this.mk('AFB', flagRow, rowW / 2 - 70, 0, 116, 32);
        this.rect(place, UITheme.color.slotActive, 240, 8);
        this.lab(place, '放置旗帜', 12, '#FFFFFF');
        this.btn(place, () => {
            this.closeModule(); if (this.inCity) this.toggleCity();
            this.buildFlagMode = true; this.log('点击地图空地放置联盟旗帜');
        });

        // 底部操作
        const footY = -panel.getComponent(UITransform).height / 2 + 52;
        const gap = 10, footW = (rowW - gap) / 2;
        UiKit.mkButton(panel, 'AllianceTerritory', left + footW / 2, footY, footW, 50, '联盟领土（服务端）', () => {
            if (!ExtModule.ready) { this.log('扩展配置尚未就绪'); return; }
            if (ServerSession.inRole) ExtUnionCommand.getInstance().proxy.requestTerritory();
            ExtUIRouter.open({ name: 'UnionTerritory' });
        }, UITheme.color.slotActive);
        UiKit.mkButton(panel, 'AllianceMapSync', left + footW * 1.5 + gap, footY, footW, 50, '同步地图扩展状态', () => {
            if (!ExtModule.ready) { this.log('扩展配置尚未就绪'); return; }
            ExtMapCommand.getInstance().proxy.requestMapExt();
            this.log('已请求地图扩展状态同步');
        }, UITheme.color.slot);
    }

    openMainTab(kind: string) {
        this.closeModule();
        const panel = this.openModalPanel('MainTab_' + kind, 640, 760);
        const meta: Record<string, [string, string]> = {
            '统帅': ['武将', '上阵 1 名武将 · 等级/星级/碎片决定出征战力'],
            '出征': ['出征', '选择兵种与目标 · 行军与战斗由服务端结算'],
            '赛季': ['赛季', 'S1 · 维度裂隙 · 联盟领土与个人贡献'],
        };
        const [title, subtitle] = meta[kind] || [kind, ''];
        const contentTop = this.panelHeader(panel, title, subtitle);
        const pw = panel.getComponent(UITransform).width;
        const rowW = pw - 52;
        const left = -rowW / 2;

        if (kind === '统帅') {
            // 概要卡
            const sum = this.mk('Summary', panel, 0, contentTop - 40, rowW, 72);
            this.rect(sum, UITheme.color.panelAlt, 220, 14);
            const cols: [string, string, string][] = [
                ['战力', this.fmt(this.power), UITheme.color.gold],
                ['兵力', `${this.troops}/${this.troopCap()}`, UITheme.color.green],
                ['医院', `${this.hospital}/${this.hospitalCap}`, UITheme.color.cyan],
                ['科技', `经${this.research.economy} 军${this.research.military} 后${this.research.logistics}`, UITheme.color.sub],
            ];
            const colW = rowW / cols.length;
            cols.forEach(([label, value, hex], i) => {
                const cx = left + colW * (i + 0.5);
                this.textNode(sum, 'SL' + i, cx, 14, colW - 10, 22, label, 11, UITheme.color.dim, Label.HorizontalAlign.CENTER);
                this.textNode(sum, 'SV' + i, cx, -12, colW - 10, 26, value, 16, hex, Label.HorizontalAlign.CENTER);
            });
            UiKit.sectionTitle(panel, '武将编成', left + 8, contentTop - 106, rowW - 16);
            this.generals.forEach((g, i) => {
                const y = contentTop - 168 - i * 100;
                const row = this.mk('GR' + i, panel, 0, y, rowW, 92);
                this.rect(row, g.on ? UITheme.color.slotActive : UITheme.color.panelAlt, g.on ? 235 : 215, 14);
                const av = this.mk('GA' + i, row, left + 50, 0, 68, 68);
                const ag = av.addComponent(Graphics);
                ag.fillColor = new Color().fromHEX(g.hex); ag.circle(0, 0, 32); ag.fill();
                ag.strokeColor = new Color().fromHEX(UITheme.color.gold); ag.lineWidth = 2; ag.circle(0, 0, 32); ag.stroke();
                this.lab(av, g.name.slice(0, 1), 24, '#F5EFE0');
                const star = '★'.repeat(Math.max(0, Math.min(5, g.star)));
                this.textNode(row, 'GN' + i, left + 96, 22, rowW - 320, 26, `${g.name}  Lv.${g.lv}`, 17, UITheme.color.text);
                this.textNode(row, 'GS' + i, left + 96, -2, rowW - 320, 22, `${star}  ${g.type}`, 13, UITheme.color.gold);
                this.textNode(row, 'GK' + i, left + 96, -25, rowW - 320, 22, g.skill, 12, UITheme.color.sub);
                this.textNode(row, 'GP' + i, rowW / 2 - 210, 18, 90, 24, '战力 ' + this.fmt(g.power + g.lv * 150), 13, UITheme.color.cyan, Label.HorizontalAlign.RIGHT);
                const detail = this.mk('GD' + i, row, rowW / 2 - 158, -18, 78, 38);
                this.rect(detail, UITheme.color.slot, 235, 9);
                this.lab(detail, '详情', 13, UITheme.color.text);
                this.btn(detail, () => this.openHeroDetail(g.id));
                const tog = this.mk('GT' + i, row, rowW / 2 - 58, -18, 92, 38);
                this.rect(tog, g.on ? UITheme.color.green : UITheme.color.disabled, 240, 9);
                this.lab(tog, g.on ? '已上阵' : '上阵', 13, g.on ? '#FFFFFF' : UITheme.color.sub);
                this.btn(tog, () => {
                    if (g.on) { g.on = false; if (this.activeGeneralId === g.id) this.activeGeneralId = null; }
                    else { this.generals.forEach(x => x.on = false); g.on = true; this.activeGeneralId = g.id; }
                    this.log(`${g.name} ${g.on ? '上阵' : '下阵'}`);
                    this.saveGame();
                    this.openMainTab('统帅');
                });
            });
            const footY = -panel.getComponent(UITransform).height / 2 + 52;
            const gap = 8, footW = (rowW - gap * 2) / 3;
            UiKit.mkButton(panel, 'Gacha', left + footW / 2, footY, footW, 48, '英雄招募', () => this.openGacha(), UITheme.color.slotActive);
            UiKit.mkButton(panel, 'Shop', left + footW * 1.5 + gap, footY, footW, 48, '积分商店', () => this.openPointsShop(), UITheme.color.slot);
            UiKit.mkButton(panel, 'Story', left + footW * 2.5 + gap * 2, footY, footW, 48, '剧情回放', () => this.openStorylet(), UITheme.color.slot);
        } else if (kind === '出征') {
            const active = this.marches;
            // 概要卡：兵力 / 兵种 / 加成 / 队列
            const sum = this.mk('Summary', panel, 0, contentTop - 40, rowW, 76);
            this.rect(sum, UITheme.color.panelAlt, 220, 14);
            const cols: [string, string, string][] = [
                ['可用兵力', `${this.troops}/${this.troopCap()}`, UITheme.color.green],
                ['当前兵种', this.troopType, UITheme.color.gold],
                ['兵种加成', `+${this.troopBonus()}%`, UITheme.color.cyan],
                ['行军队列', `${active.length}/5`, UITheme.color.text],
            ];
            const colW = rowW / cols.length;
            cols.forEach(([label, value, hex], i) => {
                const cx = left + colW * (i + 0.5);
                this.textNode(sum, 'SL' + i, cx, 16, colW - 10, 22, label, 11, UITheme.color.dim, Label.HorizontalAlign.CENTER);
                this.textNode(sum, 'SV' + i, cx, -12, colW - 10, 26, value, 16, hex, Label.HorizontalAlign.CENTER);
            });

            // 出征兵种（四选一，含简要定位）
            UiKit.sectionTitle(panel, '出征兵种', left + 8, contentTop - 108, rowW - 16);
            const troopInfo: Record<string, string> = {
                '步兵': '高防前排', '弓兵': '均衡输出', '骑兵': '高速突袭', '攻城车': '高攻高载',
            };
            const chipW = (rowW - 18) / this.troopTypes.length;
            this.troopTypes.forEach((t, i) => {
                const bx = left + 9 + chipW * (i + 0.5);
                const on = this.troopType === t;
                const b = this.mk('TB' + i, panel, bx, contentTop - 152, chipW - 8, 62);
                this.rect(b, on ? UITheme.color.slotActive : UITheme.color.slot, 240, 12);
                this.lab(this.mk('TBN' + i, b, 0, 11, chipW - 12, 24), t, 15, on ? '#FFFFFF' : UITheme.color.sub);
                this.lab(this.mk('TBD' + i, b, 0, -13, chipW - 12, 18), troopInfo[t] || '', 10, on ? '#E6F2FF' : UITheme.color.dim);
                this.btn(b, () => { this.troopType = t; this.log('出征兵种：' + t); this.openMainTab('出征'); });
            });

            // 快捷出征：自动挑选最近的资源点 / 野蛮人 / 敌城
            UiKit.sectionTitle(panel, '快捷出征', left + 8, contentTop - 212, rowW - 16);
            const nearest = (pred: (o: MapObj) => boolean): { o: MapObj; d: number } => {
                let best: MapObj = null, bd = Infinity;
                this.objs.forEach(o => {
                    if (!pred(o)) return;
                    const d = Math.hypot(o.x - this.cityPos.x, o.y - this.cityPos.y);
                    if (d < bd) { bd = d; best = o; }
                });
                return { o: best, d: bd };
            };
            const quick: [string, MapObj, number, string, string][] = [];
            const q1 = nearest(o => o.kind === 'res' && o.data && o.data.resType === 'food');
            if (q1.o) quick.push(['采集 · 粮田', q1.o, q1.d, 'gather', UITheme.color.green]);
            const q2 = nearest(o => o.kind === 'barb');
            if (q2.o) quick.push(['讨伐 · 野蛮人', q2.o, q2.d, 'attack', '#E2413A']);
            const q3 = nearest(o => o.kind === 'enemy');
            if (q3.o) quick.push(['攻城 · 敌方主城', q3.o, q3.d, 'attack', UITheme.color.gold]);
            const launch = (o: MapObj, action: string) => {
                this.closeModule();
                if (this.inCity) this.toggleCity();
                this.sendMarch(o, action);
            };
            quick.forEach(([name, o, d, action, hex], i) => {
                const y = contentTop - 252 - i * 46;
                const row = this.mk('QR' + i, panel, 0, y, rowW, 40);
                this.rect(row, UITheme.color.panelDeep, 200, 10);
                this.textNode(row, 'QN' + i, left + 14, 0, rowW * 0.42, 22, `${name}  Lv.${o.level}`, 13, UITheme.color.text);
                this.textNode(row, 'QC' + i, left + rowW * 0.44, 0, rowW * 0.3, 20, `(${o.x},${o.y}) · 距 ${Math.round(d)}`, 10, UITheme.color.dim);
                const go = this.mk('QB' + i, row, rowW / 2 - 52, 0, 84, 30);
                this.rect(go, hex, 235, 8);
                this.lab(go, action === 'gather' ? '采集' : '出征', 12, '#FFFFFF');
                this.btn(go, () => launch(o, action));
            });

            // 行军队列
            UiKit.sectionTitle(panel, '行军队列', left + 8, contentTop - 392, rowW - 16);
            if (active.length === 0) {
                const empty = this.mk('Empty', panel, 0, contentTop - 434, rowW, 56);
                this.rect(empty, UITheme.color.panelDeep, 170, 12);
                this.lab(empty, '暂无行军 · 点击上方快捷出征或地图目标发起行军', 12, UITheme.color.dim);
            } else {
                active.slice(0, 3).forEach((m, i) => {
                    const y = contentTop - 434 - i * 48;
                    const act = m.returning ? '返回' : m.action === 'gather' ? '采集' : m.action === 'attack' ? '攻击' : '集结';
                    const pct = m.server ? Math.min(1, m.t) : m.gathering ? (m.loadCap > 0 ? Math.min(1, m.gathered / m.loadCap) : 0) : Math.min(1, m.t);
                    const row = this.mk('MR' + i, panel, 0, y, rowW, 42);
                    this.rect(row, UITheme.color.panelAlt, 220, 10);
                    this.textNode(row, 'ML', left + 14, 8, rowW - 160, 20, `${act}中 · ${m.server ? '服务端行军' : '本地行军'} · 兵力 ${m.troops}`, 12, UITheme.color.text);
                    this.textNode(row, 'MP', rowW / 2 - 14 - 90, 8, 90, 20, `${Math.floor(pct * 100)}%`, 13, UITheme.color.gold, Label.HorizontalAlign.RIGHT);
                    const bar = this.mk('MB', row, 0, -11, rowW - 28, 6);
                    const bg = bar.addComponent(Graphics);
                    bg.fillColor = new Color().fromHEX(UITheme.color.panelDeep); bg.roundRect(-(rowW - 28) / 2, -3, rowW - 28, 6, 3); bg.fill();
                    bg.fillColor = new Color().fromHEX(m.server ? UITheme.color.green : UITheme.color.gold);
                    if (pct > 0) bg.roundRect(-(rowW - 28) / 2, -3, Math.max(6, (rowW - 28) * pct), 6, 3); bg.fill();
                });
            }
            const footY = -panel.getComponent(UITransform).height / 2 + 52;
            const gap = 10, footW = (rowW - gap) / 2;
            UiKit.mkButton(panel, 'ToWorld', left + footW / 2, footY, footW, 50, '前往世界地图', () => {
                this.closeModule(); if (this.inCity) this.toggleCity();
            }, UITheme.color.slotActive);
            UiKit.mkButton(panel, 'War', left + footW * 1.5 + gap, footY, footW, 50, '战报', () => this.openServerReports(), UITheme.color.slot);
        } else if (kind === '赛季') {
            // 赛季阶段：按个人战力推进（离线演示），联机以服务端为准
            const stageNames = ['开拓', '争锋', '裂变', '结算'];
            const stage = Math.max(0, Math.min(3, this.seasonStage || Math.floor(this.power / 8000)));
            const card = this.mk('SeasonCard', panel, 0, contentTop - 70, rowW, 136);
            this.rect(card, UITheme.color.panelAlt, 225, 16);
            this.textNode(card, 'SN', left + 20, 46, rowW - 40, 28, 'S1 · 维度裂隙', 19, UITheme.color.gold);
            this.textNode(card, 'SD', left + 20, 20, rowW - 40, 22, '赛季时间：本地演示 · 联机由服务端结算', 11, UITheme.color.dim);
            const sx0 = left + 40, sx1 = left + rowW - 40;
            const stepW = (sx1 - sx0) / (stageNames.length - 1);
            const lineY = -8;
            const line = this.mk('SLine', card, 0, lineY, rowW - 80, 6);
            const lg = line.addComponent(Graphics);
            lg.fillColor = new Color().fromHEX(UITheme.color.panelDeep); lg.roundRect(-(rowW - 80) / 2, -3, rowW - 80, 6, 3); lg.fill();
            lg.fillColor = new Color().fromHEX(UITheme.color.gold);
            const progW = Math.max(6, (rowW - 80) * (stage / (stageNames.length - 1)));
            lg.roundRect(-(rowW - 80) / 2, -3, progW, 6, 3); lg.fill();
            stageNames.forEach((name, i) => {
                const px = sx0 + stepW * i;
                const dot = this.mk('SDot' + i, card, px, lineY, 22, 22);
                const dg = dot.addComponent(Graphics);
                dg.fillColor = new Color().fromHEX(i <= stage ? UITheme.color.gold : UITheme.color.disabled);
                dg.circle(0, 0, 8); dg.fill();
                this.lab(this.mk('SDT' + i, card, px, lineY - 28, 90, 20), name, 11, i <= stage ? UITheme.color.text : UITheme.color.dim);
            });

            // 个人赛季数据
            const stats: [string, string, string][] = [
                ['个人贡献', this.fmt(this.allianceCredits), UITheme.color.gold],
                ['联盟旗帜', `${this.flags.length} 面`, UITheme.color.cyan],
                ['赛季战功', this.fmt(this.power), UITheme.color.green],
                ['赛季排名', `#${Math.max(1, 500 - this.power / 100 | 0)}`, UITheme.color.text],
            ];
            const sum = this.mk('SeasonSum', panel, 0, contentTop - 174, rowW, 60);
            this.rect(sum, UITheme.color.panelDeep, 210, 12);
            stats.forEach(([k, v, hex], i) => {
                const cx = left + (rowW / 4) * (i + 0.5);
                this.textNode(sum, 'SK' + i, cx, 12, rowW / 4 - 10, 20, k, 10, UITheme.color.dim, Label.HorizontalAlign.CENTER);
                this.textNode(sum, 'SV' + i, cx, -12, rowW / 4 - 10, 24, v, 15, hex, Label.HorizontalAlign.CENTER);
            });

            // 赛季任务（3 条，可领取本地奖励）
            UiKit.sectionTitle(panel, '赛季任务', left + 8, contentTop - 222, rowW - 16);
            const captured = this.objs.filter(o => o.data && o.data.captured).length;
            const seasonTasks: [string, string, number, number, number][] = [
                ['season_credit', '个人贡献达到 300', Math.min(this.allianceCredits, 300), 300, 100],
                ['season_flag', '联盟旗帜达到 2 面', Math.min(this.flags.length, 2), 2, 120],
                ['season_cap', '占领 1 处关卡 / 圣所', Math.min(captured, 1), 1, 150],
            ];
            seasonTasks.forEach(([id, label, cur, need, reward], i) => {
                const y = contentTop - 262 - i * 46;
                const done = cur >= need;
                const claimed = !!this.seasonClaimed[id];
                const row = this.mk('ST' + i, panel, 0, y, rowW, 40);
                this.rect(row, UITheme.color.panelAlt, 210, 10);
                this.textNode(row, 'STL' + i, left + 14, 8, rowW * 0.52, 20, label, 12, UITheme.color.text);
                this.textNode(row, 'STP' + i, left + 14, -10, rowW * 0.52, 16, `${cur}/${need}`, 10, done ? UITheme.color.green : UITheme.color.dim);
                const btn = this.mk('STB' + i, row, rowW / 2 - 56, 0, 92, 28);
                this.rect(btn, claimed ? UITheme.color.disabled : done ? UITheme.color.green : UITheme.color.slot, 235, 8);
                this.lab(btn, claimed ? '已领取' : done ? `领取 ${reward}` : '进行中', 11, claimed || !done ? UITheme.color.dim : '#FFFFFF');
                if (done && !claimed) this.btn(btn, () => {
                    this.seasonClaimed[id] = true;
                    this.res.gem += reward;
                    this.addPoints(Math.floor(reward * 1.5), '赛季');
                    this.updateRes();
                    this.log(`赛季任务奖励：宝石 +${reward}，积分 +${Math.floor(reward * 1.5)}`);
                    this.openMainTab('赛季');
                });
            });

            // 赛季排行（本盟与两个示例盟对比）
            UiKit.sectionTitle(panel, '赛季排行', left + 8, contentTop - 370, rowW - 16);
            const board: [string, number, number, boolean][] = [
                ['苍穹盟', 12, 8600, false],
                ['赤焰军团', 9, 6400, false],
                [this.unionName, this.flags.length, this.allianceCredits, true],
            ];
            board.sort((a, b) => b[2] - a[2]);
            board.forEach(([name, flags, credit, mine], i) => {
                const y = contentTop - 410 - i * 44;
                const row = this.mk('SR' + i, panel, 0, y, rowW, 38);
                this.rect(row, mine ? UITheme.color.slotActive : UITheme.color.panelAlt, mine ? 220 : 200, 10);
                this.textNode(row, 'SRK' + i, left + 14, 0, 44, 22, `#${i + 1}`, 13, i === 0 ? UITheme.color.gold : UITheme.color.sub);
                this.textNode(row, 'SRN' + i, left + 60, 0, rowW * 0.46, 22, name + (mine ? '（本盟）' : ''), 13, mine ? '#FFFFFF' : UITheme.color.text);
                this.textNode(row, 'SRF' + i, left + rowW * 0.56, 0, rowW * 0.18, 20, `旗帜 ${flags}`, 11, UITheme.color.sub);
                this.textNode(row, 'SRC' + i, rowW / 2 - 120, 0, 110, 20, `贡献 ${this.fmt(credit)}`, 11, UITheme.color.cyan, Label.HorizontalAlign.RIGHT);
            });

            const footY = -panel.getComponent(UITransform).height / 2 + 52;
            const gap = 8, footW = (rowW - gap * 2) / 3;
            UiKit.mkButton(panel, 'SeasonAlliance', left + footW / 2, footY, footW, 48, '联盟', () => this.openAlliancePanel(), UITheme.color.slot);
            UiKit.mkButton(panel, 'SeasonReward', left + footW * 1.5 + gap, footY, footW, 48,
                this.seasonClaimed['final'] ? '奖励已领' : '赛季奖励', () => {
                    if (this.seasonClaimed['final']) { this.log('赛季奖励已领取。'); return; }
                    this.seasonClaimed['final'] = true;
                    this.res.gem += 300; this.addPoints(500, '赛季'); this.updateRes();
                    this.log('赛季奖励：宝石 +300，积分 +500'); this.openMainTab('赛季');
                }, this.seasonClaimed['final'] ? UITheme.color.disabled : UITheme.color.gold);
            UiKit.mkButton(panel, 'SeasonSettle', left + footW * 2.5 + gap * 2, footY, footW, 48, '赛季结算', () => {
                if (ServerSession.connected && ServerSession.loggedIn) {
                    ServerSession.send('action.seasonSettle', {}).then((r) => {
                        this.log(r && r.code === 0 ? '赛季结算已提交服务端。' : `赛季结算失败（${r && r.code}）`);
                    }).catch(() => this.log('服务器连接失败，赛季结算未提交。'));
                } else {
                    this.log('离线演示：赛季结算需连接服务器。');
                }
            }, UITheme.color.slotActive);
        }
    }

    // 右侧 AI 短剧入口 —— 打开真实视频播放器（章节列表 + 大屏播放 + 领奖）
    storyletPanel: Node = null;
    openStorylet() {
        this.closeModule();
        DramaPlayer.openChapters().catch(() => this.log('短剧播放器加载失败'));
    }

    tryBuildFlag(x: number, y: number): boolean {
        const near = this.flags.some(f => Math.hypot(f.x - x, f.y - y) < 3200) || Math.hypot(this.cityPos.x - x, this.cityPos.y - y) < 3200;
        if (!near) { this.log('旗帜必须与现有领土连通！'); this.floatText(x, y, '不连通', '#E85C5C'); return false; }
        if (this.res.gold < 20000) { this.log('金币不足20000。'); return false; }
        this.res.gold -= 20000; this.updateRes();
        this.addFlag(Math.round(x), Math.round(y));
        this.power += 200; this.updatePower();
        this.advanceMain('flag');
        this.saveGame();
        return true;
    }

    // ================= 存档 / 城市计时队列 / 产出 =================
    todayKey(): string {
        const d = new Date();
        return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
    }
    ensureDailyReset() {
        const today = this.todayKey();
        if (this.dailyDate === today) return;
        this.dailyDate = today;
        this.dailyCounts = {};
        this.dailyClaimed = {};
        this.saveGame();
    }
    resourceCap(): number {
        const hall = this.cityBuildings.find(b => b.kind === 'iso_hall');
        return 200000 + (hall ? hall.level : 1) * 100000;
    }
    troopCap(): number {
        const hall = this.cityBuildings.find(b => b.kind === 'iso_hall');
        return 5000 + (hall ? hall.level : 1) * 1000 + this.research.logistics * 200;
    }
    productionPerSec(): number {
        const base = this.cityBuildings.reduce((s, b) => s + b.level, 0) * 10;
        return Math.round(base * (1 + this.research.economy * 0.06));
    }
    updateBuildJob() {
        if (!this.buildJob || Date.now() < this.buildJob.endAt) return;
        // 服务端权威任务：完成由 city.facility.update / city.queue.push 推送驱动，本地不结算
        if (this.buildJob.server) return;
        const job = this.buildJob;
        const b = this.cityBuildings.find(x => x.kind === job.kind);
        this.buildJob = null;
        if (!b) { this.saveGame(); return; }
        b.level = Math.max(b.level, job.targetLevel);
        if (b.lvLabel) b.lvLabel.string = '' + b.level;
        this.power += 300; this.updatePower();
        this.dailyCounts.d_build = (this.dailyCounts.d_build || 0) + 1;
        this.log(`${job.name} 建造完成，升至 Lv.${b.level}，战力+300`);
        this.floatText(this.cityPos.x, this.cityPos.y, '建造完成!', '#5CD97A');
        if (this.buildPanel && this.inCity) this.updateBuildingPanel(b);
        this.refreshQueue();
        this.saveGame();
    }
    updateTrainJob() {
        if (!this.trainJob || Date.now() < this.trainJob.endAt) return;
        const job = this.trainJob;
        this.trainJob = null;
        this.troops += job.count; this.updateTroopLabel();
        this.log(`征兵完成，兵力+${job.count}`);
        if (this.buildPanel && this.inCity) {
            const b = this.cityBuildings.find(x => x.kind === 'iso_barracks');
            if (b) this.updateBuildingPanel(b);
        }
        this.refreshQueue();
        this.saveGame();
    }
    startBuildingUpgrade(b: any): boolean {
        if (this.buildJob) { this.log('建造队列忙碌中，请等待当前建筑完成。'); return false; }
        if (b.level >= 10) { this.log('建筑已达到最高等级。'); return false; }
        const cost = b.level * 2000;
        if (this.res.food < cost || this.res.wood < cost) { this.log('资源不足，无法升级。'); return false; }

        // 联机：走服务端 city.upFacility（服务端校验/扣资源/入队，随后 WS 推送进度与完成）
        const online = this.onlineCityId > 0;
        if (online) {
            const fType = FACILITY_BY_KIND[b.kind];
            if (fType === undefined) { this.log('该建筑暂不支持服务端升级。'); return false; }
            if (this.citySyncPending) { this.log('正在与服务器同步，请稍候。'); return false; }
            this.citySyncPending = true;
            const cid = this.onlineCityId;
            ServerSession.send('city.upFacility', { cityId: cid, fType }, 6000).then(r => {
                this.citySyncPending = false;
                if (r.code !== 0 || !r.msg) {
                    this.log(r.code > 0 ? `升级失败（错误码 ${r.code}）` : '服务器连接超时，升级未发起。');
                    this.updateBuildingPanel(b);
                    return;
                }
                this.applyRoleResToLocal(r.msg.role_res);
                this.applyServerTime(r.msg.server_time);
                if (r.msg.facility) this.applyServerFacilities([r.msg.facility]);
                if (Array.isArray(r.msg.queue)) this.applyServerQueue(r.msg.queue);
                this.log(`${b.name} 开始升级，完成后升至 Lv.${b.level + 1}`);
                this.updateBuildingPanel(b);
                this.refreshQueue();
            }).catch(() => {
                this.citySyncPending = false;
                this.log('服务器连接失败，升级未发起。');
                this.updateBuildingPanel(b);
            });
            return true;
        }

        // 离线演示：本地扣资源 + 本地倒计时
        this.res.food -= cost; this.res.wood -= cost;
        const duration = Math.round(60 * Math.pow(2.2, b.level - 1)) * 1000;
        this.buildJob = { kind: b.kind, name: b.name, targetLevel: b.level + 1, startAt: Date.now(), endAt: Date.now() + duration };
        this.updateRes();
        this.log(`${b.name} 开始升级，完成后升至 Lv.${b.level + 1}`);
        this.refreshQueue();
        this.saveGame();
        return true;
    }
    startTraining(): boolean {
        if (this.trainJob) { this.log('征兵队列忙碌中，请等待当前批次完成。'); return false; }
        if (this.troops + 500 > this.troopCap()) { this.log('兵力容量不足，请先升级主城。'); return false; }
        if (this.res.food < 1000) { this.log('食物不足。'); return false; }
        this.res.food -= 1000;
        this.trainJob = { count: 500, endAt: Date.now() + 30000 };
        this.updateRes();
        this.log('开始征兵，30 秒后完成 500 兵力');
        this.refreshQueue();
        this.saveGame();
        return true;
    }
    useBuildSpeedup(): boolean {
        if (!this.buildJob) return false;
        if (this.buildJob.server) { this.log('服务端升级由服务器权威计时，加速请通过道具系统使用。'); return false; }
        if (this.speedups <= 0) { this.log('没有通用加速道具。'); return false; }
        this.speedups--;
        this.buildJob.endAt = Math.max(Date.now(), this.buildJob.endAt - 60000);
        this.log('使用通用加速，建造时间 -60 秒');
        this.updateBuildJob();
        this.updateBuildingPanel();
        this.refreshQueue();
        this.saveGame();
        return true;
    }
    formatDuration(sec: number): string {
        const s = Math.max(0, Math.ceil(sec));
        return s >= 3600 ? `${Math.floor(s / 3600)}小时${Math.floor((s % 3600) / 60)}分` : s >= 60 ? `${Math.floor(s / 60)}分${s % 60}秒` : `${s}秒`;
    }
    saveGame() {
        if (!this.cityBuildings.length) return;
        try {
            const now = Date.now();
            const data = {
                version: 1, savedAt: now,
                res: { ...this.res }, power: this.power, troops: this.troops, vip: this.vip, points: this.points,
                generals: this.generals.map(g => ({ id: g.id, lv: g.lv, star: g.star, on: g.on, unlocked: g.unlocked })),
                heroShards: { ...this.heroShards }, materials: { ...this.materials }, speedups: this.speedups, forgeLevel: this.forgeLevel,
                research: { ...this.research }, signDay: this.signDay, signDate: this.signDate,
                hospital: this.hospital, hospitalCap: this.hospitalCap,
                mainChapter: this.mainChapter, mainStep: this.mainStep, mainCounts: { ...this.mainCounts }, mainTaskClaimed: { ...this.mainTaskClaimed },
                dailyDate: this.dailyDate, dailyCounts: { ...this.dailyCounts }, dailyClaimed: { ...this.dailyClaimed },
                city: this.cityBuildings.map(b => ({ kind: b.kind, level: b.level })),
                buildJob: this.buildJob, trainJob: this.trainJob,
                marches: this.marches.map(m => ({ troops: m.troops, gathered: m.gathered })),
                flags: this.flags.map(f => ({ x: f.x, y: f.y })),
                objects: this.objs.map(o => ({ id: o.id, amount: o.amount, captured: !!o.data?.captured })),
                bag: { ...this.bag }, activityClaimed: this.activityClaimed, visitedCity: this.visitedCity,
                allianceCredits: this.allianceCredits, allianceDonations: this.allianceDonations, taskClaimed: { ...this.taskClaimed },
            };
            sys.localStorage.setItem(this.saveKey, JSON.stringify(data));
            this.lastSavedAt = now;
        } catch (e) { console.warn('[ROK] save failed', e); }
    }
    loadGame() {
        try {
            const raw = sys.localStorage.getItem(this.saveKey);
            if (!raw) return;
            const s = JSON.parse(raw);
            if (!s || s.version !== 1) return;
            const offlineSec = Math.min(8 * 3600, Math.max(0, (Date.now() - (s.savedAt || Date.now())) / 1000));
            const num = (v: any, fallback = 0) => Number.isFinite(Number(v)) ? Number(v) : fallback;
            if (s.res) for (const k of Object.keys(this.res)) this.res[k] = num(s.res[k], this.res[k]);
            this.power = num(s.power, this.power); this.troops = num(s.troops, this.troops); this.vip = num(s.vip, this.vip); this.points = num(s.points, this.points);
            (s.generals || []).forEach((x: any) => {
                const g = this.generals.find(v => v.id === x.id);
                if (g) { g.lv = num(x.lv, g.lv); g.star = num(x.star, g.star); g.on = !!x.on; g.unlocked = x.unlocked !== undefined ? !!x.unlocked : g.unlocked; }
            });
            this.activeGeneralId = this.generals.find(g => g.on)?.id || null;
            this.heroShards = s.heroShards || {}; this.materials = { ...this.materials, ...(s.materials || {}) }; this.speedups = num(s.speedups, 0); this.forgeLevel = num(s.forgeLevel, 0);
            this.research = { ...this.research, ...(s.research || {}) };
            this.signDay = num(s.signDay, 0); this.signDate = s.signDate || '';
            this.hospital = num(s.hospital, 0); this.hospitalCap = num(s.hospitalCap, this.hospitalCap);
            this.mainChapter = num(s.mainChapter, 1); this.mainStep = num(s.mainStep, 0); this.mainCounts = s.mainCounts || {}; this.mainTaskClaimed = s.mainTaskClaimed || {};
            this.dailyDate = s.dailyDate || ''; this.dailyCounts = s.dailyCounts || {}; this.dailyClaimed = s.dailyClaimed || {};
            (s.city || []).forEach((x: any) => {
                const b = this.cityBuildings.find(v => v.kind === x.kind);
                if (b) { b.level = num(x.level, 1); if (b.lvLabel) b.lvLabel.string = '' + b.level; }
            });
            this.buildJob = s.buildJob || null; this.trainJob = s.trainJob || null;
            // 服务端任务不落本地存档；若读到旧的服务端任务则丢弃，由 WS 快照重新下发
            if (this.buildJob && this.buildJob.server) this.buildJob = null;
            const recalled = (s.marches || []).reduce((sum: number, m: any) => sum + num(m.troops, 0), 0);
            if (recalled > 0) { this.troops = Math.min(this.troopCap(), this.troops + recalled); this.log(`离线召回 ${recalled} 名出征部队`); }
            (s.flags || []).forEach((f: any) => {
                if (!this.flags.some(v => Math.hypot(v.x - f.x, v.y - f.y) < 10)) this.addFlag(f.x, f.y, true);
            });
            (s.objects || []).forEach((x: any) => {
                const o = this.objs.find(v => v.id === x.id);
                if (!o) return;
                o.amount = num(x.amount, o.amount);
                if (x.captured) this.markObjCaptured(o);
                if (o.kind === 'res' && o.amount <= 0) { o.node.destroy(); this.objs = this.objs.filter(v => v !== o); }
            });
            this.bag = { ...this.bag, ...(s.bag || {}) }; this.activityClaimed = !!s.activityClaimed; this.visitedCity = !!s.visitedCity;
            this.allianceCredits = num(s.allianceCredits, 0); this.allianceDonations = num(s.allianceDonations, 0); this.taskClaimed = s.taskClaimed || {};
            if (offlineSec > 0) {
                const rate = this.productionPerSec();
                this.res.food += rate * offlineSec; this.res.wood += rate * offlineSec;
                this.res.stone += rate * 0.6 * offlineSec; this.res.gold += rate * 0.4 * offlineSec;
                const heal = Math.min(this.hospital, Math.floor(rate * 0.04 * offlineSec));
                this.hospital -= heal; this.troops += heal;
                if (offlineSec > 60) this.log(`离线 ${this.formatDuration(offlineSec)}，已结算基地产出与伤兵恢复`);
            }
            this.lastSavedAt = Date.now();
            this.updateBuildJob(); this.updateTrainJob();
            this.updateRes(); this.updatePower(); this.updateTroopLabel(); this.refreshQueue();
            this.log('本地存档已读取');
        } catch (e) { console.warn('[ROK] load failed', e); }
    }
    production() {
        const rate = this.productionPerSec() * 5;
        this.res.food += rate; this.res.wood += rate; this.res.stone += Math.floor(rate * 0.6); this.res.gold += Math.floor(rate * 0.4);
        if (this.hospital > 0 && this.troops < this.troopCap()) {
            const heal = Math.min(this.hospital, this.troopCap() - this.troops, Math.max(10, Math.floor(rate * 0.2)));
            this.hospital -= heal; this.troops += heal;
        }
        this.updateRes(); this.updateTroopLabel();
        this.saveGame();
    }
    // ================= 聊天（城堡4级解锁 / 默认关闭 / 服务端 chat.* 权威） =================
    /** 本地城堡（主城）等级：离线取建筑角标，联机取服务端设施 */
    hallLevel(): number {
        const hall = this.cityBuildings.find(b => b.kind === 'iso_hall');
        let lv = hall ? hall.level : 1;
        if (this.serverFacilities && this.serverFacilities.length) {
            const f = this.serverFacilities.find((x: any) => Number(x.type) === 0); // 0=主城
            if (f) lv = Math.max(1, Number(f.level || 1));
        }
        return Math.max(1, lv);
    }
    /** 刷新解锁状态（本地城级判定；联机时再由服务端校正） */
    refreshChatUnlock(): void {
        const was = this.chatUnlocked;
        this.chatUnlocked = this.hallLevel() >= this.CHAT_UNLOCK_HALL_LV;
        if (this.chatUnlocked && !was) this.log(`主城达到 ${this.CHAT_UNLOCK_HALL_LV} 级，聊天功能已解锁！`);
        if (!this.chatUnlocked) this.chatOpen = false;
        this.renderChat();
    }
    /** 服务端权威查询聊天解锁（chat.unlock，失败时回退本地城级） */
    queryServerChatUnlock(): void {
        if (!ServerSession.connected || !ServerSession.loggedIn) return;
        ServerSession.send('chat.unlock', {}).then((r) => {
            const lv = r && r.msg && r.msg.hallLevel !== undefined ? Number(r.msg.hallLevel) : this.hallLevel();
            const req = r && r.msg && r.msg.requiredLevel !== undefined ? Number(r.msg.requiredLevel) : this.CHAT_UNLOCK_HALL_LV;
            this.CHAT_UNLOCK_HALL_LV = req > 0 ? req : 4;
            const was = this.chatUnlocked;
            this.chatUnlocked = lv >= this.CHAT_UNLOCK_HALL_LV;
            if (this.chatUnlocked && !was) this.log(`主城达到 ${this.CHAT_UNLOCK_HALL_LV} 级，聊天功能已解锁！`);
            if (!this.chatUnlocked) this.chatOpen = false;
            this.renderChat();
        }).catch(() => {});
    }
    startChat() {
        // 离线演示：仅在解锁后推送系统/联盟示例消息；联机后由 chat.history/chat.push 接管
        if (!this.chatUnlocked) return;
        const lines = ['[联盟]织网者: 把关一旗铺过去。', '[联盟]铁砧: 圣坛增益别叠加。', '[世界]路人甲: 金矿Lv5好肥。', '[联盟]盟主: 集结野蛮人Lv5！', '[系统]采集速度+10%生效。'];
        let i = 0;
        const push = () => {
            if (!this.chatUnlocked) return;
            this.pushChatLine(lines[i % lines.length]); i++;
        };
        push(); push(); push();
        this.schedule(push, 6);
    }
    /** 追加一条聊天（去重上限 40 条，供面板展示） */
    pushChatLine(text: string): void {
        this.chatLines.push(text);
        if (this.chatLines.length > 40) this.chatLines.shift();
        this.renderChat();
        if (this.chatOpen) this.renderChatPanel();
    }
    /** 服务端聊天推送 chat.push */
    private onServerChatPush(packet: any): void {
        const m = extPayload(packet);
        const msg = m && m.msg ? m : m;
        if (!msg || !msg.msg) return;
        const tag = msg.type === 1 ? '[联盟]' : '[世界]';
        const who = msg.nickName || ('玩家' + msg.rid);
        this.pushChatLine(`${tag}${who}: ${msg.msg}`);
    }
    /** 底部任务条下方的聊天条（参考主界面：左侧气泡图标 + 右侧两行频道消息，频道/昵称橙色、内容白色），点击展开面板 */
    renderChat() {
        if (!this.chatNode) return;
        this.chatNode.removeAllChildren();
        const w = this.chatNode.getComponent(UITransform).width;
        this.rect(this.chatNode, UITheme.color.panelDeep, 170, 10);
        // 左侧气泡图标（Graphics 绘制，无需额外位图）
        const dimmed = !this.chatUnlocked;
        const bubble = this.mk('Bubble', this.chatNode, -w / 2 + 42, 0, 56, 52);
        const bg = bubble.addComponent(Graphics);
        bg.fillColor = new Color().fromHEX(dimmed ? '#6E7F86' : '#D7DEE2');
        bg.roundRect(-24, -18, 48, 36, 12); bg.fill();
        bg.moveTo(-16, -18); bg.lineTo(0, -18); bg.lineTo(-16, -32); bg.close(); bg.fill();
        bg.fillColor = new Color().fromHEX(dimmed ? '#2A363B' : UITheme.color.panelDeep);
        for (let i = -1; i <= 1; i++) { bg.circle(i * 12, 0, 4); bg.fill(); }
        // 右侧文字区
        const textLeft = -w / 2 + 82;
        const textW = w - 82 - 14;
        if (!this.chatUnlocked) {
            const l = this.lab(this.mk('Lock', this.chatNode, textLeft + textW / 2, 14, textW, 30),
                `聊天 · 主城 ${this.CHAT_UNLOCK_HALL_LV} 级解锁（当前 ${this.hallLevel()} 级）`, 16, UITheme.color.dim);
            l.horizontalAlign = Label.HorizontalAlign.LEFT;
            const l2 = this.lab(this.mk('Lock2', this.chatNode, textLeft + textW / 2, -18, textW, 26),
                '达到等级后可与全服领主实时交流', 13, UITheme.color.dim);
            l2.horizontalAlign = Label.HorizontalAlign.LEFT;
        } else {
            const lines = this.chatLines.slice(-2);
            // 不足两行时用提示补齐，保持条高稳定（新的在上）
            while (lines.length < 2) lines.unshift('[世界]系统: 点击查看世界 / 联盟频道');
            lines.forEach((text, i) => this.buildChatRow(this.chatNode, textLeft, 22 - i * 40, textW, 36, i, text));
        }
        this.chatNode.off(Node.EventType.TOUCH_END);
        this.chatNode.on(Node.EventType.TOUCH_END, () => {
            if (!this.chatUnlocked) {
                this.log(`聊天需要主城达到 ${this.CHAT_UNLOCK_HALL_LV} 级，当前 ${this.hallLevel()} 级。`);
                return;
            }
            this.chatOpen ? this.closeChatPanel() : this.openChatPanel();
        }, this);
    }
    /** 聊天条单行：频道+昵称（橙）+ 内容（白） */
    private buildChatRow(parent: Node, x: number, y: number, w: number, h: number, idx: number, text: string): void {
        const m = /^\[(世界|联盟|系统)\]\s*([^:：]+)[:：]\s*(.*)$/.exec(text);
        const tag = m ? m[1] : '世界';
        const who = m ? m[2] : '';
        const body = m ? m[3] : text;
        const head = m ? `[${tag}] ${who}:` : '';
        const headColor = tag === '系统' ? '#FFD86B' : (tag === '联盟' ? '#8FD3FF' : '#FFA94D');
        const row = this.mk('Row' + idx, parent, x + w / 2, y, w, h);
        if (head) {
            const hw = Math.min(w * 0.42, Math.max(104, head.length * 16));
            const hl = this.lab(this.mk('H' + idx, row, -w / 2 + hw / 2, 0, hw, h), head, 16, headColor);
            hl.horizontalAlign = Label.HorizontalAlign.LEFT;
            hl.overflow = Label.Overflow.SHRINK;
            const bw = w - hw - 6;
            const bl = this.lab(this.mk('B' + idx, row, -w / 2 + hw + 6 + bw / 2, 0, bw, h), body, 16, '#F0F4F5');
            bl.horizontalAlign = Label.HorizontalAlign.LEFT;
            bl.overflow = Label.Overflow.SHRINK;
        } else {
            const bl = this.lab(this.mk('B' + idx, row, 0, 0, w, h), body, 16, '#F0F4F5');
            bl.horizontalAlign = Label.HorizontalAlign.LEFT;
            bl.overflow = Label.Overflow.SHRINK;
        }
    }
    /** 打开聊天面板（世界/联盟频道 + 历史 + 发送） */
    openChatPanel(): void {
        if (!this.chatUnlocked) return;
        this.chatOpen = true;
        this.renderChat();
        this.closeModule();
        const panel = this.openModalPanel('ChatPanel', 660, 900);
        const contentTop = this.panelHeader(panel, '聊天', `主城 ${this.hallLevel()} 级 · 世界 / 联盟`);
        const pw = panel.getComponent(UITransform).width, ph = panel.getComponent(UITransform).height;
        const rowW = pw - 52;
        // 频道标签
        const tabs: [string, string][] = [['world','世界'], ['union','联盟']];
        tabs.forEach(([id, name], i) => {
            const x = -rowW / 2 + 60 + i * 120;
            const on = this.chatChannel === id;
            const tb = this.mk('CTab' + i, panel, x, contentTop - 34, 108, 46);
            this.rect(tb, on ? UITheme.color.slotActive : UITheme.color.slot, 250, 10);
            this.lab(tb, name, 16, on ? '#FFFFFF' : UITheme.color.sub);
            this.btn(tb, () => { this.chatChannel = id as any; this.openChatPanel(); });
        });
        // 消息列表（最近 12 条）
        const listH = 520, listY = contentTop - 70 - listH / 2;
        const list = this.mk('ChatList', panel, 0, listY, rowW, listH);
        this.rect(list, UITheme.color.panelDeep, 235, 12);
        const shown = this.chatLines.slice(-12);
        if (!shown.length) {
            this.lab(this.mk('Empty', list, 0, 0, rowW - 20, 30), '暂无消息，发送第一条吧', 14, UITheme.color.dim);
        } else {
            shown.forEach((text, i) => {
                const y = listH / 2 - 26 - i * 42;
                const l = this.lab(this.mk('Msg' + i, list, 0, y, rowW - 20, 38), text, 14, UITheme.color.text);
                l.horizontalAlign = Label.HorizontalAlign.LEFT;
                l.overflow = Label.Overflow.SHRINK;
            });
        }
        // 输入区 + 发送
        const inputY = listY - listH / 2 - 34;
        const input = this.mk('ChatInput', panel, -84, inputY, rowW - 200, 52);
        this.rect(input, UITheme.color.panelAlt, 255, 10);
        const il = this.lab(this.mk('IT', input, 12, 0, rowW - 224, 44), this.chatInput || '输入聊天内容…', 15, this.chatInput ? UITheme.color.text : UITheme.color.dim);
        il.horizontalAlign = Label.HorizontalAlign.LEFT;
        il.overflow = Label.Overflow.SHRINK;
        // 点击输入：离线演示用快捷候选；联机可接系统键盘（Web 下 prompt）
        this.btn(input, () => {
            const t = sys.isBrowser && typeof window !== 'undefined' && typeof window.prompt === 'function'
                ? window.prompt('输入聊天内容', this.chatInput) : this.chatInput;
            if (t && t.trim()) { this.chatInput = t.trim(); this.openChatPanel(); }
        });
        UiKit.mkButton(panel, 'Send', rowW / 2 - 60, inputY, 108, 52, '发送', () => this.sendChat(), UITheme.color.slotActive);
        // 关闭面板
        const footY = -ph / 2 + 40;
        UiKit.mkButton(panel, 'ChatClose', 0, footY, 200, 50, '返回地图', () => this.closeChatPanel(), UITheme.color.slot);
        // 拉取历史（联机）
        if (ServerSession.connected && ServerSession.loggedIn) {
            ServerSession.send('chat.history', { type: this.chatChannel === 'union' ? 1 : 0 }).then((r) => {
                const msgs = r && r.msg && Array.isArray(r.msg.msgs) ? r.msg.msgs : [];
                if (!msgs.length) return;
                this.chatLines = msgs.map((m: any) => {
                    const tag = Number(m.type) === 1 ? '[联盟]' : '[世界]';
                    return `${tag}${m.nickName || ('玩家' + m.rid)}: ${m.msg}`;
                }).slice(-40);
                this.renderChatPanel();
            }).catch(() => {});
        }
    }
    /** 重绘聊天面板内容（保留滚动位置简化：整面板重建） */
    renderChatPanel(): void {
        if (this.chatOpen) this.openChatPanel();
    }
    /** 发送聊天：联机走 chat.chat，离线回显本地 */
    sendChat(): void {
        const text = (this.chatInput || '').trim();
        if (!text) { this.log('请输入聊天内容'); return; }
        this.chatInput = '';
        if (ServerSession.connected && ServerSession.loggedIn) {
            ServerSession.send('chat.chat', { type: this.chatChannel === 'union' ? 1 : 0, msg: text }).then((r) => {
                if (r && r.code !== 0) this.log('聊天发送失败（' + r.code + '）');
                else this.pushChatLine(`[${this.chatChannel === 'union' ? '联盟' : '世界'}]我: ${text}`);
            }).catch(() => this.pushChatLine(`[${this.chatChannel === 'union' ? '联盟' : '世界'}]我: ${text}`));
        } else {
            this.pushChatLine(`[${this.chatChannel === 'union' ? '联盟' : '世界'}]我: ${text}`);
        }
        this.openChatPanel();
    }
    closeChatPanel(): void {
        this.chatOpen = false;
        this.closeModule();
        this.renderChat();
    }

    // ================= 首次进入首页引导（仅首次，记住标记） =================
    private entryGuideKey = 'rok_entry_guide_v1';
    private entryGuidePage = 0;
    /** 首次进入首页时弹出介绍页，展示主界面核心区域；已完成则跳过 */
    maybeShowEntryGuide(): void {
        let done = false;
        try { done = typeof localStorage !== 'undefined' && localStorage.getItem(this.entryGuideKey) === '1'; } catch (e) {}
        if (done) return;
        this.openEntryGuide(0);
    }
    openEntryGuide(page = 0): void {
        this.closeModule();
        this.entryGuidePage = Math.max(0, Math.min(3, page));
        const panel = this.openModalPanel('EntryGuide', 720, 1240);
        const pw = panel.getComponent(UITransform).width, ph = panel.getComponent(UITransform).height;
        this.rect(panel, '#EAD9B5', 255, 18);
        const pages: { title: string; sub: string; icon: string; lines: string[] }[] = [
            { title: '欢迎来到维度觉醒', sub: '1 / 4 · 你的征途从这里开始', icon: 'iso_hall',
              lines: ['这是你的主城与世界地图。', '先熟悉界面，再一步步争霸天下。', '点击「下一步」继续认识主界面。'] },
            { title: '顶部资源与战力', sub: '2 / 4 · 经营的根基', icon: 'map_res_food',
              lines: ['顶部显示粮食、木材、石料、金币与宝石。', 'avatar 旁是战力与 VIP 等级。', '资源靠采集与建筑产出，用于升级与征兵。'] },
            { title: '建造与主线任务', sub: '3 / 4 · 成长的主线', icon: 'btn_build',
              lines: ['左下锤子进入建造，升级农田、伐木场、兵营。', '任务条显示升级队列与主线进度。', '随着主线推进解锁建筑与玩法。'] },
            { title: '世界、统帅与聊天', sub: '4 / 4 · 准备出征', icon: 'lord_avatar',
              lines: ['底部菜单可进入主城、统帅、出征、联盟、赛季。', '右侧按钮有背包、商店、任务、战报。', '聊天需主城升到 4 级解锁，默认关闭。'] },
        ];
        const cur = pages[this.entryGuidePage];
        // 顶部标题
        this.lab(this.mk('EGTitle', panel, 0, ph / 2 - 120, pw - 60, 54), cur.title, 32, '#3A2A1A');
        this.lab(this.mk('EGSub', panel, 0, ph / 2 - 172, pw - 60, 36), cur.sub, 18, '#6B4A32');
        // 图标区
        const art = this.mk('EGArt', panel, 0, 130, 300, 300);
        this.refGradCard(art, 'EGBg', 0, 0, 300, 300, '#FBF1D8', '#D9BE93', 20);
        this.spr(this.mk('EGIcon', art, 0, 0, 220, 220), cur.icon, 220, 220);
        // 说明文字
        cur.lines.forEach((line, i) => {
            this.lab(this.mk('EGLine' + i, panel, 0, -110 - i * 62, pw - 90, 48), '· ' + line, 19, '#3A2A1A');
        });
        // 页码圆点
        for (let i = 0; i < pages.length; i++) {
            const dot = this.mk('EGDot' + i, panel, -36 + i * 24, -ph / 2 + 150, 14, 14);
            this.rect(dot, i === this.entryGuidePage ? '#C4552E' : '#B08A62', 255, 7);
        }
        // 底部按钮：上一步 / 下一步(最后一步完成) / 跳过
        const by = -ph / 2 + 66;
        if (this.entryGuidePage > 0) {
            UiKit.mkButton(panel, 'EGPrev', -pw / 2 + 118, by, 150, 54, '上一步', () => this.openEntryGuide(this.entryGuidePage - 1), '#B08A62');
        }
        UiKit.mkButton(panel, 'EGNext', pw / 2 - 140, by, 200, 54,
            this.entryGuidePage >= pages.length - 1 ? '开始游戏' : '下一步',
            () => {
                if (this.entryGuidePage >= pages.length - 1) {
                    try { if (typeof localStorage !== 'undefined') localStorage.setItem(this.entryGuideKey, '1'); } catch (e) {}
                    this.closeModule();
                    this.log('引导完成，祝你早日一统天下。');
                } else this.openEntryGuide(this.entryGuidePage + 1);
            }, '#C4552E');
        UiKit.mkButton(panel, 'EGSkip', 0, by - 66, 160, 44, '跳过引导', () => {
            try { if (typeof localStorage !== 'undefined') localStorage.setItem(this.entryGuideKey, '1'); } catch (e) {}
            this.closeModule();
        }, '#8A6244');
    }
    log(s: string) {
        this.chatLines.push('[系统]' + s);
        if (this.chatLines.length > 40) this.chatLines.shift();
        this.renderChat();
        console.log('[ROK]', s);
    }
    drawMinimap() {
        if (!this.minimapG) return;
        const g = this.minimapG; g.clear();
        g.fillColor = new Color().fromHEX('#7DB85A'); g.rect(-60, -60, 120, 120); g.fill();
        const sx = 120 / WORLD_W, sy = 120 / WORLD_H;
        this.objs.forEach(o => {
            g.fillColor = new Color().fromHEX(o.kind === 'barb' ? '#C43A2A' : o.kind === 'enemy' ? (o.data?.captured ? '#2E6FD8' : '#E85C5C') : o.kind === 'flag' ? '#2E6FD8' : o.kind === 'res' ? '#F5C542' : '#9B5DE5');
            g.circle(o.x * sx - 60, o.y * sy - 60, o.kind === 'enemy' ? 3 : 2); g.fill();
        });
        g.fillColor = new Color().fromHEX('#FFFFFF'); g.circle(this.cityPos.x * sx - 60, this.cityPos.y * sy - 60, 3); g.fill();
        g.strokeColor = new Color().fromHEX('#FFFFFF'); g.lineWidth = 1;
        const size = this.viewSize();
        const vw = (size.width / this.zoom) * sx, vh = (size.height / this.zoom) * sy;
        g.rect(this.camPos.x * sx - 60 - vw / 2, this.camPos.y * sy - 60 - vh / 2, vw, vh); g.stroke();
    }
    refreshQueue() {
        if (!this.queueNode || !this.queueNode.isValid) return;
        this.updateServerStatus();
        this.updateActivityDot();
        const w = this.queueNode.getComponent(UITransform).width;
        // 队列条节点只创建一次，之后原地更新文字与 Graphics（避免每秒重建节点导致闪烁/刷新）
        if (!this.queueBg || !this.queueBg.isValid || this.queueBg.node !== this.queueNode) {
            this.queueBg = this.queueNode.getComponent(Graphics) || this.queueNode.addComponent(Graphics);
        }
        const bg = this.queueBg;
        bg.clear();
        bg.fillColor = new Color().fromHEX(UITheme.color.panelAlt); bg.fillColor.a = 180;
        bg.roundRect(-w / 2, -17, w, 34, 8); bg.fill();

        if (!this.queueBarG || !this.queueBarG.isValid) {
            const bar = this.mk('QBar', this.queueNode, 0, -10, w - 16, 6);
            this.queueBarG = bar.addComponent(Graphics);
        }
        if (!this.queueLabel || !this.queueLabel.isValid) {
            const ln = this.mk('QText', this.queueNode, 0, 3, w - 20, 26);
            this.queueLabel = this.lab(ln, '', UITheme.fs.body, UITheme.color.text);
            this.queueLabel.horizontalAlign = Label.HorizontalAlign.LEFT;
            this.queueLabel.overflow = Label.Overflow.SHRINK;
        }

        const now = this.serverNow();
        const rows: { label: string; pct: number; color: string }[] = [];
        if (this.buildJob) {
            const start = this.buildJob.startAt || (this.buildJob.endAt - 60000);
            const span = Math.max(1, this.buildJob.endAt - start);
            const pct = Math.max(0, Math.min(1, (now - start) / span));
            rows.push({
                label: `建造 ${this.buildJob.name} ${this.formatDuration((this.buildJob.endAt - now) / 1000)}`,
                pct, color: UITheme.color.gold,
            });
        }
        if (this.trainJob) {
            const pct = Math.max(0, Math.min(1, 1 - (this.trainJob.endAt - Date.now()) / 30000));
            rows.push({ label: `征兵 ${this.formatDuration((this.trainJob.endAt - Date.now()) / 1000)}`, pct, color: UITheme.color.green });
        }
        this.marches.forEach(m => {
            const pct = m.gathering ? (m.loadCap > 0 ? Math.min(1, m.gathered / m.loadCap) : 0) : Math.min(1, m.t);
            const act = m.returning ? '返回' : m.action === 'gather' ? '采集' : m.action === 'attack' ? '攻击' : '集结';
            rows.push({ label: `${act}中 ${Math.floor(pct * 100)}%`, pct, color: m.gathering ? UITheme.color.gold : '#3AA6FF' });
        });
        const row = rows.length ? rows[0] : { label: `(${this.mainStep}/${this.mainChapters[this.mainChapter - 1]?.steps.length || 3}) ${this.currentTaskLabel()}`, pct: this.mainProgress(), color: UITheme.color.dim };
        // 进度条：原地重绘 Graphics
        const g = this.queueBarG; g.clear();
        g.fillColor = new Color().fromHEX(UITheme.color.panelDeep); g.roundRect(-(w - 16) / 2, -3, w - 16, 6, 3); g.fill();
        g.fillColor = new Color().fromHEX(row.color);
        if (row.pct > 0) g.roundRect(-(w - 16) / 2, -3, Math.max(6, (w - 16) * row.pct), 6, 3); g.fill();
        this.queueLabel.string = row.label;
        this.queueLabel.color = new Color().fromHEX(row.color);
        // 建筑升级进度条与脉冲动画（局部节点更新）
        this.updateBuildingProgress();
        // 建筑面板倒计时/按钮可用态同步原地刷新（不重建节点）
        this.updateBuildingPanel();
    }

    // ================= 服务端城池同步（WebSocket 权威 + 局部刷新） =================

    /** 当前联机主城 id；0 表示离线演示 */
    private get onlineCityId(): number {
        return (ServerSession.inRole && ServerSession.city && ServerSession.city.cityId)
            ? Number(ServerSession.city.cityId) : 0;
    }

    /** 服务器校准时间（毫秒）：本地时间 + 偏移 */
    private serverNow(): number { return Date.now() + this.serverTimeOffset; }

    private applyServerTime(sec: any): void {
        const t = Number(sec || 0);
        if (t > 0) this.serverTimeOffset = t * 1000 - Date.now();
    }

    /** 拉取主城设施与队列快照（点击主城/建筑时调用；失败静默保持离线演示） */
    syncCityFromServer(): void {
        const cid = this.onlineCityId;
        if (!cid || this.citySyncPending) return;
        this.citySyncPending = true;
        ServerSession.send('city.facilities', { cityId: cid }, 5000).then(r => {
            this.citySyncPending = false;
            if (r.code !== 0 || !r.msg) return;
            this.applyCitySnapshot(r.msg);
        }).catch(() => { this.citySyncPending = false; });
    }

    private applyCitySnapshot(msg: any): void {
        if (!msg) return;
        this.applyServerTime(msg.server_time);
        if (Array.isArray(msg.facilities)) this.applyServerFacilities(msg.facilities);
        if (Array.isArray(msg.queue)) this.applyServerQueue(msg.queue);
        // 联机后以服务端队列为准：清掉离线遗留的本地升级任务，避免双份计时
        if (this.buildJob && !this.buildJob.server) this.buildJob = null;
        this.updateBuildingPanel();
        this.refreshQueue();
    }

    /** 应用服务端设施等级到主城建筑（仅改等级角标，不重建节点） */
    private applyServerFacilities(facs: any[]): void {
        this.serverFacilities = facs || [];
        for (const f of this.serverFacilities) {
            const kind = KIND_BY_FACILITY[Number(f.type)];
            if (!kind) continue;
            const rec = this.cityBuildings.find(b => b.kind === kind);
            if (!rec) continue;
            const lv = Math.max(1, Number(f.level || 1));
            if (lv !== rec.level) {
                rec.level = lv;
                if (rec.lvLabel) rec.lvLabel.string = '' + lv;
            }
        }
        // 主城等级变化可能触发聊天解锁
        this.refreshChatUnlock();
    }

    /** 应用服务端升级队列：映射为 buildJob，驱动面板/队列条/建筑进度局部刷新 */
    private applyServerQueue(queue: any[]): void {
        this.serverQueue = queue || [];
        const cid = this.onlineCityId;
        const job = this.serverQueue.find(q => Number(q.kind) === 1 && Number(q.cityId) === cid)
            || this.serverQueue.find(q => Number(q.kind) === 1);
        if (job) {
            const kind = KIND_BY_FACILITY[Number(job.targetId)] || '';
            const rec = this.cityBuildings.find(b => b.kind === kind);
            const fac = this.serverFacilities.find(f => Number(f.type) === Number(job.targetId));
            const endAt = Number(job.endAt || 0) * 1000;
            const startAt = Number(job.startAt || 0) * 1000;
            this.buildJob = {
                kind: kind || (this.buildJob ? this.buildJob.kind : ''),
                name: rec ? rec.name : (fac && fac.name ? fac.name : '建筑'),
                targetLevel: Number(job.targetLv || 1),
                endAt: endAt || Date.now(),
                startAt: startAt || (endAt - 60000),
                server: true,
            };
        } else if (this.buildJob && this.buildJob.server) {
            this.buildJob = null;
        }
    }

    /** 推送：队列进度（每秒） */
    private onServerQueuePush(packet: any): void {
        if (!this.onlineCityId) return;
        const payload: any = extPayload(packet);
        if (!payload) return;
        this.applyServerTime(payload.server_time);
        if (Array.isArray(payload.queue)) this.applyServerQueue(payload.queue);
        this.updateBuildingPanel();
        this.refreshQueue();
    }

    /** 推送：设施等级变化（升级完成） */
    private onServerFacilityUpdate(packet: any): void {
        if (!this.onlineCityId) return;
        const payload: any = extPayload(packet);
        if (!payload) return;
        this.applyServerTime(payload.server_time);
        const before = this.cityBuildings.map(b => b.level);
        if (Array.isArray(payload.facilities)) this.applyServerFacilities(payload.facilities);
        else if (payload.facility) this.applyServerFacilities([payload.facility]);
        // 升级完成提示（仅等级实际提升时触发一次）
        if (payload.facility) {
            const kind = KIND_BY_FACILITY[Number(payload.facility.type)];
            const rec = this.cityBuildings.find(b => b.kind === kind);
            if (rec) {
                const idx = this.cityBuildings.indexOf(rec);
                if (idx >= 0 && before[idx] !== undefined && rec.level > before[idx]) {
                    this.power += 300; this.updatePower();
                    this.dailyCounts.d_build = (this.dailyCounts.d_build || 0) + 1;
                    this.log(`${rec.name} 升级完成，升至 Lv.${rec.level}，战力+300`);
                    this.floatText(this.cityPos.x, this.cityPos.y, '升级完成!', '#5CD97A');
                }
            }
        }
        this.updateBuildingPanel();
        this.refreshQueue();
    }

    /** 服务端 RoleRes → 本地资源显示（grain 对应客户端 food） */
    private applyRoleResToLocal(rr: any): void {
        if (!rr) return;
        const num = (v: any, d: number) => Number.isFinite(Number(v)) ? Number(v) : d;
        if (rr.grain !== undefined) this.res.food = num(rr.grain, this.res.food);
        if (rr.wood !== undefined) this.res.wood = num(rr.wood, this.res.wood);
        if (rr.stone !== undefined) this.res.stone = num(rr.stone, this.res.stone);
        if (rr.gold !== undefined) this.res.gold = num(rr.gold, this.res.gold);
        this.updateRes();
    }

    /** 建筑升级进度条（局部重绘 Graphics + 轻微脉冲） */
    private drawBuildingProgress(rec: any, pct: number, active: boolean): void {
        if (!rec || !rec.prog || !rec.prog.isValid) return;
        rec.prog.active = active;
        if (!active) return;
        const g: Graphics = rec.progG;
        if (!g) return;
        g.clear();
        g.fillColor = new Color().fromHEX('#182228');
        g.roundRect(-48, -4, 96, 8, 4); g.fill();
        g.fillColor = new Color().fromHEX(UITheme.color.gold);
        const w = Math.max(4, 96 * Math.max(0, Math.min(1, pct)));
        g.roundRect(-48, -4, w, 8, 4); g.fill();
    }

    private updateBuildingProgress(): void {
        const job = this.buildJob;
        const now = this.serverNow();
        for (const rec of this.cityBuildings) {
            const on = !!job && job.kind === rec.kind;
            let pct = 0;
            if (on) {
                const start = job.startAt || (job.endAt - 60000);
                const span = Math.max(1, job.endAt - start);
                pct = Math.max(0, Math.min(1, (now - start) / span));
            }
            this.drawBuildingProgress(rec, pct, on);
            if (rec.node && rec.node.isValid) {
                if (on) {
                    const s = 1 + Math.sin(Date.now() / 260) * 0.03;
                    rec.node.setScale(s, s, 1);
                } else if (rec.node.scale.x !== 1 || rec.node.scale.y !== 1) {
                    rec.node.setScale(1, 1, 1);
                }
            }
        }
    }
    currentTaskLabel(): string {
        const ch = this.mainChapters[this.mainChapter - 1];
        const st = ch?.steps[this.mainStep];
        return st ? st.label : '征途继续';
    }
    mainProgress(): number {
        const ch = this.mainChapters[this.mainChapter - 1];
        if (!ch) return 0;
        return ch.steps.length ? Math.min(1, this.mainStep / ch.steps.length) : 0;
    }
    /** 主城坐标文案：联机时取服务端格子坐标，离线时用世界坐标折算的格子值 */
    cityCoordText(): string {
        const c = ServerSession.city;
        if (c && Number.isFinite(Number(c.x)) && Number.isFinite(Number(c.y))) {
            return `(${Math.floor(Number(c.x))}, ${Math.floor(Number(c.y))})`;
        }
        return `(${Math.floor(this.cityPos.x / 200)}, ${Math.floor(this.cityPos.y / 200)})`;
    }
    /** 服务端城市坐标更新后刷新主城名称下方的坐标标签（局部更新，不重建） */
    private refreshCityCoord(): void {
        if (this.cityCoordLabel && this.cityCoordLabel.isValid) this.cityCoordLabel.string = this.cityCoordText();
    }
    fmt(n: number): string { return n >= 10000 ? (n / 10000).toFixed(1) + '万' : '' + Math.floor(n); }
    updateRes() {
        const cap = this.resourceCap();
        for (const k of ['food', 'wood', 'stone', 'gold']) this.res[k] = Math.min(cap, Math.max(0, this.res[k]));
        for (const k in this.resLabels) if (this.resLabels[k]) this.resLabels[k].string = this.fmt(this.res[k]);
        if (this.pointsLabel) this.pointsLabel.string = this.fmt(this.points);
    }
    updatePower() { if (this.powerLabel) this.powerLabel.string = '战力 ' + this.power; }
    updateTroopLabel() { if (this.troopLabel) this.troopLabel.string = `兵力 ${this.troops}/${this.troopCap()}`; }
    onDestroy() {
        this.saveGame();
        view.off('canvas-resize', this.layoutHud, this);
        this.node.off(Node.EventType.MOUSE_WHEEL, this.onMouseWheel, this);
        EventMgr.targetOff(this);
    }
}
