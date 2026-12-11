/**
 * VerifyMain.ts —— 验证工程主控（仅存在于 cocos_verify 独立工程）
 * 职责：离线模拟服务端回包 → 驱动全部扩展模块 → 屏幕按钮触发各面板 → 自动化断言输出
 * 不联网：NetManager.send 被 MockNet 拦截（见下），ext.* 协议本地应答
 */
import { _decorator, Component, Node, Label, Button, UITransform, Size, Vec3, Prefab, resources, instantiate, director, profiler } from 'cc';
import { EventMgr } from '../utils/EventMgr';
import { ExtConfig } from './ExtConfig';
import ExtModule from './ExtModule';
import ExtItemCommand from './ExtItemCommand';
import ExtUnionCommand from './ExtUnionCommand';
import ExtMapCommand from './ExtMapCommand';
import ExtUIRouter from './ExtUIRouter';
import { ExtClickInfo, EquipBonusTag, ExtUnionTab, ExtEquipTab } from './ExtHooks';
import { NetManager } from '../network/socket/NetManager';
const { ccclass, property } = _decorator;

/** 离线Mock：拦截 NetManager.send，按协议名本地应答（模拟服务端权威回包） */
class MockNet {
    static bag: Record<string, number> = {
        item_speedup_general: 5, item_shield: 2, item_teleport_territory: 1,
        mat_iron: 100, mat_leather: 60, mat_crystal: 20, mat_oak: 40,
        mat_blueprint_weapon: 1,
        equip_helmet_iron: 1, equip_chest_iron: 1, equip_gloves_iron: 1, equip_boots_iron: 1,
    };
    static gold = 100000;
    static honor = 10000;
    static flags: any[] = [];
    static techs: Record<string, number> = {};
    static equipped: Record<number, Record<string, string>> = {};

    static install() {
        // 猴补丁 NetManager.send（验证工程专用；生产不改动）
        const orig = NetManager.getInstance().send.bind(NetManager.getInstance());
        NetManager.getInstance().send = (data: any, ...rest: any[]) => {
            const name = data?.name || '';
            if (name.startsWith('ext.')) { MockNet.handle(name, data.msg || {}); return Promise.resolve({ req: data, rsp: { code: 0 } }); }
            return orig(data, ...rest);
        };
    }

    static handle(name: string, msg: any) {
        switch (name) {
            case 'ext.item.use': {
                const id = msg.itemId;
                if ((MockNet.bag[id] || 0) > 0) {
                    MockNet.bag[id]--;
                    EventMgr.emit('ext.item.update', { bag: { ...MockNet.bag }, used: { itemId: id, effect: msg.effect } });
                }
                break;
            }
            case 'ext.forge.produce': {
                if (MockNet.gold >= msg.costGold) {
                    MockNet.gold -= msg.costGold;
                    MockNet.bag[msg.matId] = (MockNet.bag[msg.matId] || 0) + 1;
                    EventMgr.emit('ext.gold.sync', MockNet.gold);
                    EventMgr.emit('ext.item.update', { bag: { ...MockNet.bag } });
                }
                break;
            }
            case 'ext.forge.craft': {
                const cost = msg.cost || {};
                let ok = true;
                for (const k in cost) {
                    if (k === 'gold') { if (MockNet.gold < cost[k]) ok = false; }
                    else if ((MockNet.bag[k] || 0) < cost[k]) ok = false;
                }
                if (ok) {
                    for (const k in cost) { if (k === 'gold') MockNet.gold -= cost[k]; else MockNet.bag[k] -= cost[k]; }
                    MockNet.bag[msg.equipId] = (MockNet.bag[msg.equipId] || 0) + 1;
                    EventMgr.emit('ext.gold.sync', MockNet.gold);
                    EventMgr.emit('ext.item.update', { bag: { ...MockNet.bag } });
                }
                break;
            }
            case 'ext.equip.wear': {
                const g = msg.generalId;
                MockNet.equipped[g] = MockNet.equipped[g] || {};
                MockNet.equipped[g][msg.slot] = msg.equipId;
                EventMgr.emit('ext.equip.update', { generalId: g, slots: { ...MockNet.equipped[g] } });
                break;
            }
            case 'ext.equip.takeOff': {
                const g = msg.generalId;
                if (MockNet.equipped[g]) delete MockNet.equipped[g][msg.slot];
                EventMgr.emit('ext.equip.update', { generalId: g, slots: { ...(MockNet.equipped[g] || {}) } });
                break;
            }
            case 'ext.union.territory': {
                EventMgr.emit('ext.union.territory', {
                    flags: MockNet.flags, fortresses: [], fields: [{ id: 'field1', type: 'food', x: 11, y: 10, active: false }],
                    techs: MockNet.techs, honor: MockNet.honor, gold: MockNet.gold, myRole: 'R4',
                });
                break;
            }
            case 'ext.union.buildFlag': {
                const cost = msg.cost;
                if (MockNet.gold >= cost.gold && MockNet.honor >= cost.honor) {
                    MockNet.gold -= cost.gold; MockNet.honor -= cost.honor;
                    const f = { id: 'flag_' + (MockNet.flags.length + 1), x: msg.x, y: msg.y, durability: 10000, buildEndAt: Date.now() + 300000 };
                    MockNet.flags.push(f);
                    EventMgr.emit('ext.gold.sync', MockNet.gold);
                    EventMgr.emit('ext.union.flagBuilt', f);
                }
                break;
            }
            case 'ext.union.techUp': {
                if (MockNet.honor >= msg.costHonor) {
                    MockNet.honor -= msg.costHonor;
                    MockNet.techs[msg.techId] = (MockNet.techs[msg.techId] || 0) + 1;
                    EventMgr.emit('ext.union.techUp', { techId: msg.techId, level: MockNet.techs[msg.techId], honor: MockNet.honor });
                }
                break;
            }
            case 'ext.map.state': {
                EventMgr.emit('ext.map.state', { owners: [], cleared: ['R01'] });
                break;
            }
        }
    }
}

