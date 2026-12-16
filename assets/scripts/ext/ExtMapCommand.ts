/**
 * ExtMapCommand.ts —— 地图扩展协议处理（关卡/圣地占领、迷雾清除）
 */
import { EventMgr } from '../utils/EventMgr';
import { ExtMapProxy, NodeOwner } from './ExtMapProxy';
import { extPayload } from './ExtPush';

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

    private onState(packet: any): void {
        const msg: { owners?: NodeOwner[], cleared?: string[] } = extPayload(packet) || {};
        (msg.owners || []).forEach(o => { this._proxy.owners[`${o.kind}_${o.id}`] = o; });
        (msg.cleared || []).forEach(r => this._proxy.clearedRegions.add(r));
        EventMgr.emit('ext.map.view');
    }

    private onOwner(packet: any): void {
        const o: NodeOwner = extPayload(packet);
        if (!o || !o.kind) return;
        this._proxy.owners[`${o.kind}_${o.id}`] = o;
        EventMgr.emit('ext.map.owner.view', o);   // MapRegionManager 换边框色
    }

    private onRegionClear(packet: any): void {
        const msg: { regionId: string } = extPayload(packet) || { regionId: '' };
        if (!msg.regionId) return;
        this._proxy.clearedRegions.add(msg.regionId);
        EventMgr.emit('ext.map.fogClear', msg);   // MapRegionManager.clearFog
    }
}
