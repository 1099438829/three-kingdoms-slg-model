/**
 * GeneralEquipLogic.ts —— 统帅装备面板（完整实现）
 * 挂载：assets/prefab/GeneralEquip.prefab（新建）
 *   入口：GeneralDes.prefab 装备Tab（ExtEquipTab.mount）→ 'ext.equip.open' → ExtUIRouter
 *   Skill.prefab / SkilInfo.prefab 零改动
 */
import { _decorator, Component, Node, Label, Sprite, SpriteFrame, Prefab, instantiate, resources } from 'cc';
import { ExtConfig } from './ExtConfig';
import ExtItemCommand from './ExtItemCommand';
import { EventMgr } from '../utils/EventMgr';
import { LogicEvent } from '../common/LogicEvent';
const { ccclass, property } = _decorator;

const SLOTS = ['helmet', 'chest', 'weapon', 'gloves', 'legs', 'boots'];
const SLOT_NAMES: Record<string, string> = { helmet: '头盔', chest: '胸甲', weapon: '武器', gloves: '手套', legs: '裤子', boots: '鞋子' };

@ccclass('GeneralEquipLogic')
export default class GeneralEquipLogic extends Component {
    @property(Node) slotList: Node = null!;      // 六部位槽
    @property(Prefab) slotCell: Prefab = null!;
    @property(Node) bagEquipList: Node = null!;  // 可佩戴装备列表
    @property(Prefab) equipCell: Prefab = null!;
    @property(Label) bonusLabel: Label = null!;
    @property(Label) attrLabel: Label = null!;

    private generalId: number = 0;

    onLoad() { EventMgr.on('ext.equip.view', this.refresh, this); }

    public setData(generalId: number): void {
        this.generalId = generalId;
        this.refresh();
    }

    public refresh(): void {
        if (!ExtConfig.item || this.generalId === 0) return;
        const proxy = ExtItemCommand.getInstance().proxy;
        const worn = proxy.equipped[this.generalId] || {};

        // 六部位槽
        this.slotList.removeAllChildren();
        for (const slot of SLOTS) {
            const cell = instantiate(this.slotCell);
            cell.active = true;
            const lab = cell.getComponentInChildren(Label);
            const equipId = worn[slot];
            const def = equipId ? ExtConfig.equipDef(equipId) : null;
            if (lab) lab.string = def ? def.name : SLOT_NAMES[slot];
            if (def) {
                const sp = cell.getComponentInChildren(Sprite);
                resources.load(def.icon + '/spriteFrame', SpriteFrame, (e, sf) => {
                    if (!e && sp && sp.isValid) sp.spriteFrame = sf;
                });
            }
            cell.on(Node.EventType.TOUCH_END, () => {
                if (equipId) proxy.requestUnequip(this.generalId, slot);
            }, this);
            this.slotList.addChild(cell);
        }

        // 背包中的成品装备（count>0 且未佩戴）
        this.bagEquipList.removeAllChildren();
        const wornIds = new Set(Object.values(worn));
        for (const def of ExtConfig.item.equipments) {
            if (!proxy.has(def.id, 1) || wornIds.has(def.id)) continue;
            const cell = instantiate(this.equipCell);
            cell.active = true;
            const lab = cell.getComponentInChildren(Label);
            if (lab) lab.string = `${def.name}（${SLOT_NAMES[def.slot]}）`;
            const sp = cell.getComponentInChildren(Sprite);
            resources.load(def.icon + '/spriteFrame', SpriteFrame, (e, sf) => {
                if (!e && sp && sp.isValid) sp.spriteFrame = sf;
            });
            cell.on(Node.EventType.TOUCH_END, () => this.wear(def.id, def.slot), this);
            this.bagEquipList.addChild(cell);
        }

        // 属性与套装
        const attrs = proxy.equipAttrs(this.generalId);
        this.attrLabel.string = Object.keys(attrs).map(k => `${k}+${attrs[k]}`).join('  ') || '无装备属性';
        const bonus = proxy.activeSetBonus(this.generalId);
        const bkeys = Object.keys(bonus);
        this.bonusLabel.string = bkeys.length ? `套装激活：${bkeys.map(k => `${k}+${bonus[k]}%`).join(' ')}` : '套装未激活';
    }

    private wear(equipId: string, slot: string): void {
        ExtItemCommand.getInstance().proxy.requestEquip(this.generalId, equipId, slot);
        EventMgr.emit(LogicEvent.showToast, '佩戴请求已发送');
    }

    onDestroy() { EventMgr.targetOff(this); }
}
