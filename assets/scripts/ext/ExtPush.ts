/**
 * ExtPush.ts —— 推送包解包工具
 *
 * 服务端推送统一为 RspBody：{ seq: 0, name: 'ext.xxx', code: 0, msg: <payload> }
 * 客户端 NetNode.onMessage 对 seq==0 的包直接 EventMgr.emit(msg.name, msg)，
 * 因此监听方拿到的是 RspBody 外壳，需要取出 msg 字段才是业务负载。
 */
export function extPayload(packet: any): any {
    if (packet && typeof packet === 'object' && packet.name !== undefined && 'msg' in packet) {
        return packet.msg;
    }
    return packet;
}
