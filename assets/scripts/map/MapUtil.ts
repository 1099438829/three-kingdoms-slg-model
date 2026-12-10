// 【验证工程stub】接口与原 MapUtil 兼容（mapCellToPixelPoint/mapPixelToCellPoint）。
// 生产部署时使用原仓库 assets/scripts/map/MapUtil.ts（依赖 TiledMap 初始化）。
import { Vec2, v2 } from 'cc';
export default class MapUtil {
    private static tileW = 256; private static tileH = 128;
    private static mapW = 20; private static mapH = 20;
    public static mapCellToPixelPoint(p: Vec2): Vec2 {
        // 等距菱形：cell(x,y)→pixel（与原实现同构的简化线性式）
        return v2((p.x - p.y) * this.tileW * 0.5, -(p.x + p.y) * this.tileH * 0.5);
    }
    public static mapPixelToCellPoint(p: Vec2): Vec2 {
        const a = p.x / (this.tileW * 0.5), b = -p.y / (this.tileH * 0.5);
        return v2((a + b) / 2, (b - a) / 2);
    }
    public static getIdByCellPoint(x: number, y: number): number { return x + y * this.mapW; }
    public static getCellPointById(id: number): Vec2 { return v2(id % this.mapW, Math.floor(id / this.mapW)); }
}
