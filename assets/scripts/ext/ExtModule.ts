/**
 * ExtModule.ts —— 增量模块总入口（唯一挂载引导）
 * 挂载点：assets/scripts/Main.ts onLoad() 业务模块初始化区末尾追加一行：
 *   ExtModule.init();   // 在 ArmyCommand.getInstance(); 之后
 * 职责：加载三张新配置 → 初始化 Ext 三件套 Command/Proxy → 注册扩展事件
 * 基线：不改任何原 Command/Proxy；全部经 EventMgr 与原总线通信
 */
import { EventMgr } from '../utils/EventMgr';
import { ExtConfig } from './ExtConfig';
import ExtItemCommand from './ExtItemCommand';
import ExtUnionCommand from './ExtUnionCommand';
import ExtMapCommand from './ExtMapCommand';
import ExtUIRouter from './ExtUIRouter';
import { NetManager } from '../network/socket/NetManager';
import { LogicEvent } from '../common/LogicEvent';

export default class ExtModule {
    private static _inited = false;
    /** 配置加载完成 + Command 注册完毕 */
    public static ready = false;

    public static init(): void {
        if (this._inited) return;
        this._inited = true;

        // 1. 三张配置（与 basic.json 同级，原 basic.json 零改动）
        ExtConfig.loadAll().then(() => {
            // 2. 扩展 Command（内部自建 Proxy，注册 ext.* 协议监听）
            ExtItemCommand.getInstance();
            ExtUnionCommand.getInstance();
            ExtMapCommand.getInstance();
            ExtUIRouter.init();
            this.ready = true;
            EventMgr.emit('ext.ready');
        }).catch((e) => {
            console.error('[ExtModule] config load fail', e);
            EventMgr.emit(LogicEvent.showToast, '扩展配置加载失败');
        });
    }

    /** 主动向服务端请求扩展模块全量同步（已联网时有效） */
    public static sync(): void {
        try {
            NetManager.getInstance().send({ name: 'ext.sync', msg: {} });
        } catch (e) { /* 离线忽略 */ }
    }

    /** 可回滚性：销毁全部扩展单例（验收清单第14条） */
    public static destroy(): void {
        ExtUIRouter.destroyAll();
        ExtItemCommand.destory();
        ExtUnionCommand.destory();
        ExtMapCommand.destory();
        this._inited = false;
        this.ready = false;
    }
}
