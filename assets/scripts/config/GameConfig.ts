// /**连接配置*/

const GameConfig = {
    // Legacy WebSocket endpoint. Leave empty for the offline demo. Deployments
    // can set window.__SERVER_URL__ without changing the client bundle.
    serverUrl: "",
    // HTTP API origin. Empty means same-origin relative /api/v1 requests.
    webUrl: "",
    // Public application origin used for payment return URLs on native builds.
    appUrl: "",
    // 是否在启动时自动连接服务器（false 则保持离线演示）
    autoConnect: true,
    // 调试开关：真机/测试可用 window.__SERVER_URL__ = 'wss://game.example.com/ws' 覆盖；__DISABLE_SERVER__ 关闭联机
    resolveServerUrl(): string {
        try {
            const w: any = typeof window !== 'undefined' ? window : null;
            if (w && w.__DISABLE_SERVER__) return '';
            if (w && w.__SERVER_URL__) return String(w.__SERVER_URL__);
        } catch (e) { /* ignore */ }
        return GameConfig.serverUrl;
    },
    /** HTTP API origin. Empty means same-origin relative /api/v1 requests. */
    resolveWebUrl(): string {
        try {
            const w: any = typeof window !== 'undefined' ? window : null;
            if (w && w.__WEB_URL__) return String(w.__WEB_URL__);
            if (GameConfig.webUrl) return GameConfig.webUrl;
            if (w && w.location && (w.location.protocol === 'http:' || w.location.protocol === 'https:')) {
                return w.location.origin;
            }
        } catch (e) { /* ignore */ }
        return '';
    },
    /** Public application origin, never an API-only or loopback fallback. */
    resolveAppUrl(): string {
        try {
            const w: any = typeof window !== 'undefined' ? window : null;
            if (w && w.__APP_URL__) return String(w.__APP_URL__).replace(/\/$/, '');
            if (GameConfig.appUrl) return GameConfig.appUrl.replace(/\/$/, '');
            if (w && w.location && (w.location.protocol === 'http:' || w.location.protocol === 'https:')) {
                return w.location.origin;
            }
        } catch (e) { /* ignore */ }
        return '';
    },
}

export { GameConfig };
