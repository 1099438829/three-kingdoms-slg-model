/**
 * ExtItemCommand.ts —— 道具/装备协议处理（与原 UnionCommand 同构单例）
 * 监听：ext.item.update / ext.equip.update / ext.forge.queue（服务端推送）
 * 广播：ext.item.update（背包视图刷新）/ ext.equip.bonus（战报标注）/ ext.speedup（原队列减时）
 * 挂载：ExtModule.init() 中 getInstance()
 */
import { EventMgr } from '../utils/EventMgr';
import { ExtItemProxy } from './ExtItemProxy';
import { LogicEvent } from '../common/LogicEvent';
import { ExtConfig } from './ExtConfig';
import { extPayload } from './ExtPush';

export default class ExtItemCommand {
    protected static _instance: ExtItemCommand = null;
    public static getInstance(): ExtItemCommand {
        if (this._instance == null) this._instance = new ExtItemCommand();
        return this._instance;
    }
    public static destory(): boolean {
        if (this._instance) { EventMgr.targetOff(this._instance); this._instance = null; return true; }
        return false;
    }

    protected _proxy: ExtItemProxy = new ExtItemProxy();
    public get proxy(): ExtItemProxy { return this._proxy; }

    constructor() {
        EventMgr.on('ext.item.update', this.onItemUpdate, this);
        EventMgr.on('ext.equip.update', this.onEquipUpdate, this);
        EventMgr.on('ext.gold.sync', this.onGoldSync, this);
    }

    /** 服务端背包全量/增量回包 */
    private onItemUpdate(packet: any): void {
        const msg: { bag?: Record<string, number>, used?: { itemId: string, effect: any } } = extPayload(packet) || {};
        this._proxy.bag = msg.bag || {};
        if (msg.used && msg.used.effect?.type === 'speedup') {
            // 原队列Logic新增监听此事件自行减时（原函数不改）
            EventMgr.emit('ext.speedup', msg.used.effect);
        }
        EventMgr.emit('ext.item.view', msg);   // 背包/铁匠铺视图刷新
    }

    private onEquipUpdate(packet: any): void {
        const msg: { generalId?: number, slots?: Record<string, string> } = extPayload(packet) || {};
        if (!msg.generalId) return;
        this._proxy.equipped[msg.generalId] = msg.slots || {};
        const bonus = this._proxy.activeSetBonus(msg.generalId);
        // 战报标注：WarReportDesItemLogic 追加的 EquipBonusTag 读取
        EventMgr.emit('ext.equip.bonus', { generalId: msg.generalId, bonus, attrs: this._proxy.equipAttrs(msg.generalId) });
        EventMgr.emit('ext.equip.view', msg);
    }

    private onGoldSync(packet: any): void {
        const v = extPayload(packet);
        this._proxy.gold = Number(v || 0);
        EventMgr.emit('ext.gold.view', this._proxy.gold);
    }
}
