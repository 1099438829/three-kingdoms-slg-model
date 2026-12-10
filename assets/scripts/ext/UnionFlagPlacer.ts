/**
 * UnionFlagPlacer.ts —— 旗帜放置（完整实现，格子坐标系对齐原地图）
 * 挂载：MapScene 根节点组件（与 MapRegionManager 同挂）；操作层为 MapExtensionLayer
 *   激活：EventMgr 'ext.union.placeFlag'
 *   产物：assets/prefab/union/UnionFlag.prefab（2D旗帜+耐久条+倒计时）
 * 坐标：放置用格子坐标（MapUtil.mapPixelToCellPoint），与服务器 tb_map 同系；
 *   连通判定：格子切比雪夫距离 ≤ flag.connect_radius_cells（默认2格，等价像素半径换算）
 */
import { _decorator, Component, Node, Prefab, instantiate, Vec3, Vec2, Label, ProgressBar, UITransform, Size, Sprite, SpriteFrame, resources, EventTouch } from 'cc';
import { ExtConfig } from './ExtConfig';
import ExtUnionCommand from './ExtUnionCommand';
import { EventMgr } from '../utils/EventMgr';
import FlagCountdown from './FlagCountdown';
import { LogicEvent } from '../common/LogicEvent';
import MapUtil from '../map/MapUtil';
const { ccclass, property } = _decorator;

@ccclass('UnionFlagPlacer')
export default class UnionFlagPlacer extends Component {
    @property(Prefab) flagPrefab: Prefab = null!;
    @property(Node) layer: Node = null!;   // MapExtensionLayer（编辑器绑定）

    private placing = false;
    private ghost: Node = null;
    private flagNodes: Map<string, Node> = new Map();

    onLoad() {
        EventMgr.on('ext.union.placeFlag', this.enter, this);
        EventMgr.on('ext.union.flagBuilt.view', this.onFlagBuilt, this);
        EventMgr.on('ext.union.territoryChanged', this.syncFlags, this);
    }

    public enter(_msg: { cost: { gold: number, honor: number } }): void {
        if (this.placing) return;
        this.placing = true;
        this.ghost = instantiate(this.flagPrefab);
        const bar = this.ghost.getChildByName('Durability');
        if (bar) bar.active = false;
        this.ghost.opacity = 128;
        this.layer.addChild(this.ghost);
        this.layer.on(Node.EventType.TOUCH_MOVE, this.onMove, this);
        this.layer.on(Node.EventType.TOUCH_END, this.onTap, this);
        EventMgr.emit(LogicEvent.showToast, '选择与现有领土连片的位置（点击放置，双击取消）');
    }

    /** 连通校验：与任一现有旗/要塞格子距离≤2（连片），首旗须在主城邻域 */
    public isConnected(cx: number, cy: number): boolean {
        const proxy = ExtUnionCommand.getInstance().proxy;
        const R = 2;   // 连片半径（格）
        const near = (p: { x: number, y: number }) => Math.max(Math.abs(p.x - cx), Math.abs(p.y - cy)) <= R;
        if (proxy.flags.length === 0 && proxy.fortresses.length === 0) return near(proxy.ownCityPos);
        return proxy.flags.some(near) || proxy.fortresses.some(near);
    }

    public tryPlace(cx: number, cy: number): void {
        const cfg = ExtConfig.union;
        const proxy = ExtUnionCommand.getInstance().proxy;
        if ((cfg.roles[proxy.myRole] || 0) < cfg.roles[cfg.flag.required_role]) {
            EventMgr.emit(LogicEvent.showToast, '需要R4及以上官员'); return;
        }
        if (!this.isConnected(cx, cy)) {
            EventMgr.emit(LogicEvent.showToast, '必须与现有领土连片连接'); return;
        }
        if (proxy.flags.length >= proxy.flagCapacity()) {
            EventMgr.emit(LogicEvent.showToast, '旗帜数量已达上限'); return;
        }
        const cost = proxy.flagCost();
        if (!proxy.canAfford(cost)) {
            EventMgr.emit(LogicEvent.showToast, '金币或联盟荣誉不足'); return;
        }
        proxy.requestBuildFlag(cx, cy, cost);   // 服务端权威扣除+回包 flagBuilt
    }

    private touchToCell(e: EventTouch): Vec2 {
        // 触摸UI坐标 → 地图层本地坐标 → 格子（真实 MapUtil API）
        const ut = this.layer.getComponent(UITransform);
        const local = ut.convertToNodeSpaceAR(new Vec3(e.getUILocation().x, e.getUILocation().y, 0));
        return MapUtil.mapPixelToCellPoint(new Vec2(local.x, -local.y));
    }

    private onMove(e: EventTouch): void {
        if (!this.placing || !this.ghost) return;
        const cell = this.touchToCell(e);
        const px = MapUtil.mapCellToPixelPoint(cell);
        this.ghost.setPosition(new Vec3(px.x, -px.y, 0));
        // 合法性着色：绿=可放 / 红=不连通
        const sp = this.ghost.getComponentInChildren(Sprite);
        if (sp) {
            const ok = this.isConnected(Math.round(cell.x), Math.round(cell.y));
            sp.color.set(ok ? 120 : 255, ok ? 255 : 90, ok ? 120 : 90, 255);
        }
    }

    private onTap(e: EventTouch): void {
        if (!this.placing) return;
        const cell = this.touchToCell(e);
        this.tryPlace(Math.round(cell.x), Math.round(cell.y));
    }

    /** 服务端确认建旗 → 正式旗帜（耐久条+倒计时） */
    private onFlagBuilt(f: { id: string, x: number, y: number, durability: number, buildEndAt: number }): void {
        this.exit();
        this.spawnFlag(f);
    }

    private spawnFlag(f: { id: string, x: number, y: number, durability: number, buildEndAt: number }): void {
        if (this.flagNodes.has(f.id)) return;
        const n = instantiate(this.flagPrefab);
        const px = MapUtil.mapCellToPixelPoint(new Vec2(f.x, f.y));
        n.setPosition(new Vec3(px.x, -px.y, 0));
        const bar = n.getComponentInChildren(ProgressBar);
        if (bar) bar.progress = f.durability / ExtConfig.union.flag.durability_base;
        const lab = n.getComponentInChildren(Label);
        if (lab && f.buildEndAt > Date.now()) {
            const tick = () => {
                const left = Math.max(0, Math.ceil((f.buildEndAt - Date.now()) / 1000));
                lab.string = left > 0 ? `${Math.floor(left / 60)}:${('0' + left % 60).slice(-2)}` : '';
            };
            tick();
            n.addComponent(FlagCountdown).init(f.buildEndAt, lab);
        }
        this.layer.addChild(n);
        this.flagNodes.set(f.id, n);
    }

    /** 全量同步（拆旗/初始加载） */
    private syncFlags(): void {
        const proxy = ExtUnionCommand.getInstance().proxy;
        const alive = new Set(proxy.flags.map(f => f.id));
        this.flagNodes.forEach((n, id) => {
            if (!alive.has(id)) { n.destroy(); this.flagNodes.delete(id); }
        });
        proxy.flags.forEach(f => this.spawnFlag(f));
    }

    public exit(): void {
        this.placing = false;
        if (this.ghost) { this.ghost.destroy(); this.ghost = null; }
        this.layer.off(Node.EventType.TOUCH_MOVE, this.onMove, this);
        this.layer.off(Node.EventType.TOUCH_END, this.onTap, this);
    }

    onDestroy() { EventMgr.targetOff(this); this.exit(); }
}
