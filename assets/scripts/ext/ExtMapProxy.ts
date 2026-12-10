/**
 * ExtMapProxy.ts —— 地图扩展数据（关卡/圣地占领状态，自建不改 MapProxy）
 */
import { NetManager } from '../network/socket/NetManager';

export interface NodeOwner { kind: string; id: string; unionId: number; unionColor: string; holdEndAt: number; }

export class ExtMapProxy {
    public owners: Record<string, NodeOwner> = {};   // key = kind_id
    public clearedRegions: Set<string> = new Set();

    public ownerOf(kind: string, id: string): NodeOwner | null {
        return this.owners[`${kind}_${id}`] || null;
    }
    public requestMapExt(): void {
        NetManager.getInstance().send({ name: 'ext.map.state', msg: {} });
    }
}
