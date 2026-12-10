/**
 * ExtHooks.ts —— 全部"修改级"挂载的追加函数集中地（原函数只加一行调用）
 *
 * 挂载点A：map/MapClickUILogic.ts setCellData(data, pixelPos) 末尾追加：
 *   ExtClickInfo.append(this.node, data);
 *   （原函数体完整保留；非扩展目标本函数直接return，弹窗与原版一致）
 *
 * 挂载点B：map/ui/WarReportDesItemLogic.ts setData(...) 中
 *   `this.cNode.getComponent(UITransform).height = ...` 之前追加：
 *   EquipBonusTag.append(this.warLab, this.warReport);
 *   （字符串尾部追加标注，原文本生成逻辑保留）
 *
 * 挂载点C：map/MapArmyLogic.ts createArrow() return 前追加：
 *   MarchLineFx.bind(node);
 *   （原 NodePool 复用逻辑不动；bind幂等，池取出重复bind自动跳过）
 *
 * 挂载点D：union/UnionMainLogic.ts onLoad() 末尾追加：
 *   ExtUnionTab.mount(this.node);
 *   （原成员/帮助/日志逻辑不动；领土按钮为新增节点）
 *
 * 挂载点E：map/ui/GeneralDesLogic.ts setData(...) 末尾追加：
 *   ExtEquipTab.mount(this.node, this._currData);
 *   （Skill.prefab 零改动）
 */
import { Node, Label, Sprite, UITransform, Vec2, _decorator, Component } from 'cc';
import { EventMgr } from '../utils/EventMgr';
import { ExtConfig } from './ExtConfig';
import ExtItemCommand from './ExtItemCommand';
import ExtMapCommand from './ExtMapCommand';
import MapUtil from '../map/MapUtil';
const { ccclass } = _decorator;

// ============ A. MapClickUI 追加字段 ============
export class ExtClickInfo {
    /** data 为原 setCellData 的入参；仅当命中扩展节点配置时追加两个字段 */
    public static append(panel: Node, data: any): void {
        const cfg = ExtConfig.map;
        if (!cfg || !data) return;
        // 原 data 携带格子坐标（MapBuildData/MapCityData 均有 x,y）
        const x = data.x, y = data.y;
        if (x == null || y == null) return;
        const pixel = MapUtil.mapCellToPixelPoint(new Vec2(x, y));
        const hit = ExtClickInfo.matchAt(cfg, pixel.x, pixel.y);
        // 清除旧追加节点（幂等）
        const old = panel.getChildByName('ExtClickInfo');
        if (old) old.destroy();
        if (!hit) return;   // 普通资源点/城市：不追加，弹窗与原版一致

        const ext = new Node('ExtClickInfo');
        ext.parent = panel;
        const lab = ext.addComponent(Label);
        lab.fontSize = 20;
        lab.lineHeight = 26;
        if (hit.kind === 'pass') {
            const owner = ExtMapCommand.getInstance().proxy.ownerOf('pass', hit.def.pass_id);
            lab.string = `联盟占领条件：${hit.def.alliance_required ? '需联盟' : '个人'} · 前置 ${hit.def.unlock_condition}\n` +
                `坚守 ${hit.def.hold_seconds_to_capture / 3600} 小时取得统治权（每${hit.def.contest_interval_days}天一争）` +
                (owner ? `\n当前占领：联盟#${owner.unionId}` : '');
        } else {
            const b = hit.def.buff;
            lab.string = `增益详情：${b.type} +${Math.round(b.value * 100)}%\n同名圣坛增益不叠加 · 阵亡${hit.def.dead_to_hospital_percent}%回医院`;
        }
        const ut = ext.addComponent(UITransform);
        ut.setContentSize(360, 80);
        ext.setPosition(0, -160, 0);   // 原弹窗下方追加区
    }

    private static matchAt(cfg: any, px: number, py: number): { kind: string, def: any } | null {
        // 配置 position 为地图像素坐标；命中半径=图标半宽
        for (const p of cfg.passes) {
            if (Math.hypot(p.position[0] - px, p.position[1] - py) <= 64) return { kind: 'pass', def: p };
        }
        for (const s of cfg.sanctuaries) {
            if (Math.hypot(s.position[0] - px, s.position[1] - py) <= 48) return { kind: 'sanctuary', def: s };
        }
        return null;
    }
}

