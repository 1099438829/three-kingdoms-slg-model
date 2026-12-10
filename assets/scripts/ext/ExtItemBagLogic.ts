/**
 * ExtItemBagLogic.ts —— 背包面板（完整实现，对齐真实API）
 * 挂载：assets/prefab/ItemBag.prefab（新建）
 *   入口：MapUIScene.prefab 右侧按钮区新增"背包"按钮 → ExtUIRouter.open('ItemBag')
 * 真实API对齐：EventMgr.on/off/emit；LoaderManager.startLoad；Toast经LogicEvent.showToast
 */
import { _decorator, Component, Node, Prefab, Sprite, SpriteFrame, Label, instantiate, resources } from 'cc';
import { ExtConfig } from './ExtConfig';
import ExtItemCommand from './ExtItemCommand';
import { EventMgr } from '../utils/EventMgr';
import { LogicEvent } from '../common/LogicEvent';
const { ccclass, property } = _decorator;

@ccclass('ExtItemBagLogic')
export default class ExtItemBagLogic extends Component {
    @property(Node) gridRoot: Node = null!;
    @property(Prefab) itemCell: Prefab = null!;
    @property(Node) useConfirm: Node = null!;
    @property(Label) confirmLabel: Label = null!;

    private _tab: string = 'consumable';
    private _pendingUse: string = '';

    onLoad() {
        EventMgr.on('ext.item.view', this.refresh, this);
        this.refresh();
    }

    public setTab(tab: string): void { this._tab = tab; this.refresh(); }

    public refresh(): void {
        if (!ExtConfig.item) return;
        this.gridRoot.removeAllChildren();
        const bag = ExtItemCommand.getInstance().proxy.bag;
        let defs: any[];
        if (this._tab === 'equipment') defs = ExtConfig.item.equipments;
        else defs = ExtConfig.item.items.filter((i: any) => i.type === this._tab);
        for (const def of defs) {
            const count = bag[def.id] || 0;
            if (count <= 0) continue;
            const cell = instantiate(this.itemCell);
            cell.active = true;
            const sp = cell.getComponentInChildren(Sprite);
            resources.load(def.icon + '/spriteFrame', SpriteFrame, (e, sf) => {
                if (!e && sp && sp.isValid) sp.spriteFrame = sf;   // Filter=Point 由图集meta设置
            });
            const lab = cell.getComponentInChildren(Label);
            if (lab) lab.string = `${count}`;
            cell.on(Node.EventType.TOUCH_END, () => this.onCellTap(def), this);
            this.gridRoot.addChild(cell);
        }
    }

    private onCellTap(def: any): void {
        if (def.type !== 'consumable') {
            EventMgr.emit(LogicEvent.showToast, def.type === 'equipment' ? '请在统帅详情页佩戴' : '材料请在铁匠铺使用');
            return;
        }
        this._pendingUse = def.id;
        this.confirmLabel.string = `使用「${def.name}」？\n${this.effectText(def.effect)}`;
        this.useConfirm.active = true;
    }

    /** 确认按钮绑定此方法（ItemBag.prefab/UseConfirm/BtnOk） */
    public onConfirmUse(): void {
        const def = ExtConfig.itemDef(this._pendingUse);
        this.useConfirm.active = false;
        if (!def) return;
        if (!ExtItemCommand.getInstance().proxy.has(def.id, 1)) {
            EventMgr.emit(LogicEvent.showToast, '数量不足');
            return;
        }
        ExtItemCommand.getInstance().proxy.requestUse(def.id, def.effect);
        this._pendingUse = '';
    }

    public onCancelUse(): void { this.useConfirm.active = false; this._pendingUse = ''; }

    private effectText(e: any): string {
        if (!e) return '';
        if (e.type === 'speedup') return `${e.scope === 'all' ? '任意' : e.scope}队列 -${e.seconds / 60}分钟`;
        if (e.type === 'shield') return `主城护盾 ${e.seconds / 3600}小时`;
        if (e.type === 'teleport') return e.scope === 'union_territory' ? '迁往联盟领土（需连通）' : '迁城';
        if (e.type === 'buff') return `${e.stat} +${Math.round(e.value * 100)}% 持续${e.seconds / 3600}小时`;
        if (e.type === 'general_exp') return `统帅经验 +${e.value}`;
        return '';
    }

    onDestroy() { EventMgr.targetOff(this); }
}
