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
import { UiKit, UITheme, viewSize } from './UiKit';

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
        const vs = viewSize();
        const w = vs.width, h = vs.height;
        this.root = this.mk('Root', this.node, 0, 0, w, h);
        // 遮罩（自适应全屏，不透明盖住底下的游戏层）
        const mask = this.mk('Mask', this.root, 0, 0, w, h);
        this.rect(mask, UITheme.color.mask, 255);

        // 标题（顶部安全区内）
        const titleY = UiKit.top(Math.max(90, h * 0.12));
        this.lab(this.mk('Title', this.root, 0, titleY, w - 80, 52), '选择你要效忠的阵营', 34, UITheme.color.gold);
        this.lab(this.mk('Sub', this.root, 0, titleY - 58, w - 80, 72),
            '天下大乱，群雄并起。\n你的选择将决定初始主城与武将。', 18, UITheme.color.sub);

        // 三张阵营卡片（垂直居中于标题下方，宽度自适应）
        const defs = this.factions.length ? this.factions : CivSelect.defaultFactions();
        const cardW = Math.min(620, w - 48);
        const cardH = 132, gap = 20, total = defs.length * cardH + (defs.length - 1) * gap;
        const centerY = titleY - 160 - total / 2 + cardH / 2;
        defs.forEach((f, i) => {
            const y = centerY - i * (cardH + gap);
            const card = this.mk('Civ' + i, this.root, 0, y, cardW, cardH);
            this.rect(card, '#14243A', 248, 18);
            // 色块旗
            const flagX = -cardW / 2 + 70;
            const flag = this.mk('Flag', card, flagX, 0, 92, 92);
            this.rect(flag, f.color || UITheme.color.slotActive, 255, 14);
            this.lab(flag, f.name || '?', 40, '#FFFFFF');
            // 势力名 + 君主 / 描述 / 加成
            // 注意：Label 水平 LEFT 对齐时，文字从"节点左边缘"起排；节点锚点在中心，
            // 因此要把节点 x 放到文本区中心(=左边缘 + textW/2)，文字才会真正落在 textX。
            const textX = -cardW / 2 + 140;   // 文本区左边缘
            const textW = cardW - 170;
            const textCenterX = textX + textW / 2;
            const line = `${f.full || f.name} · ${f.leader || ''}`;
            this.lab(this.mk('Name', card, textCenterX, 30, textW, 40), line, 24, '#FFFFFF', Label.HorizontalAlign.LEFT);
            this.lab(this.mk('Desc', card, textCenterX, -6, textW, 30), f.desc || '', 15, UITheme.color.sub, Label.HorizontalAlign.LEFT);
            this.lab(this.mk('Bonus', card, textCenterX, -40, textW, 30), f.bonusText || '', 16, UITheme.color.cyan, Label.HorizontalAlign.LEFT);
            UiKit.button(card, () => this.choose(f.id));
        });

        UiKit.animateIn(this.root);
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

    // ---------- 绘制助手（统一委托 UiKit） ----------
    private mk(name: string, parent: Node, x: number, y: number, w: number, h: number): Node {
        return UiKit.node(name, parent, x, y, w, h);
    }
    private rect(n: Node, hex: string, alpha = 255, radius = 0): Graphics {
        return UiKit.rect(n, hex, alpha, radius);
    }
    private lab(n: Node, text: string, fs: number, color = UITheme.color.text,
                align: Label.HorizontalAlign = Label.HorizontalAlign.CENTER): Label {
        return UiKit.label(n, text, fs, color, align);
    }
}
