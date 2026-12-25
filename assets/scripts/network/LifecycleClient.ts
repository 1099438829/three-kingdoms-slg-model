import { sys } from 'cc';
import { GameConfig } from '../config/GameConfig';

const TOKEN_KEY = 'sanguozhi_lifecycle_token_v1';
// GM credentials are intentionally session-only. In particular, do not write
// an administrator token to shared localStorage on a player device.
const LEGACY_GM_TOKEN_KEY = 'sanguozhi_lifecycle_gm_token_v1';

export interface LifecyclePlayer {
    accountId: number;
    nickname: string;
    food: number;
    wood: number;
    stone: number;
    gold: number;
    gems: number;
    points: number;
    energy: number;
    tickets: number;
    seasonCoin: number;
    speedupMin: number;
    inventory: Record<string, number>;
    mail: LifecycleMail[];
    version: number;
    updatedAt: string;
}

export interface LifecycleMail {
    id: number;
    sender: string;
    subject: string;
    body: string;
    rewards: Record<string, number>;
    read: boolean;
    claimed: boolean;
    createdAt: string;
}

export interface LifecycleProduct {
    id: string;
    name: string;
    description: string;
    currency: 'gems' | 'points' | 'cash';
    price: number;
    rewards: Record<string, number>;
    badge: string;
    active: boolean;
}

export interface LifecycleChatMessage {
    id: number;
    accountId: number;
    nickname: string;
    channel: 'world' | 'alliance';
    body: string;
    createdAt: string;
}

export interface LifecycleOrder {
    orderNo: string;
    accountId: number;
    productId: string;
    channel: string;
    amountCents: number;
    status: string;
    providerRef: string;
    payload: Record<string, string>;
    createdAt: string;
    updatedAt: string;
}

export interface LifecycleCheckout {
    url: string;
    providerRef: string;
    payload: Record<string, string>;
}

export interface LifecycleAuthResponse {
    token: string;
    account: { id: number; username: string; nickname: string; status: number };
    player: LifecyclePlayer;
}

export interface LifecycleShopResponse {
    products: LifecycleProduct[];
    player: LifecyclePlayer;
}

export interface LifecycleCheckoutResponse {
    order: LifecycleOrder;
    checkout: LifecycleCheckout;
}

export interface LifecycleStats {
    accounts: number;
    players: number;
    orders: number;
    deliveredOrders: number;
    chatMessages: number;
}

export class LifecycleApiError extends Error {
    public status: number;
    public code: string;

    constructor(message: string, status = 0, code = 'request_failed') {
        super(message);
        this.name = 'LifecycleApiError';
        this.status = status;
        this.code = code;
    }
}

/**
 * Thin HTTP client for the lifecycle service.  It deliberately uses relative
 * URLs by default so a Cocos web preview can proxy /api/v1 to the Go service.
 * Set window.__WEB_URL__ when the API is deployed on another origin.
 */
export class LifecycleClient {
    public token = '';
    public gmToken = '';

    constructor() {
        try {
            this.token = sys.localStorage.getItem(TOKEN_KEY) || '';
            // Remove tokens persisted by older versions; administrator
            // credentials must not survive a browser/profile cleanup cycle.
            sys.localStorage.removeItem(LEGACY_GM_TOKEN_KEY);
        } catch (e) { /* storage may be unavailable in private mode */ }
    }

    public setToken(token: string): void {
        this.token = token || '';
        try {
            if (this.token) sys.localStorage.setItem(TOKEN_KEY, this.token);
            else sys.localStorage.removeItem(TOKEN_KEY);
        } catch (e) { /* ignore */ }
    }

    public setGMToken(token: string): void {
        this.gmToken = token || '';
        try { sys.localStorage.removeItem(LEGACY_GM_TOKEN_KEY); } catch (e) { /* ignore */ }
    }

    public get authenticated(): boolean { return !!this.token; }

    private url(path: string): string {
        const base = GameConfig.resolveWebUrl().replace(/\/$/, '');
        return `${base}/api/v1${path}`;
    }

