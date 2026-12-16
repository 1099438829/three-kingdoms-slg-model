/**
 * ServerSession.ts —— 客户端联机会话引导（连接 → 登录/注册 → 进入服务器 → 扩展数据同步）
 *
 * 位置：assets/scripts/network/ServerSession.ts
 * 职责：
 *   1. 使用 GameConfig.serverUrl 建立 WS 连接（此前全项目无 connect 调用点，服务端协议永远发不出去）
 *   2. account.login；账号不存在时自动 account.register 再登录
 *   3. role.enterServer（角色不存在时 role.create 后重试）
 *   4. role.myCity / role.myRoleRes 拉取主城与金币
 *   5. ext.sync 触发服务端推送 ext.item.update / ext.equip.update / ext.gold.sync /
 *      ext.union.territory / ext.map.state，驱动扩展模块刷新
 *
 * 事件：
 *   server.session.ready   进服 + 扩展同步完成
 *   server.session.failed  { stage, code, message }
 * 说明：连接失败/超时不会抛异常，RokMain 会退回离线演示，不阻塞主流程。
 */
import { sys } from 'cc';
import { NetManager } from './socket/NetManager';
import { NetEvent } from './socket/NetInterface';
import { EventMgr } from '../utils/EventMgr';
import { GameConfig } from '../config/GameConfig';

export interface ServerRole {
    rid: number; uid: number; nickName: string; sex: number; headId: number;
}
export interface ServerCity {
    cityId: number; rid: number; name: string; union_id?: number; union_name?: string;
    x: number; y: number; is_main: boolean; level?: number;
}
export interface ServerRoleRes {
    wood: number; iron: number; stone: number; grain: number; gold: number; decree: number;
}

const ACCOUNT_KEY = 'sanguozhi_account_v1';
const SESSION_KEY = 'sanguozhi_session_v1';

class ServerSessionImpl {
    /** 连接是否已握手完成（NetNodeState.Working） */
    public connected = false;
    /** 是否已拿到登录 session */
    public loggedIn = false;
    /** 是否已进入服务器（有角色 + 有主城） */
    public inRole = false;

    public session = '';
    public role: ServerRole | null = null;
    public roleRes: ServerRoleRes | null = null;
    public cities: ServerCity[] = [];
    public city: ServerCity | null = null;
    public unionId = 0;
    public lastError = '';

    private pending: Promise<boolean> | null = null;
    private handshakeWaiter: ((ok: boolean) => void) | null = null;
    private handshakeCount = 0;

    constructor() {
        // 连接握手完成
        EventMgr.on(NetEvent.ServerCheckLogin, this.onChecked, this);
    }

    public get rid(): number { return this.role ? Number(this.role.rid || 0) : 0; }
    public get gold(): number { return this.roleRes ? Number(this.roleRes.gold || 0) : 0; }
    public get serverUrl(): string { return GameConfig.resolveServerUrl(); }

    private onChecked(): void {
        this.connected = true;
        this.handshakeCount++;
        if (this.handshakeWaiter) {
            const w = this.handshakeWaiter;
            this.handshakeWaiter = null;
            w(true);
            return;
        }
        // 没有等待者时：断线重连（已进服过）需要重置状态并重新进服；
        // 首次握手晚于超时（重试成功）时也在此补一次引导。
        if (this.inRole && this.handshakeCount > 1) {
            this.loggedIn = false;
            this.inRole = false;
        }
        if (!this.inRole && !this.pending) {
            this.bootstrap().catch(() => { /* 重连失败保持离线演示 */ });
        }
    }

    /** 断线重连后需要重新进服（由 NetNode 重连握手回调触发） */
    public resetForReconnect(): void {
        this.connected = false;
        this.loggedIn = false;
        this.inRole = false;
    }

