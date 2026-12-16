/**
 * ExtItemProxy.ts —— 道具/装备数据模型（自建，不改 GeneralProxy/原背包）
 * 协议：ext.item.*（新增协议名，走原 NetManager 通道）
 * 数据权威在服务端；本 Proxy 仅缓存回包 + 广播视图事件
 */
import { EventMgr } from '../utils/EventMgr';
import { NetManager } from '../network/socket/NetManager';
import { ExtConfig } from './ExtConfig';

export class ExtItemProxy {
    /** 背包 {itemId: count}（消耗品/材料/图纸/成品装备统一计数） */
    public bag: Record<string, number> = {};
    /** 已佩戴 {generalId: {slot: equipId}} */
    public equipped: Record<number, Record<string, string>> = {};
    /** 金币缓存（由 ExtItemCommand 从 role.myRoleRes 回包同步，只读镜像） */
    public gold: number = 0;

    public has(itemId: string, n: number): boolean {
        return (this.bag[itemId] || 0) >= n;
    }
    public hasGold(n: number): boolean { return this.gold >= n; }

    /** 套装激活判定：同 set_id 件数 ≥ required_pieces */
    public activeSetBonus(generalId: number): Record<string, number> {
        const slots = this.equipped[generalId] || {};
        const countBySet: Record<string, number> = {};
        for (const slot in slots) {
            const def = ExtConfig.equipDef(slots[slot]);
            if (def) countBySet[def.set_id] = (countBySet[def.set_id] || 0) + 1;
        }
        const bonus: Record<string, number> = {};
        for (const setId in countBySet) {
            const s = ExtConfig.setDef(setId);
            if (s && countBySet[setId] >= s.required_pieces) {
                for (const k in s.bonus) bonus[k] = (bonus[k] || 0) + s.bonus[k];
            }
        }
        return bonus;
    }

    /** 装备基础属性合计（不含套装） */
    public equipAttrs(generalId: number): Record<string, number> {
        const slots = this.equipped[generalId] || {};
        const attrs: Record<string, number> = {};
        for (const slot in slots) {
            const def = ExtConfig.equipDef(slots[slot]);
            if (def) for (const k in def.attributes) attrs[k] = (attrs[k] || 0) + def.attributes[k];
        }
        return attrs;
    }

    // ===== 请求（服务端权威扣除/校验） =====
    public requestSync(): void {
        NetManager.getInstance().send({ name: 'ext.sync', msg: {} });
    }
    public requestUse(itemId: string, effect: any): void {
        NetManager.getInstance().send({ name: 'ext.item.use', msg: { itemId, effect } });
    }
    public requestProduce(matId: string, p: any): void {
        NetManager.getInstance().send({ name: 'ext.forge.produce', msg: { matId, costGold: p.cost_gold, timeSec: p.time_sec } });
    }
    public requestCraft(equipId: string, cost: Record<string, number>, timeSec: number): void {
        NetManager.getInstance().send({ name: 'ext.forge.craft', msg: { equipId, cost, timeSec } });
    }
    public requestSmelt(equipId: string, returnPercent: number): void {
        NetManager.getInstance().send({ name: 'ext.forge.smelt', msg: { equipId, returnPercent } });
    }
    public requestEquip(generalId: number, equipId: string, slot: string): void {
        NetManager.getInstance().send({ name: 'ext.equip.wear', msg: { generalId, equipId, slot } });
    }
    public requestUnequip(generalId: number, slot: string): void {
        NetManager.getInstance().send({ name: 'ext.equip.takeOff', msg: { generalId, slot } });
    }
}