    private async request<T>(path: string, options: any = {}, auth: 'session' | 'gm' | 'none' = 'session'): Promise<T> {
        const headers: Record<string, string> = {
            'Accept': 'application/json',
            ...(options.headers || {}),
        };
        if (options.body !== undefined && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
        if (auth === 'session' && this.token) {
            headers['Authorization'] = `Bearer ${this.token}`;
            headers['X-Session-Token'] = this.token;
        } else if (auth === 'gm' && this.gmToken) {
            headers['Authorization'] = `Bearer ${this.gmToken}`;
        }
        let response: Response;
        try {
            response = await fetch(this.url(path), {
                method: options.method || (options.body === undefined ? 'GET' : 'POST'),
                headers,
                body: options.body === undefined ? undefined : JSON.stringify(options.body),
            });
        } catch (e) {
            throw new LifecycleApiError('无法连接生活服务，请检查后端或反向代理配置', 0, 'network_error');
        }
        const text = await response.text();
        let body: any = {};
        try { body = text ? JSON.parse(text) : {}; } catch (e) {
            throw new LifecycleApiError(`服务返回了无法识别的响应（HTTP ${response.status}）`, response.status, 'invalid_response');
        }
        if (!response.ok || body.code !== 0) {
            throw new LifecycleApiError(body.message || `请求失败（HTTP ${response.status}）`, response.status,
                String(body.error || body.code || response.status));
        }
        return body.data as T;
    }

    public async register(username: string, password: string, nickname: string): Promise<LifecycleAuthResponse> {
        const result = await this.request<LifecycleAuthResponse>('/auth/register', { body: { username, password, nickname } }, 'none');
        this.setToken(result.token);
        return result;
    }

    public async login(username: string, password: string): Promise<LifecycleAuthResponse> {
        const result = await this.request<LifecycleAuthResponse>('/auth/login', { body: { username, password } }, 'none');
        this.setToken(result.token);
        return result;
    }

    public async logout(): Promise<void> {
        try { await this.request('/auth/logout', { method: 'POST', body: {} }); }
        finally { this.setToken(''); }
    }

    public me(): Promise<LifecyclePlayer> { return this.request('/me'); }
    public shop(): Promise<LifecycleShopResponse> { return this.request('/shop'); }

    public async buy(productId: string): Promise<LifecyclePlayer> {
        return this.request('/shop/buy', { body: { productId } });
    }

    public mail(): Promise<LifecycleMail[]> { return this.request('/mail'); }

    public async claimMail(id: number): Promise<LifecyclePlayer> {
        return this.request(`/mail/${id}/claim`, { method: 'POST', body: {} });
    }

    public chat(channel = 'world', limit = 50): Promise<LifecycleChatMessage[]> {
        return this.request(`/chat?channel=${encodeURIComponent(channel)}&limit=${limit}`);
    }

    public sendChat(channel: string, body: string): Promise<LifecycleChatMessage> {
        return this.request('/chat', { body: { channel, body } });
    }

    public checkout(productId: string, channel = ''): Promise<LifecycleCheckoutResponse> {
        const origin = GameConfig.resolveAppUrl();
        return this.request('/checkout', { body: {
            productId, channel,
            successUrl: origin ? `${origin}/?payment=success` : '',
            cancelUrl: origin ? `${origin}/?payment=cancel` : '',
        } });
    }

    public order(orderNo: string): Promise<LifecycleOrder> { return this.request(`/orders/${encodeURIComponent(orderNo)}`); }

    public confirmMock(orderNo: string, mockToken: string): Promise<{ order: LifecycleOrder; player: LifecyclePlayer }> {
        return this.request('/checkout/mock/confirm', { body: { orderNo, mockToken } });
    }

    public gmOverview(): Promise<LifecycleStats> { return this.request('/gm/overview', {}, 'gm'); }
    public gmAccounts(): Promise<Array<{ id: number; username: string; nickname: string; status: number }>> {
        return this.request('/gm/accounts', {}, 'gm');
    }
    public gmAudit(): Promise<Array<{ id: number; actor: string; action: string; detail: string; createdAt: string }>> {
        return this.request('/gm/audit', {}, 'gm');
    }
    public gmSendMail(username: string, subject: string, body: string, rewards?: Record<string, number>): Promise<void> {
        return this.request('/gm/mail', { body: { username, subject, body, rewards: rewards || { points: 100 } } }, 'gm');
    }
    public gmGrant(username: string, rewards: Record<string, number>): Promise<void> {
        return this.request('/gm/grant', { body: { username, rewards } }, 'gm');
    }
}

export const LifecycleAPI = new LifecycleClient();
export default LifecycleAPI;