    /** 账号信息（本地持久化，首次随机生成，保证同一设备复用同一角色） */
    public account(): { username: string; password: string } {
        try {
            const raw = sys.localStorage.getItem(ACCOUNT_KEY);
            if (raw) {
                const a = JSON.parse(raw);
                if (a && a.username && a.password) return a;
            }
        } catch (e) { /* ignore */ }
        const rnd = Math.floor(Math.random() * 1e8).toString(36);
        const acc = { username: 'rok_' + rnd, password: 'sgz_' + rnd };
        try { sys.localStorage.setItem(ACCOUNT_KEY, JSON.stringify(acc)); } catch (e) { /* ignore */ }
        return acc;
    }

    /** 引导入口：幂等；成功返回 true，失败返回 false（不抛异常） */
    public bootstrap(): Promise<boolean> {
        if (this.inRole) return Promise.resolve(true);
        if (this.pending) return this.pending;
        this.pending = this.doBootstrap()
            .catch((e) => {
                this.lastError = String(e && e.message ? e.message : e);
                return false;
            })
            .then((ok) => { this.pending = null; return ok; });
        return this.pending;
    }

    private async doBootstrap(): Promise<boolean> {
        if (!GameConfig.autoConnect) return false;
        if (!this.serverUrl) return false;

        // 1) 建立连接并等待握手
        const okConn = await this.ensureConnected();
        if (!okConn) return this.fail('connect', -1, '连接服务器失败');

        // 2) 登录（不存在则自动注册）
        const okLogin = await this.ensureLogin();
        if (!okLogin) return false;

        // 3) 进入服务器（无角色则创建）
        const okEnter = await this.ensureEnterServer();
        if (!okEnter) return false;

        // 4) 主城 + 资源
        await this.refreshCity();
        await this.refreshRoleRes();

        // 5) 扩展模块全量同步（服务端会推送各子模块事件）
        await this.syncExt();

        this.inRole = true;
        EventMgr.emit('server.session.ready', this.snapshot());
        return true;
    }

    private fail(stage: string, code: number, message: string): boolean {
        this.lastError = message;
        console.warn('[ServerSession] ' + stage + ' fail', code, message);
        EventMgr.emit('server.session.failed', { stage, code, message });
        return false;
    }

    private ensureConnected(): Promise<boolean> {
        if (this.connected) return Promise.resolve(true);
        return new Promise<boolean>((resolve) => {
            let done = false;
            const finish = (ok: boolean) => {
                if (done) return;
                done = true;
                this.handshakeWaiter = null;
                resolve(ok);
            };
            this.handshakeWaiter = finish;
            try {
                NetManager.getInstance().connect({ url: this.serverUrl, autoReconnect: -1 });
            } catch (e) {
                finish(false);
                return;
            }
            // 超时保护：5 秒未握手视为失败，退回离线演示
            setTimeout(() => finish(false), 5000);
        });
    }

    /** 统一请求封装：返回 { code, msg }；未连接/超时返回负值 code */
    public send(name: string, msg: any = {}, timeoutMs = 6000): Promise<{ code: number; msg: any }> {
        if (!this.connected) return Promise.resolve({ code: -996, msg: null });
        return new Promise((resolve) => {
            let done = false;
            const timer = setTimeout(() => {
                if (done) return;
                done = true;
                resolve({ code: -999, msg: null });
            }, timeoutMs);
            try {
                NetManager.getInstance().send({ name, msg }).then((packet: any) => {
                    if (done) return;
                    done = true;
                    clearTimeout(timer);
                    const rsp = packet && packet.rsp ? packet.rsp : {};
                    const code = rsp.code !== undefined ? Number(rsp.code) : 0;
                    resolve({ code, msg: rsp.msg !== undefined ? rsp.msg : null });
                }).catch(() => {
                    if (done) return;
                    done = true;
                    clearTimeout(timer);
                    resolve({ code: -998, msg: null });
                });
            } catch (e) {
                if (done) return;
                done = true;
                clearTimeout(timer);
                resolve({ code: -997, msg: null });
            }
        });
    }

