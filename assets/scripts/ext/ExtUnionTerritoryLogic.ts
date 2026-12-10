/**
 * ExtUnionTerritoryLogic.ts —— 联盟领土面板（完整实现）
 * 挂载：assets/prefab/UnionTerritory.prefab（新建）
 *   入口：Union.prefab 领土Tab（ExtUnionTab.mount）→ EventMgr 'ext.union.openTerritory' → ExtUIRouter
 */
import { _decorator, Component, Node, Label, Button, Prefab, instantiate } from 'cc';
import { ExtConfig } from './ExtConfig';
import ExtUnionCommand from './ExtUnionCommand';
import { EventMgr } from '../utils/EventMgr';
import { LogicEvent } from '../common/LogicEvent';
const { ccclass, property } = _decorator;

@ccclass('ExtUnionTerritoryLogic')
export default class ExtUnionTerritoryLogic extends Component {
    @property(Label) flagCountLabel: Label = null!;
    @property(Label) honorLabel: Label = null!;
    @property(Label) costLabel: Label = null!;
    @property(Node) techList: Node = null!;
    @property(Prefab) techCell: Prefab = null!;
    @property(Button) buildFlagBtn: Button = null!;
    @property(Button) buildFortressBtn: Button = null!;

    onLoad() {
        EventMgr.on('ext.union.view', this.refresh, this);
        ExtUnionCommand.getInstance().proxy.requestTerritory();
        this.refresh();
    }

    public refresh(): void {
        if (!ExtConfig.union) return;
        const cfg = ExtConfig.union;
        const proxy = ExtUnionCommand.getInstance().proxy;
        const cap = proxy.flagCapacity();
        this.flagCountLabel.string = `${proxy.flags.length} / ${cap}`;
        this.honorLabel.string = `联盟荣誉 ${proxy.honor}`;
        const cost = proxy.flagCost();
        this.costLabel.string = `建旗消耗：${cost.gold}金 + ${cost.honor}荣誉`;
        const canBuild = this.roleLevel(proxy.myRole) >= this.roleLevel(cfg.flag.required_role);
        this.buildFlagBtn.interactable = canBuild && proxy.flags.length < cap;
        this.buildFortressBtn.interactable = canBuild && proxy.fortresses.length < cfg.fortress.max_per_union;
        this.renderTechs();
    }

    public onBuildFlag(): void {
        const proxy = ExtUnionCommand.getInstance().proxy;
        const cost = proxy.flagCost();
        if (!proxy.canAfford(cost)) { EventMgr.emit(LogicEvent.showToast, '金币或联盟荣誉不足'); return; }
        EventMgr.emit('ext.union.placeFlag', { cost });
        this.node.active = false;
    }

    public onBuildFortress(): void {
        ExtUnionCommand.getInstance().proxy.requestBuildFortress(0, 0);   // 坐标由地图放置模式补充
    }

    public onUpgradeTech(techId: string): void {
        const def = ExtConfig.union.tech.find((t: any) => t.id === techId);
        const proxy = ExtUnionCommand.getInstance().proxy;
        const lv = proxy.techs[techId] || 0;
        if (!def || lv >= def.max_level) return;
        if (proxy.honor < def.cost_union_honor_per_level[lv]) {
            EventMgr.emit(LogicEvent.showToast, '联盟荣誉不足');
            return;
        }
        proxy.requestTechUpgrade(techId, def.cost_union_honor_per_level[lv]);
    }

    private renderTechs(): void {
        if (!this.techCell) return;
        this.techList.removeAllChildren();
        const proxy = ExtUnionCommand.getInstance().proxy;
        for (const def of ExtConfig.union.tech) {
            const lv = proxy.techs[def.id] || 0;
            const cell = instantiate(this.techCell);
            cell.active = true;
            const lab = cell.getComponentInChildren(Label);
            if (lab) lab.string = `${def.name} Lv.${lv}/${def.max_level}`;
            const btn = cell.getComponentInChildren(Button);
            if (btn) btn.interactable = lv < def.max_level;
            cell.on(Node.EventType.TOUCH_END, () => this.onUpgradeTech(def.id), this);
            this.techList.addChild(cell);
        }
    }

    private roleLevel(r: string): number { return ExtConfig.union.roles[r] || 0; }

    onDestroy() { EventMgr.targetOff(this); }
}
