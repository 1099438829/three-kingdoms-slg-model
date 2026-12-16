/**
 * MapCommand.ts —— 地图只读数据入口（供 Ext 模块读取主城坐标/玩家 id/联盟 id）
 *
 * 数据来源：ServerSession（role.enterServer / role.myCity / ext.sync 回包）。
 * 未联网（离线演示）时退回本地默认值，保证扩展模块可独立演示。
 */
import { ServerSession } from '../network/ServerSession';

/** 离线演示兜底主城坐标（与服务端地图格子坐标同量纲） */
const OFFLINE_CITY = { x: 10, y: 10 };

export default class MapCommand {
    private static _inst: MapCommand = null;
    public static getInstance(): MapCommand { if (!this._inst) this._inst = new MapCommand(); return this._inst; }

    public cityProxy = {
        getMyMainCity: (): { x: number; y: number } | null => {
            const c = ServerSession.city;
            if (c && Number.isFinite(Number(c.x)) && Number.isFinite(Number(c.y))) {
                return { x: Number(c.x), y: Number(c.y) };
            }
            return { x: OFFLINE_CITY.x, y: OFFLINE_CITY.y };
        },
        getMyPlayerId: (): number => {
            return ServerSession.rid > 0 ? ServerSession.rid : 1001;
        },
        get myUnionId(): number {
            return ServerSession.unionId > 0 ? ServerSession.unionId : (ServerSession.inRole ? 0 : 1);
        },
    };
}