    private async ensureLogin(): Promise<boolean> {
        const acc = this.account();
        const hardware = this.hardware();
        let r = await this.send('account.login', {
            username: acc.username, password: acc.password, ip: '', hardware,
        });
        // 5 = UserNotExist：自动注册后重试
        if (r.code === 5) {
            await this.send('account.register', {
                username: acc.username, password: acc.password, hardware,
            });
            r = await this.send('account.login', {
                username: acc.username, password: acc.password, ip: '', hardware,
            });
        }
        if (r.code !== 0 || !r.msg) {
            return this.fail('login', r.code, '登录失败（错误码 ' + r.code + '）');
        }
        this.session = String(r.msg.session || '');
        this.loggedIn = !!this.session;
        if (!this.loggedIn) return this.fail('login', r.code, '登录返回缺少 session');
        try { sys.localStorage.setItem(SESSION_KEY, this.session); } catch (e) { /* ignore */ }
        return true;
    }

    private async ensureEnterServer(): Promise<boolean> {
        let r = await this.send('role.enterServer', { session: this.session });
        // 9 = RoleNotExist：创建角色后重试
        if (r.code === 9) {
            const nick = '主公' + Math.floor(1000 + Math.random() * 9000);
            await this.send('role.create', { nickName: nick, sex: 1, headId: 1 });
            r = await this.send('role.enterServer', { session: this.session });
        }
        if (r.code !== 0 || !r.msg) {
            return this.fail('enterServer', r.code, '进入服务器失败（错误码 ' + r.code + '）');
        }
        this.role = r.msg.role || null;
        if (r.msg.role_res) this.applyRoleRes(r.msg.role_res);
        return !!this.role;
    }

    private applyRoleRes(res: any): void {
        if (!res) return;
        this.roleRes = {
            wood: Number(res.wood || 0), iron: Number(res.iron || 0),
            stone: Number(res.stone || 0), grain: Number(res.grain || 0),
            gold: Number(res.gold || 0), decree: Number(res.decree || 0),
        };
        EventMgr.emit('ext.gold.sync', this.roleRes.gold);
    }

    public async refreshCity(): Promise<void> {
        const r = await this.send('role.myCity', {});
        if (r.code !== 0 || !r.msg) return;
        const list: ServerCity[] = Array.isArray(r.msg.citys) ? r.msg.citys : [];
        this.cities = list;
        this.city = list.find(c => c.is_main) || list[0] || null;
        if (this.city && this.city.union_id) this.unionId = Number(this.city.union_id || 0);
        EventMgr.emit('server.city.updated', this.city);
    }

    public async refreshRoleRes(): Promise<void> {
        const r = await this.send('role.myRoleRes', {});
        if (r.code !== 0 || !r.msg) return;
        this.applyRoleRes(r.msg.role_res);
    }

    /** 扩展模块全量同步：服务端回包 + 推送各子模块事件 */
    public async syncExt(): Promise<void> {
        const r = await this.send('ext.sync', {});
        if (r.code !== 0 || !r.msg) return;
        if (r.msg.unionId !== undefined) this.unionId = Number(r.msg.unionId || 0);
        if (r.msg.gold !== undefined) {
            if (this.roleRes) this.roleRes.gold = Number(r.msg.gold || 0);
            EventMgr.emit('ext.gold.sync', Number(r.msg.gold || 0));
        }
    }

    public snapshot(): any {
        return {
            connected: this.connected, loggedIn: this.loggedIn, inRole: this.inRole,
            rid: this.rid, nickName: this.role ? this.role.nickName : '',
            gold: this.gold, city: this.city, unionId: this.unionId,
        };
    }

    private hardware(): string {
        try {
            const h = sys.localStorage.getItem('sanguozhi_hardware_v1');
            if (h) return h;
            const n = 'dev_' + Math.floor(Math.random() * 1e10).toString(36);
            sys.localStorage.setItem('sanguozhi_hardware_v1', n);
            return n;
        } catch (e) { return 'dev_unknown'; }
    }
}

export const ServerSession = new ServerSessionImpl();
export default ServerSession;
