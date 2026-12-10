// 【验证工程stub】仅提供 ExtUnionProxy 用到的 cityProxy 只读接口。
// 生产部署时使用原仓库 MapCommand（完整地图业务）。
export default class MapCommand {
    private static _inst: MapCommand = null;
    public static getInstance(): MapCommand { if (!this._inst) this._inst = new MapCommand(); return this._inst; }
    public cityProxy = {
        getMyMainCity(): { x: number, y: number } | null { return { x: 10, y: 10 }; },
        getMyPlayerId(): number { return 1001; },
        myUnionId: 1,
    };
}