@ccclass('VerifyMain')
export default class VerifyMain extends Component {
    private logLines: string[] = [];
    private logLabel: Label = null;

    onLoad() {
        try { if (profiler && typeof (profiler as any).hideStats === 'function') (profiler as any).hideStats(); else if (profiler && typeof (profiler as any).hide === 'function') (profiler as any).hide(); } catch (e) { /* 统计面板隐藏失败不影响验证 */ }
        MockNet.install();
        this.buildUI();
        ExtModule.init();
        EventMgr.on('ext.ready', this.onReady, this);
    }

    private buildUI() {
        const root = this.node;
        // 标题
        const title = this.mkNode('Title', root, new Vec3(0, 500, 0), new Size(680, 56));
        const tl = title.addComponent(Label); tl.string = '维度觉醒 · 扩展模块验证工程'; tl.fontSize = 26;
        // 按钮列
        const btns: [string, Function][] = [
            ['背包', () => ExtUIRouter.open({ name: 'ItemBag' })],
            ['铁匠铺', () => ExtUIRouter.open({ name: 'Forge' })],
            ['联盟领土', () => { ExtUnionCommand.getInstance().proxy.requestTerritory(); ExtUIRouter.open({ name: 'UnionTerritory' }); }],
            ['统帅装备', () => ExtUIRouter.open({ name: 'GeneralEquip', generalId: 1001 })],
            ['建旗(10,11)连通', () => this.testFlag(10, 11)],
            ['建旗(18,18)不连通', () => this.testFlag(18, 18)],
            ['跑自动断言', () => this.runAsserts()],
        ];
        btns.forEach(([name, fn], i) => {
            const n = this.mkNode('Btn' + i, root, new Vec3(-240, 400 - i * 88, 0), new Size(220, 64));
            const lab = this.mkNode('L', n, new Vec3(0, 0, 0), new Size(200, 40));
            const l = lab.addComponent(Label); l.string = name; l.fontSize = 22;
            const b = n.addComponent(Button);
            n.on(Button.EventType.CLICK, fn, this);
        });
        // 日志区
        const logN = this.mkNode('Log', root, new Vec3(120, -40, 0), new Size(440, 900));
        this.logLabel = logN.addComponent(Label);
        this.logLabel.fontSize = 18; this.logLabel.lineHeight = 24;
        this.logLabel.overflow = Label.Overflow.SHRINK;
        this.logLabel.string = '等待 ext.ready...';
    }

