/**
 * ExtUIRouter.ts —— 扩展 Prefab 加载路由（复用原 LoaderManager）
 * 挂载：ExtModule.init 后由 EventMgr 事件驱动；Prefab 放 assets/resources/prefab_ext/
 * 事件：ext.ui.open {name} / ext.union.openTerritory / ext.equip.open {generalId}
 */
import { Node, Prefab, instantiate, resources, director } from 'cc';
import { EventMgr } from '../utils/EventMgr';
import { LogicEvent } from '../common/LogicEvent';
import GeneralEquipLogic from './GeneralEquipLogic';

export default class ExtUIRouter {
    private static opened: Map<string, Node> = new Map();

    public static init(): void {
        EventMgr.on('ext.ui.open', ExtUIRouter.open, ExtUIRouter);
        EventMgr.on('ext.union.openTerritory', () => ExtUIRouter.open({ name: 'UnionTerritory' }), ExtUIRouter);
        EventMgr.on('ext.equip.open', (msg: any) => ExtUIRouter.open({ name: 'GeneralEquip', generalId: msg.generalId }), ExtUIRouter);
    }

    public static open(msg: { name: string, generalId?: number }): void {
        const exist = ExtUIRouter.opened.get(msg.name);
        if (exist && exist.isValid) {
            exist.active = true;
            if (msg.name === 'GeneralEquip' && msg.generalId != null) {
                exist.getComponent(GeneralEquipLogic)?.setData(msg.generalId);
            }
            return;
        }
        resources.load(`prefab_ext/${msg.name}`, Prefab, (e, prefab) => {
            if (e || !prefab) {
                EventMgr.emit(LogicEvent.showToast, `面板 ${msg.name} 加载失败`);
                return;
            }
            const node = instantiate(prefab);
            // 挂到当前场景根（与原UI同层，2D Canvas下）
            const scene = director.getScene();
            const canvas = scene?.getChildByName('Canvas') || scene;
            canvas.addChild(node);
            ExtUIRouter.opened.set(msg.name, node);
            if (msg.name === 'GeneralEquip' && msg.generalId != null) {
                node.getComponent(GeneralEquipLogic)?.setData(msg.generalId);
            }
        });
    }

    public static close(name: string): void {
        const n = ExtUIRouter.opened.get(name);
        if (n && n.isValid) n.active = false;
    }

    public static destroyAll(): void {
        ExtUIRouter.opened.forEach(n => { if (n.isValid) n.destroy(); });
        ExtUIRouter.opened.clear();
        EventMgr.targetOff(ExtUIRouter);
    }
}
