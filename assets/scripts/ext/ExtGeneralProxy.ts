import { NetManager } from '../network/socket/NetManager';

export interface HeroRankEntry {
    rank: number; playerName: string; cfgId: number; name?: string;
    level: number; star: number; starLv?: number; power: number;
}
export interface HeroRankResponse { code: number; msg: { list: HeroRankEntry[] } | null; }

export function generalRankErrorMessage(code: number): string {
    return code === 0 ? '操作成功' : `英雄榜暂不可用（错误码 ${code}）`;
}

export class ExtGeneralProxy {
    private static instance: ExtGeneralProxy = null;
    static getInstance(): ExtGeneralProxy {
        if (!this.instance) this.instance = new ExtGeneralProxy();
        return this.instance;
    }
    request(limit = 20): Promise<HeroRankResponse> {
        try {
            return NetManager.getInstance().send({ name: 'general.rank', msg: { limit } }).then((packet: any) => {
                const raw = packet && packet.rsp ? packet.rsp : {};
                const body = raw.body || raw.msg || {};
                const value = body.msg !== undefined ? body.msg : (raw.msg && raw.msg.code === undefined ? raw.msg : null);
                return { code: Number(body.code !== undefined ? body.code : (raw.code || 0)), msg: value || null } as HeroRankResponse;
            });
        } catch (e) {
            return Promise.reject(e);
        }
    }

    /** 我的武将列表（服务端 general.myGenerals），供装备面板取 generalId */
    myGenerals(): Promise<{ code: number; msg: { generals: any[] } | null }> {
        try {
            return NetManager.getInstance().send({ name: 'general.myGenerals', msg: {} }).then((packet: any) => {
                const raw = packet && packet.rsp ? packet.rsp : {};
                const code = raw.code !== undefined ? Number(raw.code) : 0;
                const value = raw.msg && raw.msg.generals ? raw.msg : null;
                return { code, msg: value };
            });
        } catch (e) {
            return Promise.reject(e);
        }
    }
}
export default ExtGeneralProxy;