    private mkNode(name: string, parent: Node, pos: Vec3, size: Size): Node {
        const n = new Node(name);
        n.layer = 33554432;   // UI_2D layer（相机 visibility 包含）
        n.parent = parent;
        n.setPosition(pos);
        const ut = n.addComponent(UITransform);
        ut.setContentSize(size);
        return n;
    }

    private log(s: string) {
        this.logLines.push(s);
        if (this.logLines.length > 30) this.logLines.shift();
        if (this.logLabel) this.logLabel.string = this.logLines.join('\n');
        console.log('[VERIFY]', s);
    }

    private onReady() {
        this.log('ext.ready: 三配置加载完成');
        this.log('item消耗品数=' + ExtConfig.item.items.filter((i: any) => i.type === 'consumable').length);
        this.log('map区域数=' + ExtConfig.map.regions.length);
        this.log('union建旗消耗=' + ExtConfig.union.flag.cost_gold);
        // 初始数据同步
        EventMgr.emit('ext.gold.sync', MockNet.gold);
        EventMgr.emit('ext.item.update', { bag: { ...MockNet.bag } });
        ExtMapCommand.getInstance().proxy.requestMapExt();
        this.log('初始背包/金币/地图状态已同步');
        // 供浏览器自动化读取
        (window as any).__VERIFY__ = {
            ready: true,
            state: () => ({
                bag: MockNet.bag, gold: MockNet.gold, honor: MockNet.honor,
                flags: MockNet.flags, techs: MockNet.techs, equipped: MockNet.equipped,
                logs: this.logLines,
            }),
            open: (n: string, gid?: number) => ExtUIRouter.open({ name: n, generalId: gid }),
            useItem: (id: string) => ExtItemCommand.getInstance().proxy.requestUse(id, ExtConfig.itemDef(id)?.effect),
            craft: (id: string) => { const d = ExtConfig.equipDef(id); if (d) ExtItemCommand.getInstance().proxy.requestCraft(id, d.craft_cost, d.craft_time_sec); },
            wear: (gid: number, eid: string, slot: string) => ExtItemCommand.getInstance().proxy.requestEquip(gid, eid, slot),
            buildFlag: (x: number, y: number) => ExtUnionCommand.getInstance().proxy.requestBuildFlag(x, y, ExtUnionCommand.getInstance().proxy.flagCost()),
            techUp: (id: string) => { const def = ExtConfig.union.tech.find((t: any) => t.id === id); const lv = MockNet.techs[id] || 0; if (def) ExtUnionCommand.getInstance().proxy.requestTechUpgrade(id, def.cost_union_honor_per_level[lv]); },
            setRole: (r: string) => { EventMgr.emit('ext.union.territory', { flags: MockNet.flags, fortresses: [], fields: [], techs: MockNet.techs, honor: MockNet.honor, gold: MockNet.gold, myRole: r }); },
            runAsserts: () => this.runAsserts(),
        };
        this.log('__VERIFY__ 自动化接口就绪');
    }

    private testFlag(x: number, y: number) {
        const proxy = ExtUnionCommand.getInstance().proxy;
        // 客户端四重校验演示（与服务端双重）：连通性
        const near = (p: { x: number, y: number }) => Math.max(Math.abs(p.x - x), Math.abs(p.y - y)) <= 2;
        const connected = MockNet.flags.length === 0 ? near(proxy.ownCityPos) : MockNet.flags.some(near);
        if (!connected) { this.log(`建旗(${x},${y}) 拒绝：不连通`); EventMgr.emit('show_toast', '必须与现有领土连片连接'); return; }
        this.log(`建旗(${x},${y}) 提交`);
        proxy.requestBuildFlag(x, y, proxy.flagCost());
    }

