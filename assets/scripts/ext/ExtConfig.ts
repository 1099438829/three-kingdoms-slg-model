/**
 * ExtConfig.ts —— 三张新配置加载器（完整版）
 * 加载方式：复用原 LoaderManager.startLoadList（与 Main.ts 加载 basic.json 同构）
 * 位置：assets/resources/config/{item_config,map_config,union_config}.json
 */
import { JsonAsset } from 'cc';
import LoaderManager, { LoadData, LoadDataType } from '../core/LoaderManager';

export interface ItemDef {
    id: string; name: string; type: string; icon: string;
    stackable: boolean; max_stack: number; quality: number;
    effect?: any; crafts?: string;
}
export interface EquipDef {
    id: string; name: string; slot: string; set_id: string; quality: number; icon: string;
    attributes: Record<string, number>; craft_cost: Record<string, number>;
    craft_time_sec: number; require_blueprint?: string;
}
export interface SetDef { set_id: string; name: string; badge: string; bonus: Record<string, number>; required_pieces: number; }

export class ExtConfig {
    static item: any = null;   // item_config.json
    static map: any = null;    // map_config.json
    static union: any = null;  // union_config.json

    static loadAll(): Promise<void> {
        return new Promise((resolve, reject) => {
            const list = [
                new LoadData('config/item_config', LoadDataType.FILE, JsonAsset),
                new LoadData('config/map_config', LoadDataType.FILE, JsonAsset),
                new LoadData('config/union_config', LoadDataType.FILE, JsonAsset),
            ];
            LoaderManager.getInstance().startLoadList(list,
                (_percent: number) => { /* 静默加载，不打断原loading */ },
                (error: Error, _paths: string[], datas: any[]) => {
                    if (error) { reject(error); return; }
                    ExtConfig.item = (datas[0] as JsonAsset).json;
                    ExtConfig.map = (datas[1] as JsonAsset).json;
                    ExtConfig.union = (datas[2] as JsonAsset).json;
                    resolve();
                }, ExtConfig);
        });
    }

    static itemDef(id: string): ItemDef | null {
        return this.item?.items.find((i: ItemDef) => i.id === id) || null;
    }
    static equipDef(id: string): EquipDef | null {
        return this.item?.equipments.find((e: EquipDef) => e.id === id) || null;
    }
    static setDef(id: string): SetDef | null {
        return this.item?.sets.find((s: SetDef) => s.set_id === id) || null;
    }
}
