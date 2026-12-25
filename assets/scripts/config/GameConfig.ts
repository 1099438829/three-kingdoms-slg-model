import { sys } from 'cc';

// Runtime connection settings are deliberately separate from account tokens.
// They are not secrets and can be edited from the lifecycle service panel.
const SERVER_URL_KEY = 'sanguozhi_server_url_v1';
const WEB_URL_KEY = 'sanguozhi_web_url_v1';
const APP_URL_KEY = 'sanguozhi_app_url_v1';

function readStored(key: string): string {
    try { return sys.localStorage.getItem(key) || ''; } catch (e) { return ''; }
}

function writeStored(key: string, value: string): void {
    try {
        if (value) sys.localStorage.setItem(key, value);
        else sys.localStorage.removeItem(key);
    } catch (e) { /* storage may be unavailable in private mode */ }
}

function normalizeHttpUrl(raw: string): string {
    const value = String(raw || '').trim().replace(/\/+$/, '');
    if (!value) return '';
    // Do not accept credentials or non-HTTP schemes in a runtime URL. The
    // server performs a second allowlist check for payment return URLs.
    if (!/^https?:\/\/[^\s/]+(?:\/[^\s]*)?$/i.test(value) || value.indexOf('@') >= 0) return '';
    return value;
}

function normalizeWebSocketUrl(raw: string): string {
    const value = String(raw || '').trim().replace(/\/+$/, '');
    if (!value) return '';
    return /^wss?:\/\/[^\s/]+(?:\/[^\s]*)?$/i.test(value) && value.indexOf('@') < 0 ? value : '';
}

const GameConfig = {
    // Legacy WebSocket endpoint. Leave empty for the offline demo. Deployments
    // can set window.__SERVER_URL__ without changing the client bundle.
    serverUrl: '',
    // HTTP API origin. Empty means same-origin relative /api/v1 requests on Web.
    webUrl: '',
    // Public application origin used for payment return URLs on native builds.
    appUrl: '',
    // 是否在启动时自动连接服务器（false 则保持离线演示）
    autoConnect: true,
    // 调试开关：真机/测试可用 window.__SERVER_URL__ = 'wss://game.example.com/ws' 覆盖；__DISABLE_SERVER__ 关闭联机
    resolveServerUrl(): string {
        try {
            const w: any = typeof window !== 'undefined' ? window : null;
            if (w && w.__DISABLE_SERVER__) return '';
            if (w && w.__SERVER_URL__) return String(w.__SERVER_URL__);
        } catch (e) { /* ignore */ }
        return GameConfig.serverUrl || readStored(SERVER_URL_KEY);
    },
    /** HTTP API origin. Empty means same-origin relative /api/v1 requests. */
    resolveWebUrl(): string {
        try {
            const w: any = typeof window !== 'undefined' ? window : null;
            if (w && w.__WEB_URL__) return String(w.__WEB_URL__);
        } catch (e) { /* ignore */ }
        const configured = GameConfig.webUrl || readStored(WEB_URL_KEY);
        if (configured) return configured;
        try {
            const w: any = typeof window !== 'undefined' ? window : null;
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
        } catch (e) { /* ignore */ }
        const configured = GameConfig.appUrl || readStored(APP_URL_KEY);
        if (configured) return configured;
        try {
            const w: any = typeof window !== 'undefined' ? window : null;
            if (w && w.location && (w.location.protocol === 'http:' || w.location.protocol === 'https:')) {
                return w.location.origin;
            }
        } catch (e) { /* ignore */ }
        return '';
    },
    /** Save all connection settings atomically from the service panel. */
    setConnectionSettings(server: string, web: string, app: string): boolean {
        const serverValue = normalizeWebSocketUrl(server);
        const webValue = normalizeHttpUrl(web);
        const appValue = normalizeHttpUrl(app);
        if ((String(server || '').trim() && !serverValue) ||
            (String(web || '').trim() && !webValue) || (String(app || '').trim() && !appValue)) return false;
        GameConfig.serverUrl = serverValue;
        GameConfig.webUrl = webValue;
        GameConfig.appUrl = appValue;
        writeStored(SERVER_URL_KEY, serverValue);
        writeStored(WEB_URL_KEY, webValue);
        writeStored(APP_URL_KEY, appValue);
        return true;
    },
    /** Save connection settings without requiring a new Android/Web bundle. */
    setServerUrl(raw: string): boolean {
        const value = normalizeWebSocketUrl(raw);
        if (String(raw || '').trim() && !value) return false;
        GameConfig.serverUrl = value;
        writeStored(SERVER_URL_KEY, value);
        return true;
    },
    setWebUrl(raw: string): boolean {
        const value = normalizeHttpUrl(raw);
        if (String(raw || '').trim() && !value) return false;
        GameConfig.webUrl = value;
        writeStored(WEB_URL_KEY, value);
        return true;
    },
    setAppUrl(raw: string): boolean {
        const value = normalizeHttpUrl(raw);
        if (String(raw || '').trim() && !value) return false;
        GameConfig.appUrl = value;
        writeStored(APP_URL_KEY, value);
        return true;
    },
};

export { GameConfig };
