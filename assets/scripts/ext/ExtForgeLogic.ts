/**
 * ExtForgeLogic.ts —— 铁匠铺面板（完整实现）
 * 挂载：assets/prefab/Forge.prefab（新建）
 *   入口：CityFacilityNode.prefab 铁匠铺(facility_fct)点击追加 ExtUIRouter.open('Forge')
 */
import { _decorator, Component, Node, Label, Button, Sprite, SpriteFrame, Prefab, instantiate, resources } from 'cc';
import { ExtConfig } from './ExtConfig';
import ExtItemCommand from './ExtItemCommand';
import { EventMgr } from '../utils/EventMgr';
import { LogicEvent } from '../common/LogicEvent';
const { ccclass, property } = _decorator;

@ccclass('ExtForgeLogic')
export default class ExtForgeLogic extends Component {
    @property(Node) materialList: Node = null!;
    @property(Node) craftList: Node = null!;
    @property(Prefab) craftCell: Prefab = null!;
    @property(Prefab) matCell: Prefab = null!;
    @property(Label) goldLabel: Label = null!;

    onLoad() {
        EventMgr.on('ext.item.view', this.renderAll, this);
        this.renderAll();
    }

    private renderAll(): void {
        if (!ExtConfig.item) return;
        this.goldLabel.string = `金币 ${ExtItemCommand.getInstance().proxy.gold}`;
        this.renderMaterials();
        this.renderCraftable();
    }

    private renderMaterials(): void {
        this.materialList.removeAllChildren();
        const produce = ExtConfig.item.forge.material_produce;
        for (const matId in produce) {
            const p = produce[matId];
            const def = ExtConfig.itemDef(matId);
            const cell = instantiate(this.matCell);
            cell.active = true;
            const lab = cell.getComponentInChildren(Label);
            if (lab) lab.string = `${def?.name || matId}\n${p.cost_gold}金/${p.time_sec}s`;
            const sp = cell.getComponentInChildren(Sprite);
            if (def) resources.load(def.icon + '/spriteFrame', SpriteFrame, (e, sf) => {
                if (!e && sp && sp.isValid) sp.spriteFrame = sf;
            });
            cell.on(Node.EventType.TOUCH_END, () => this.produceMaterial(matId), this);
            this.materialList.addChild(cell);
        }
    }

    private renderCraftable(): void {
        this.craftList.removeAllChildren();
        for (const def of ExtConfig.item.equipments) {
            const cell = instantiate(this.craftCell);
            cell.active = true;
            const sp = cell.getComponentInChildren(Sprite);
            resources.load(def.icon + '/spriteFrame', SpriteFrame, (e, sf) => {
                if (!e && sp && sp.isValid) sp.spriteFrame = sf;
            });
            const lab = cell.getComponentInChildren(Label);
            if (lab) lab.string = def.name;
            const btn = cell.getComponentInChildren(Button);
            if (btn) btn.interactable = this.checkCost(def.craft_cost) === null;
            cell.on(Node.EventType.TOUCH_END, () => this.craftEquip(def.id), this);
            this.craftList.addChild(cell);
        }
    }

    public produceMaterial(matId: string): void {
        const p = ExtConfig.item.forge.material_produce[matId];
        if (!p) return;
        if (!ExtItemCommand.getInstance().proxy.hasGold(p.cost_gold)) {
            EventMgr.emit(LogicEvent.showToast, '金币不足');
            return;
        }
        ExtItemCommand.getInstance().proxy.requestProduce(matId, p);
    }

    public craftEquip(equipId: string): void {
        const def = ExtConfig.equipDef(equipId);
        if (!def) return;
        const lack = this.checkCost(def.craft_cost);
        if (lack) { EventMgr.emit(LogicEvent.showToast, `缺少 ${lack}`); return; }
        if (def.require_blueprint && !ExtItemCommand.getInstance().proxy.has(def.require_blueprint, 1)) {
            EventMgr.emit(LogicEvent.showToast, '缺少图纸');
            return;
        }
        ExtItemCommand.getInstance().proxy.requestCraft(equipId, def.craft_cost, def.craft_time_sec);
    }

    public smelt(equipId: string): void {
        if (!ExtConfig.equipDef(equipId)) return;
        ExtItemCommand.getInstance().proxy.requestSmelt(equipId, ExtConfig.item.forge.smelt_return_percent / 100);
    }

    private checkCost(cost: Record<string, number>): string | null {
        const proxy = ExtItemCommand.getInstance().proxy;
        for (const k in cost) {
            if (k === 'gold') { if (!proxy.hasGold(cost[k])) return '金币'; }
            else if (!proxy.has(k, cost[k])) return ExtConfig.itemDef(k)?.name || k;
        }
        return null;
    }

    onDestroy() { EventMgr.targetOff(this); }
}