// ============ B. 战报装备加成标注 ============
export class EquipBonusTag {
    /** 在战报文本尾部追加标注；无加成则原文本不动 */
    public static append(warLab: Label, warReport: any): void {
        if (!warReport) return;
        // 真实字段：beg_attack_general: any[]（GeneralData.ToArray: [id,cfgId,...]）
        const gid = EquipBonusTag.firstGeneralId(warReport);
        if (gid == null) return;
        const proxy = ExtItemCommand.getInstance().proxy;
        const bonus = proxy.activeSetBonus(gid);
        const keys = Object.keys(bonus);
        if (keys.length === 0) return;
        const txt = keys.map(k => `${k}+${bonus[k]}%`).join(' ');
        warLab.string += `\n<color=#F5C542>装备加成 ${txt}</color>`;
    }

    private static firstGeneralId(warReport: any): number | null {
        const gens = warReport.beg_attack_general;
        if (Array.isArray(gens) && gens.length > 0 && Array.isArray(gens[0])) {
            return gens[0][0];   // ToArray 首元素为 id
        }
        return null;
    }
}

// ============ C. 行军线 UV 流动（2D材质，非3D） ============
export class MarchLineFx {
    private static bound = new WeakSet<Node>();

    /** bind幂等：NodePool复用节点重复bind自动跳过；仍为2D Sprite管线 */
    public static bind(arrowNode: Node): void {
        if (!arrowNode || MarchLineFx.bound.has(arrowNode)) return;
        MarchLineFx.bound.add(arrowNode);
        const sp = arrowNode.getComponent(Sprite) || arrowNode.getComponentInChildren(Sprite);
        if (!sp) return;
        const inst = sp.getMaterialInstance(0);
        if (!inst) return;
        const ticker = arrowNode.getComponent(MarchTicker) || arrowNode.addComponent(MarchTicker);
        ticker.speed = ExtConfig.map?.march_line?.uv_scroll_speed ?? 0.6;
        ticker.inst = inst;
    }
}

@ccclass('MarchTicker')
class MarchTicker extends Component {
    public speed: number = 0.6;
    public inst: any = null;
    private offset: number = 0;
    update(dt: number) {
        if (!this.inst) return;
        this.offset = (this.offset + dt * this.speed) % 1;
        this.inst.setProperty('tilingOffset', [1, 4, this.offset, 0]);
    }
}

// ============ D. 联盟领土Tab按钮 ============
export class ExtUnionTab {
    public static mount(unionPanel: Node): void {
        if (unionPanel.getChildByName('ExtTerritoryTab')) return;
        const btn = new Node('ExtTerritoryTab');
        btn.parent = unionPanel;
        const lab = btn.addComponent(Label);
        lab.string = '领土';
        lab.fontSize = 24;
        const ut = btn.addComponent(UITransform);
        ut.setContentSize(96, 44);
        btn.setPosition(240, 260, 0);   // Tab栏右端新增位（原Tab不动）
        btn.on(Node.EventType.TOUCH_END, () => {
            EventMgr.emit('ext.union.openTerritory');   // ExtUIRouter 加载 UnionTerritory.prefab
        }, btn);
    }
}

// ============ E. 统帅装备Tab ============
export class ExtEquipTab {
    public static mount(desPanel: Node, generalData: any): void {
        let btn = desPanel.getChildByName('ExtEquipTab');
        if (!btn) {
            btn = new Node('ExtEquipTab');
            btn.parent = desPanel;
            const lab = btn.addComponent(Label);
            lab.string = '装备';
            lab.fontSize = 24;
            btn.addComponent(UITransform).setContentSize(96, 44);
            btn.setPosition(-240, 260, 0);
            btn.on(Node.EventType.TOUCH_END, () => {
                EventMgr.emit('ext.equip.open', { generalId: (btn as any)._gid });
            }, btn);
        }
        (btn as any)._gid = generalData?.id ?? generalData?.cfgId ?? null;
    }
}
