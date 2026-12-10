/**
 * ExtUnionProxy.ts —— 联盟领土数据模型（自建，不改原 UnionProxy）
 * 原 UnionProxy 提供联盟基础信息（id/name/major）；本领土数据独立缓存
 * 坐标：与原地图一致的格子坐标（MapUtil cell point），放置校验用像素半径换算
 */
import { NetManager } from '../network/socket/NetManager';
import { ExtConfig } from './ExtConfig';
import MapCommand from '../map/MapCommand';

export interface FlagData { id: string; x: number; y: number; durability: number; buildEndAt: number; }
export interface FortressData { id: string; x: number; y: number; level: number; }
export interface FieldData { id: string; type: string; x: number; y: number; active: boolean; }

export class ExtUnionProxy {
    public flags: FlagData[] = [];
    public fortresses: FortressData[] = [];
    public fields: FieldData[] = [];
    public techs: Record<string, number> = {};
    public honor: number = 0;          // 联盟荣誉（服务端回包）
    public myRole: string = 'R1';      // R1-R5（由原联盟 title 映射：0盟主→R5,1副盟→R4,成员→R1）
    public gold: number = 0;

    /** 主城格子坐标（复用原 MapCityProxy，只读） */
    public get ownCityPos(): { x: number, y: number } {
        const c = MapCommand.getInstance().cityProxy.getMyMainCity();
        return c ? { x: c.x, y: c.y } : { x: 0, y: 0 };
    }

    public get territory() { return this; }   // 兼容视图层 st.flags/st.techs 访问

    public canAfford(cost: { gold: number, honor: number }): boolean {
        return this.gold >= cost.gold && this.honor >= cost.honor;
    }

    public flagCapacity(): number {
        return ExtConfig.union.flag.max_active_flags_base + (this.techs['tech_flag_capacity'] || 0);
    }
    public flagCost(): { gold: number, honor: number } {
        const lv = this.techs['tech_architecture'] || 0;
        const f = ExtConfig.union.flag;
        return { gold: Math.floor(f.cost_gold * (1 - 0.1 * lv)), honor: f.cost_union_honor };
    }

    // ===== 请求 =====
    public requestBuildFlag(x: number, y: number, cost: { gold: number, honor: number }): void {
        NetManager.getInstance().send({ name: 'ext.union.buildFlag', msg: { x, y, cost } });
    }
    public requestBuildFortress(x: number, y: number): void {
        const f = ExtConfig.union.fortress;
        NetManager.getInstance().send({ name: 'ext.union.buildFortress', msg: { x, y, cost: { gold: f.cost_gold, honor: f.cost_union_honor } } });
    }
    public requestTechUpgrade(techId: string, costHonor: number): void {
        NetManager.getInstance().send({ name: 'ext.union.techUp', msg: { techId, costHonor } });
    }
    public requestTerritory(): void {
        NetManager.getInstance().send({ name: 'ext.union.territory', msg: {} });
    }
}
