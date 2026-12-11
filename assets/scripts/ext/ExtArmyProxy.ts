/**
 * ExtArmyProxy —— 出征/攻城的服务端权威适配层。
 * RokMain 只通过本类发起军队命令和读取战报，避免本地表现层重复扣除资源或结算战斗。
 */
import { NetManager } from '../network/socket/NetManager';

export const ArmyCommand = {
    idle: 0,
    attack: 1,
    defend: 2,
    reclamation: 3,
    back: 4,
    conscript: 5,
    transfer: 6,
} as const;

export interface ServerArmy {
    id: number;
    cityId: number;
    order: number;
    generals: number[];
    soldiers: number[];
    cmd: number;
    state: number;
    from_x: number;
    from_y: number;
    to_x: number;
    to_y: number;
    start: number;
    end: number;
}

export interface ArmyResponse<T> {
    code: number;
    msg: T | null;
}

/** 服务端错误码在不同原版配置中数值可能不同，原始 code 仍保留给调用方。 */
export function armyErrorMessage(code: number): string {
    const messages: Record<number, string> = {
        0: '操作成功',
        1001: '队伍不存在',
        1002: '这不是你的队伍',
        1003: '队伍正在执行其他命令',
        1004: '目标不可达',
        1005: '体力不足',
        1006: '目标处于免战状态',
        1007: '当前无法攻击该目标',
        1008: '当前无法驻守该目标',
    };
    return messages[code] || `服务器拒绝了操作（错误码 ${code}）`;
}

export class ExtArmyProxy {
    private static _instance: ExtArmyProxy = null;
    public static getInstance(): ExtArmyProxy {
        if (!this._instance) this._instance = new ExtArmyProxy();
        return this._instance;
    }

    private request<T>(name: string, msg: any): Promise<ArmyResponse<T>> {
        return NetManager.getInstance().send({ name, msg }).then((packet: any) => {
            // NetNode 返回原始协议包：不同网关版本可能把业务体放在 rsp.msg 或 rsp.body.msg。
            const raw = packet && packet.rsp ? packet.rsp : {};
            const body = raw.body || raw.msg || {};
            const code = body.code !== undefined ? body.code : (raw.code !== undefined ? raw.code : 0);
            const msg = body.msg !== undefined ? body.msg : (raw.msg && raw.msg.code === undefined ? raw.msg : null);
            return { code: Number(code || 0), msg: (msg || null) as T };
        });
    }

    public list(cityId: number): Promise<ArmyResponse<{ cityId: number; armys: ServerArmy[] }>> {
        return this.request('army.myList', { cityId });
    }

    public one(cityId: number, order: number): Promise<ArmyResponse<{ army: ServerArmy }>> {
        return this.request('army.myOne', { cityId, order });
    }

    public assign(armyId: number, cmd: number, x: number, y: number): Promise<ArmyResponse<{ army: ServerArmy }>> {
        return this.request('army.assign', { armyId, cmd, x, y });
    }

    public back(armyId: number, fromX = 0, fromY = 0): Promise<ArmyResponse<{ army: ServerArmy }>> {
        return this.assign(armyId, ArmyCommand.back, fromX, fromY);
    }

    public reports(): Promise<ArmyResponse<{ list: any[] }>> {
        return this.request('war.report', {});
    }

    public markReportRead(id = 0): Promise<ArmyResponse<{ id: number }>> {
        return this.request('war.read', { id });
    }
}
