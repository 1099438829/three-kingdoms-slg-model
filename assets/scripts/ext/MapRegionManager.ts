/**
 * MapRegionManager.ts —— 地图扩展层（完整实现，对齐真实 MapUtil API）
 * 挂载：assets/MapToolScene.scene 根下新增空节点 "MapExtensionLayer"
 *   attach 调用：scene/MapScene.ts onLoad() 末尾追加：
 *     this.node.getComponent(MapRegionManager)?.attach(this.node.getChildByName('MapExtensionLayer'));
 *   （MapRegionManager 组件挂在 MapScene 根节点上，与 MapResLogic 等同级——原组件不动）
 * 坐标：配置 position 为地图像素坐标；MapUtil.mapCellToPixelPoint 为格子→像素（真实API）
 *   本层节点与原 mapLayer 同父同锚点，直接使用地图像素坐标定位
 */
import { _decorator, Component, Node, Sprite, SpriteFrame, UITransform, tween, UIOpacity, Vec3, resources, Size, Layers } from 'cc';
import { ExtConfig } from './ExtConfig';
import ExtMapCommand from './ExtMapCommand';
import { EventMgr } from '../utils/EventMgr';
const { ccclass } = _decorator;

@ccclass('MapRegionManager')
export default class MapRegionManager extends Component {
    private static _inst: MapRegionManager = null;
    public static get instance(): MapRegionManager { return this._inst; }

    private layer: Node = null;
    private fogRoot: Node = null;
    private passNodes: Map<string, Node> = new Map();
    private sanctuaryNodes: Map<string, Node> = new Map();
    private fogTiles: Map<string, Node> = new Map();

    onLoad() { MapRegionManager._inst = this; }

    public attach(layer: Node): void {
        if (!layer || !ExtConfig.map) return;
        this.layer = layer;
        this.layer.layer = Layers.Enum.UI_2D;
        this.layer.setSiblingIndex(Math.max(0, this.layer.parent ? this.layer.parent.children.length - 2 : 0));
        const cfg = ExtConfig.map;
        cfg.passes.forEach((p: any) => this.spawnIcon(p.pass_id, p.icon, p.position, 128, 'pass', this.passNodes));
        cfg.sanctuaries.forEach((s: any) => this.spawnIcon(s.id, s.icon, s.position, 96, 'sanctuary', this.sanctuaryNodes));
        cfg.resource_nodes.forEach((r: any) => this.spawnIcon(r.id, r.icon, r.position, 64, 'res', new Map()));
        // 云雾单独一层，置于地图图标之上、HUD 之下；未探索区域会遮住地图图标。
        this.fogRoot = new Node('FogRoot');
        this.fogRoot.layer = Layers.Enum.UI_2D;
        this.fogRoot.addComponent(UITransform);
        this.layer.addChild(this.fogRoot);
        // 迷雾：已清除区域不铺
        const cleared = ExtMapCommand.getInstance().proxy.clearedRegions;
        cfg.regions.filter((r: any) => r.fog_default && !cleared.has(r.region_id)).forEach((r: any) => this.buildFog(r));
        EventMgr.on('ext.map.owner.view', this.onOwnerChanged, this);
        EventMgr.on('ext.map.fogClear', this.onFogClear, this);
        ExtMapCommand.getInstance().proxy.requestMapExt();
    }

    private spawnIcon(id: string, icon: string, pos: number[], size: number, kind: string, store: Map<string, Node>): void {
        const n = new Node(`${kind}_${id}`);
        n.layer = Layers.Enum.UI_2D;
        n.setSiblingIndex(0);
        const ut = n.addComponent(UITransform);
        ut.setContentSize(new Size(size, size));
        const sp = n.addComponent(Sprite);
        sp.sizeMode = Sprite.SizeMode.CUSTOM;
        resources.load(icon + '/spriteFrame', SpriteFrame, (e, sf) => {
            if (!e && sp.isValid) sp.spriteFrame = sf;
        });
        // 地图像素坐标（与 mapLayer 同系）；Y轴翻转对齐 Tiled（Tiled y 向下）
        n.setPosition(new Vec3(pos[0], -pos[1], 0));
        n.on(Node.EventType.TOUCH_END, () => this.onIconTap(kind, id), this);
        this.layer.addChild(n);
        store.set(id, n);
    }

    private onIconTap(kind: string, id: string): void {
        const cfg = ExtConfig.map;
        const data = kind === 'pass' ? cfg.passes.find((p: any) => p.pass_id === id)
            : kind === 'sanctuary' ? cfg.sanctuaries.find((s: any) => s.id === id)
            : cfg.resource_nodes.find((r: any) => r.id === id);
        // 广播给原 MapClickUI 流程：ExtClickInfo.append 在 setCellData 末尾按坐标命中追加字段
        EventMgr.emit('ext.map.click', { kind, id, data });
    }

    private buildFog(region: any): void {
        const [[x1, y1], [x2, y2]] = region.bounds;
        const root = this.fogRoot || this.layer;
        const baseOpacity = ExtConfig.map.fog.opacity;
        for (let x = x1; x < x2; x += 256) {
            for (let y = y1; y < y2; y += 256) {
                const t = new Node(`fog_${x}_${y}`);
                t.layer = Layers.Enum.UI_2D;
                t.addComponent(UITransform).setContentSize(new Size(256, 256));
                const sp = t.addComponent(Sprite);
                sp.sizeMode = Sprite.SizeMode.CUSTOM;
                resources.load('map/fog/fog_tile/spriteFrame', SpriteFrame, (e, sf) => {
                    if (!e && sp.isValid) sp.spriteFrame = sf;
                });
                const op = t.addComponent(UIOpacity);
                // 轻微透明度起伏，避免整片纯色块；初始淡入让云层自然出现。
                const wave = 0.9 + 0.1 * Math.sin((x * 13 + y * 7) * 0.017);
                const target = Math.round(255 * Math.min(1, Math.max(0, baseOpacity * wave)));
                op.opacity = 0;
                tween(op).to(0.8, { opacity: target }).start();
                t.setPosition(new Vec3(x + 128, -(y + 128), 0));
                root.addChild(t);
                this.fogTiles.set(`${region.region_id}_${x}_${y}`, t);
            }
        }
    }

    private onFogClear(msg: { regionId: string }): void {
        this.fogTiles.forEach((t, key) => {
            if (!key.startsWith(msg.regionId + '_')) return;
            const op = t.getComponent(UIOpacity);
            tween(op).to(ExtConfig.map.fog.fade_sec, { opacity: 0 }).call(() => { t.destroy(); }).start();
        });
    }

    private onOwnerChanged(o: { kind: string, id: string, unionColor: string }): void {
        const n = this.sanctuaryNodes.get(o.id) || this.passNodes.get(o.id);
        if (!n) return;
        const sp = n.getComponent(Sprite);
        if (sp && o.unionColor) {
            const hex = parseInt(o.unionColor.replace('#', ''), 16);
            sp.color.set((hex >> 16) & 255, (hex >> 8) & 255, hex & 255, 255);   // 2D换色
        }
    }

    onDestroy() {
        EventMgr.targetOff(this);
        if (MapRegionManager._inst === this) MapRegionManager._inst = null;
    }
}