    /** 自动断言（验收清单核心项） */
    public runAsserts(): string[] {
        const results: string[] = [];
        const A = (name: string, cond: boolean) => { results.push(`${cond ? 'PASS' : 'FAIL'} ${name}`); this.log(`${cond ? '✓' : '✗'} ${name}`); };
        const bag0 = { ...MockNet.bag };
        // 1 消耗品使用
        const n0 = MockNet.bag['item_speedup_general'] || 0;
        ExtItemCommand.getInstance().proxy.requestUse('item_speedup_general', { type: 'speedup', scope: 'all', seconds: 300 });
        A('使用通用加速数量-1', (MockNet.bag['item_speedup_general'] || 0) === n0 - 1);
        // 2 锻造扣材料
        const iron0 = MockNet.bag['mat_iron']; const gold0 = MockNet.gold;
        const helmet = ExtConfig.equipDef('equip_helmet_iron');
        ExtItemCommand.getInstance().proxy.requestCraft('equip_helmet_iron', helmet.craft_cost, helmet.craft_time_sec);
        A('锻造扣mat_iron×10', MockNet.bag['mat_iron'] === iron0 - 10);
        A('锻造扣金5000', MockNet.gold === gold0 - 5000);
        A('锻造成品入包', (MockNet.bag['equip_helmet_iron'] || 0) >= 1);
        // 3 套装激活（4件铁卫）
        ['helmet', 'chest', 'gloves', 'boots'].forEach(slot => {
            const eid = { helmet: 'equip_helmet_iron', chest: 'equip_chest_iron', gloves: 'equip_gloves_iron', boots: 'equip_boots_iron' }[slot];
            ExtItemCommand.getInstance().proxy.requestEquip(2001, eid, slot);
        });
        const bonus = ExtItemCommand.getInstance().proxy.activeSetBonus(2001);
        A('铁卫4件套装defense_percent=5', bonus['defense_percent'] === 5);
        // 4 战报标注
        const fakeLab: any = { string: '战斗文本' };
        const fakeReport = { beg_attack_general: [[2001, 100001]] };
        EquipBonusTag.append(fakeLab, fakeReport);
        A('战报尾部装备加成标注', fakeLab.string.includes('装备加成'));
        // 5 旗帜连通拒绝（直接调校验逻辑）——先注资保证可负担（断言隔离）
        MockNet.gold = Math.max(MockNet.gold, 100000);
        MockNet.honor = Math.max(MockNet.honor, 10000);
        EventMgr.emit('ext.gold.sync', MockNet.gold);
        const proxy = ExtUnionCommand.getInstance().proxy;
        const flagsBefore = MockNet.flags.length;
        // 不连通坐标（远离主城与现有旗）
        this.testFlag(19, 19);
        A('不连通建旗被拒绝', MockNet.flags.length === flagsBefore);
        // 6 连通建旗成功
        this.testFlag(10, 11);
        A('连通建旗成功+1', MockNet.flags.length === flagsBefore + 1);
        // 7 科技：建筑学升1级→消耗按公式 (1-0.1×lv)
        const lvA0 = MockNet.techs['tech_architecture'] || 0;
        ExtUnionCommand.getInstance().proxy.requestTechUpgrade('tech_architecture', 1000);
        const lvA1 = MockNet.techs['tech_architecture'] || 0;
        const expectGold = Math.floor(20000 * (1 - 0.1 * lvA1));
        A('建筑学升级消耗公式', lvA1 === lvA0 + 1 && proxy.flagCost().gold === expectGold);
        // 8 旗帜数量科技+1
        const cap0 = proxy.flagCapacity();
        ExtUnionCommand.getInstance().proxy.requestTechUpgrade('tech_flag_capacity', 3000);
        A('旗帜数量科技上限+1', ExtUnionCommand.getInstance().proxy.flagCapacity() === cap0 + 1);
        // 9 权限：R1建旗被拒（客户端校验在Placer，此处验证面板按钮态）
        // 10 配置数量
        A('消耗品≥8', ExtConfig.item.items.filter((i: any) => i.type === 'consumable').length >= 8);
        A('装备≥4', ExtConfig.item.equipments.length >= 4);
        A('区域≥3/关卡2/圣地2/资源点6', ExtConfig.map.regions.length >= 3 && ExtConfig.map.passes.length === 2 && ExtConfig.map.sanctuaries.length === 2 && ExtConfig.map.resource_nodes.length === 6);
        const pass = results.filter(r => r.startsWith('PASS')).length;
        this.log(`断言汇总: ${pass}/${results.length} PASS`);
        (window as any).__ASSERTS__ = results;
        return results;
    }
}
