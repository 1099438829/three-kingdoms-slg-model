// /**连接配置*/

import { _decorator } from 'cc';
const GameConfig = {
    serverUrl: "ws://127.0.0.1:8004",
    webUrl: "http://127.0.0.1:8088",
    // 是否在启动时自动连接服务器（false 则保持离线演示）
    autoConnect: true,
    // 调试开关：真机/测试可用 window.__SERVER_URL__ = 'ws://192.168.x.x:8004' 覆盖；__DISABLE_SERVER__ 关闭联机
    resolveServerUrl(): string {
        try {
            const w: any = typeof window !== 'undefined' ? window : null;
            if (w && w.__DISABLE_SERVER__) return '';
            if (w && w.__SERVER_URL__) return String(w.__SERVER_URL__);
        } catch (e) { /* ignore */ }
        return GameConfig.serverUrl;
    },
}
export { GameConfig };
