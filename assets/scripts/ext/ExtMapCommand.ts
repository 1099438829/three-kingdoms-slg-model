/**
 * ExtMapCommand.ts —— 地图扩展协议处理（关卡/圣地占领、迷雾清除）
 */
import { EventMgr } from '../utils/EventMgr';
import { ExtMapProxy, NodeOwner } from './ExtMapProxy';

export default class ExtMapCommand {
    protected static _instance: ExtMapCommand = null;
    public static getInstance(): ExtMapCommand {
        if (this._instance == null) this._instance = new ExtMapCommand();
        return this._instance;
    }
    public static destory(): boolean {
        if (this._instance) { EventMgr.targetOff(this._instance); this._instance = null; return true; }
        return false;
    }

    protected _proxy: ExtMapProxy = new ExtMapProxy();
    public get proxy(): ExtMapProxy { return this._proxy; }

    constructor() {
        EventMgr.on('ext.map.state', this.onState, this);
        EventMgr.on('ext.map.owner', this.onOwner, this);
        EventMgr.on('ext.map.regionClear', this.onRegionClear, this);
    }

    private onState(msg: { owners: NodeOwner[], cleared: string[] }): void {
        msg.owners.forEach(o => { this._proxy.owners[`${o.kind}_${o.id}`] = o; });
        msg.cleared.forEach(r => this._proxy.clearedRegions.add(r));
        EventMgr.emit('ext.map.view');
    }

    private onOwner(o: NodeOwner): void {
        this._proxy.owners[`${o.kind}_${o.id}`] = o;
        EventMgr.emit('ext.map.owner.view', o);   // MapRegionManager 换边框色
    }

    private onRegionClear(msg: { regionId: string }): void {
        this._proxy.clearedRegions.add(msg.regionId);
        EventMgr.emit('ext.map.fogClear', msg);   // MapRegionManager.clearFog
    }
}
