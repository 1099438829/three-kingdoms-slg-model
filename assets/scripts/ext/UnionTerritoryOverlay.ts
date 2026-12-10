/**
 * UnionTerritoryOverlay.ts —— 领土覆盖层（完整实现，2D Graphics）
 * 挂载：MapToolScene.scene/MapExtensionLayer/TerritoryMask（新建子节点，挂本组件）
 * 坐标：旗帜格子坐标 → MapUtil.mapCellToPixelPoint → 本层像素（Y翻转与图标层一致）
 * 半径：flag.territory_radius_px（配置96px）；Graphics 单次 fill 半透明不叠色
 */
import { _decorator, Component, Graphics, Color, Vec2 } from 'cc';
import { ExtConfig } from './ExtConfig';
import ExtUnionCommand from './ExtUnionCommand';
import { EventMgr } from '../utils/EventMgr';
import MapUtil from '../map/MapUtil';
const { ccclass } = _decorator;

@ccclass('UnionTerritoryOverlay')
export default class UnionTerritoryOverlay extends Component {
    private g: Graphics = null;

    onLoad() {
        this.g = this.node.getComponent(Graphics) || this.node.addComponent(Graphics);
        EventMgr.on('ext.union.territoryChanged', this.rebuild, this);
        this.rebuild();
    }

    public rebuild(): void {
        if (!this.g || !ExtConfig.union) return;
        this.g.clear();
        const cfg = ExtConfig.union.overlay;
        const proxy = ExtUnionCommand.getInstance().proxy;
        const r = ExtConfig.union.flag.territory_radius_px;
        const c = this.hexToRgb(cfg.color_self);
        this.g.fillColor = new Color(c[0], c[1], c[2], Math.round(255 * cfg.opacity));

        const centers: Vec2[] = [];
        proxy.flags.forEach(f => centers.push(this.cellToLocal(f.x, f.y)));
        proxy.fortresses.forEach(f => centers.push(this.cellToLocal(f.x, f.y)));

        // 每中心24边近似圆；单次fill提交全部子路径（半透明不叠色）
        for (const ctr of centers) {
            const rad = r;   // 要塞可扩1.5r（此处统一r，配置可扩展）
            for (let i = 0; i < 24; i++) {
                const a = (i / 24) * Math.PI * 2;
                const x = ctr.x + Math.cos(a) * rad;
                const y = ctr.y + Math.sin(a) * rad;
                if (i === 0) this.g.moveTo(x, y); else this.g.lineTo(x, y);
            }
            this.g.close();
        }
        this.g.fill();
        this.checkFields(centers, r);
    }

    /** 资源田连通判定 → 产出激活事件 */
    private checkFields(centers: Vec2[], r: number): void {
        const proxy = ExtUnionCommand.getInstance().proxy;
        proxy.fields.forEach(field => {
            const p = this.cellToLocal(field.x, field.y);
            const active = centers.some(c => Math.hypot(c.x - p.x, c.y - p.y) <= r);
            EventMgr.emit('ext.union.fieldActive', { id: field.id, active });
        });
    }

    private cellToLocal(cx: number, cy: number): Vec2 {
        const px = MapUtil.mapCellToPixelPoint(new Vec2(cx, cy));
        return new Vec2(px.x, -px.y);   // 与图标层同一Y翻转
    }

    private hexToRgb(hex: string): number[] {
        const n = parseInt(hex.replace('#', ''), 16);
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }

    onDestroy() { EventMgr.targetOff(this); }
}
