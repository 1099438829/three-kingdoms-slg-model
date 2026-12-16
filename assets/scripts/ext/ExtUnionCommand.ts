/**
 * ExtUnionCommand.ts —— 联盟领土协议处理
 * 监听：ext.union.territory / ext.union.flagBuilt / ext.union.flagDestroyed / ext.union.techUp
 * 广播：ext.union.territoryChanged（Overlay重算）/ ext.union.view（面板刷新）
 */
import { EventMgr } from '../utils/EventMgr';
import { ExtUnionProxy, FlagData } from './ExtUnionProxy';
import { extPayload } from './ExtPush';

export default class ExtUnionCommand {
    protected static _instance: ExtUnionCommand = null;
    public static getInstance(): ExtUnionCommand {
        if (this._instance == null) this._instance = new ExtUnionCommand();
        return this._instance;
    }
    public static destory(): boolean {
        if (this._instance) { EventMgr.targetOff(this._instance); this._instance = null; return true; }
        return false;
    }

    protected _proxy: ExtUnionProxy = new ExtUnionProxy();
    public get proxy(): ExtUnionProxy { return this._proxy; }

    constructor() {
        EventMgr.on('ext.union.territory', this.onTerritory, this);
        EventMgr.on('ext.union.flagBuilt', this.onFlagBuilt, this);
        EventMgr.on('ext.union.flagDestroyed', this.onFlagDestroyed, this);
        EventMgr.on('ext.union.techUp', this.onTechUp, this);
    }

    private onTerritory(packet: any): void {
        const msg: any = extPayload(packet) || {};
        this._proxy.flags = msg.flags || [];
        this._proxy.fortresses = msg.fortresses || [];
        this._proxy.fields = msg.fields || [];
        this._proxy.techs = msg.techs || {};
        this._proxy.honor = msg.honor || 0;
        this._proxy.gold = msg.gold || 0;
        this._proxy.myRole = msg.myRole || 'R1';
        EventMgr.emit('ext.union.view');
        EventMgr.emit('ext.union.territoryChanged', {});
    }

    private onFlagBuilt(packet: any): void {
        const f: FlagData = extPayload(packet);
        if (!f || !f.id) return;
        this._proxy.flags.push(f);
        EventMgr.emit('ext.union.flagBuilt.view', f);      // Placer 实例化旗帜
        EventMgr.emit('ext.union.territoryChanged', { flagId: f.id });
        EventMgr.emit('ext.union.view');
    }

    private onFlagDestroyed(packet: any): void {
        const msg: { flagId: string } = extPayload(packet) || { flagId: '' };
        this._proxy.flags = this._proxy.flags.filter(f => f.id !== msg.flagId);
        EventMgr.emit('ext.union.territoryChanged', msg);
        EventMgr.emit('ext.union.view');
    }

    private onTechUp(packet: any): void {
        const msg: { techId: string, level: number, honor: number } = extPayload(packet) || { techId: '', level: 0, honor: 0 };
        if (!msg.techId) return;
        this._proxy.techs[msg.techId] = msg.level;
        this._proxy.honor = msg.honor;
        EventMgr.emit('ext.union.view');
    }
}
