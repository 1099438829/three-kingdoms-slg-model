/**
 * CivSelect.ts —— 选阵营组件（Cocos 版，对齐 sanguozhi runTutorial → openCivSelect）
 *
 * 职责：
 *  1. 开场短剧结束后弹出，选魏/蜀/吴阵营（数据来自 drama_client_config.json 的 factions）。
 *  2. 选完写入 localStorage（sg_civ_chosen），回调 onDone；已选过则静默跳过。
 *  3. 全屏遮罩 + 三张阵营卡片（色块旗 + 势力名 + 君主 + 加成说明）。
 *
 * 挂载：无需改场景，DramaPlayer.showGuide() 在开场短剧结束后调用 CivSelect.show()。
 */
import {
    _decorator, Component, Node, Label, UITransform, Size, Vec3, v3,
    Color, Graphics, UIOpacity, Button, director, view, tween,
} from 'cc';

const { ccclass } = _decorator;
const L = 33554432; // UI_2D

export interface FactionCfg {
    id: string; name: string; full: string; color: string;
    leader: string; desc: string; bonusText: string; troop: string;
}

const STORAGE_KEY = 'sg_civ_chosen';

@ccclass('CivSelect')
export default class CivSelect extends Component {
    private static _inst: CivSelect = null;

    private factions: FactionCfg[] = [];
    private root: Node = null;
    private onDone: (civId: string) => void = null;

    /**
     * 弹出选阵营。已选过则不显示，直接回调已有值。
     * @param factions 阵营配置
     * @param onDone   选定回调（返回阵营 id）
     */
    static show(factions: FactionCfg[], onDone?: (civId: string) => void): void {
        const chosen = CivSelect.chosen();
        if (chosen) { onDone && onDone(chosen); return; }
        if (CivSelect._inst) { onDone && onDone(''); return; }

        const scene = director.getScene();
        const canvas = scene?.getChildByName('Canvas') || scene;
        if (!canvas) { onDone && onDone(''); return; }

        const n = new Node('CivSelect'); n.layer = L; n.parent = canvas;
        const p = n.addComponent(CivSelect);
        CivSelect._inst = p;
        p.factions = factions || [];
        p.onDone = onDone;
        p.build();
    }

    /** 当前已选阵营 id（空串表示未选） */
    static chosen(): string {
        try { return (typeof localStorage !== 'undefined' && localStorage.getItem(STORAGE_KEY)) || ''; }
        catch (e) { return ''; }
    }
    static reset(): void {
        try { if (typeof localStorage !== 'undefined') localStorage.removeItem(STORAGE_KEY); } catch (e) {}
    }

    private build(): void {
        this.root = this.mk('Root', this.node, 0, 0, 720, 1280);
        // 遮罩
        const mask = this.mk('Mask', this.root, 0, 0, 720, 1280);
        this.rect(mask, '#05080F', 244);

        // 标题
        this.lab(this.mk('Title', this.root, 0, 430, 640, 52), '选择你要效忠的阵营', 34, '#F5C542');
        this.lab(this.mk('Sub', this.root, 0, 372, 640, 72),
            '天下大乱，群雄并起。\n你的选择将决定初始主城与武将。', 18, '#9FC3D6');

        // 三张阵营卡片
        const defs = this.factions.length ? this.factions : CivSelect.defaultFactions();
        const cardH = 132, gap = 20, total = defs.length * cardH + (defs.length - 1) * gap;
        defs.forEach((f, i) => {
            const y = 180 - i * (cardH + gap) - total / 2 + cardH / 2 + 60;
            const card = this.mk('Civ' + i, this.root, 0, y, 620, cardH);
            this.rect(card, '#14243A', 248, 18);
            // 色块旗
            const flag = this.mk('Flag', card, -240, 0, 92, 92);
            this.rect(flag, f.color || '#2E6FD8', 255, 14);
            this.lab(flag, f.name || '?', 40, '#FFFFFF');
            // 势力名 + 君主
            const line = `${f.full || f.name} · ${f.leader || ''}`;
            this.lab(this.mk('Name', card, -20, 30, 460, 40), line, 24, '#FFFFFF', Label.HorizontalAlign.LEFT);
            // 描述
            this.lab(this.mk('Desc', card, -20, -6, 460, 30), f.desc || '', 15, '#9FC3D6', Label.HorizontalAlign.LEFT);
            // 加成
            this.lab(this.mk('Bonus', card, -20, -40, 460, 30), f.bonusText || '', 16, '#7FDBFF', Label.HorizontalAlign.LEFT);
            // 点击
            card.addComponent(Button).transition = Button.Transition.SCALE;
            card.on(Button.EventType.CLICK, () => this.choose(f.id), this);
        });

        tween(this.root).stop(); this.root.setScale(0.96, 0.96, 1);
        tween(this.root).to(0.18, { scale: v3(1, 1, 1) }, { easing: 'backOut' }).start();
    }

    private choose(civId: string): void {
        try { if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, civId); } catch (e) {}
        const cb = this.onDone; this.onDone = null;
        if (this.root && this.root.isValid) this.root.destroy();
        this.root = null;
        if (CivSelect._inst === this) CivSelect._inst = null;
        this.node.destroy();
        cb && cb(civId);
    }

    /** 兜底阵营（配置缺失时，与 sanguozhi content.js 一致） */
    private static defaultFactions(): FactionCfg[] {
        return [
            { id: 'wei', name: '魏', full: '大魏', color: '#4A90D9', leader: '曹操',
              desc: '挟天子以令诸侯，兵力强盛，攻城略地无双。', bonusText: '攻击 +10% · 攻城 +15%', troop: '步兵' },
            { id: 'shu', name: '蜀', full: '蜀汉', color: '#5CD97A', leader: '刘备',
              desc: '仁德之师，名将云集，单兵战力冠绝天下。', bonusText: '防御 +12% · 生命 +8%', troop: '骑兵' },
            { id: 'wu', name: '吴', full: '东吴', color: '#F5A542', leader: '孙权',
              desc: '据江东天险，水战无敌，弓弩与火攻独步。', bonusText: '弓兵 +15% · 采集 +12%', troop: '弓兵' },
        ];
    }

    onDestroy(): void {
        if (CivSelect._inst === this) CivSelect._inst = null;
    }

    // ---------- 绘制助手（与 GuideFlow 同风格） ----------
    private mk(name: string, parent: Node, x: number, y: number, w: number, h: number): Node {
        const n = new Node(name); n.layer = L; n.parent = parent;
        n.setPosition(v3(x, y, 0));
        n.addComponent(UITransform).setContentSize(new Size(w, h));
        return n;
    }
    private rect(n: Node, hex: string, alpha = 255, radius = 0): Graphics {
        const g = n.getComponent(Graphics) || n.addComponent(Graphics);
        g.clear();
        const ut = n.getComponent(UITransform), w = ut.width, h = ut.height;
        g.fillColor = new Color().fromHEX(hex); g.fillColor.a = alpha;
        if (radius > 0) g.roundRect(-w / 2, -h / 2, w, h, radius); else g.rect(-w / 2, -h / 2, w, h);
        g.fill(); return g;
    }
    private lab(n: Node, text: string, fs: number, color = '#EAF6F6', align: Label.HorizontalAlign = Label.HorizontalAlign.CENTER): Label {
        const l = n.addComponent(Label); l.string = text; l.fontSize = fs; l.lineHeight = fs + 6;
        l.color = new Color().fromHEX(color); l.isBold = true;
        l.horizontalAlign = align; l.verticalAlign = Label.VerticalAlign.CENTER;
        return l;
    }
}
