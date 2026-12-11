/**
 * GuideFlow.ts —— 新手引导聚光层（Cocos 版，对齐 sanguozhi 的 tutorialSteps）
 *
 * 职责：
 *  1. 读取 drama_client_config.json 的 tutorialSteps，逐步高亮 UI 节点。
 *  2. 聚光效果：全屏暗色遮罩 + 目标区域镂空 + 描边脉冲环 + 手指提示。
 *  3. 引导卡片：步骤序号 / 标题 / 说明 / 上一步 / 下一步 / 跳过引导。
 *  4. 目标节点按名字从场景递归查找（TopBar / Hammer / Side0 / Switch / Minimap / Side4）。
 *  5. 完成后写入 localStorage 标记，回调 onDone。
 *
 * 挂载：无需改场景，DramaPlayer 在开场短剧结束后调用 GuideFlow.start()。
 */
import {
    _decorator, Component, Node, Label, Sprite, UITransform, Size, Vec3, v3,
    Color, Graphics, UIOpacity, Button, director, view, sys, tween,
} from 'cc';

const { ccclass } = _decorator;
const L = 33554432; // UI_2D

export interface TutorialStep {
    id: string;
    target: string;      // 目标节点名，空串表示居中无高亮
    title: string;
    text: string;
    action: string;
}

@ccclass('GuideFlow')
export default class GuideFlow extends Component {
    private static _inst: GuideFlow = null;

    private steps: TutorialStep[] = [];
    private index = 0;

    private root: Node = null;
    private maskG: Graphics = null;
    private ringNode: Node = null;
    private ringG: Graphics = null;
    private card: Node = null;
    private stepLabel: Label = null;
    private titleLabel: Label = null;
    private textLabel: Label = null;
    private finger: Node = null;
    private prevBtn: Node = null;

    private onDone: (finished: boolean) => void = null;

    // ============================================================
    // 公共入口
    // ============================================================

    /**
     * 启动引导。steps 为空则直接回调。
     * @param steps    tutorialSteps 配置
     * @param onDone   finished=true 表示走完全部步骤，false 表示被跳过
     */
    static start(steps: TutorialStep[], onDone?: (finished: boolean) => void): void {
        if (!steps || !steps.length) { onDone && onDone(true); return; }
        if (GuideFlow._inst) { onDone && onDone(true); return; }

        const scene = director.getScene();
        const canvas = scene?.getChildByName('Canvas') || scene;
        if (!canvas) { onDone && onDone(true); return; }

        const n = new Node('GuideFlow'); n.layer = L; n.parent = canvas;
        const p = n.addComponent(GuideFlow);
        GuideFlow._inst = p;
        p.steps = steps;
        p.onDone = onDone;
        p.build();
        p.goto(0);
    }

    /** 是否已完成过引导（按版本号） */
    static isDone(version: number): boolean {
        try { return typeof localStorage !== 'undefined' && localStorage.getItem('rok_tutorial_v' + version) === '1'; }
        catch (e) { return false; }
    }
    static markDone(version: number): void {
        try { if (typeof localStorage !== 'undefined') localStorage.setItem('rok_tutorial_v' + version, '1'); } catch (e) {}
    }
    static reset(version: number): void {
        try { if (typeof localStorage !== 'undefined') localStorage.removeItem('rok_tutorial_v' + version); } catch (e) {}
    }

    // ============================================================
    // 构建
    // ============================================================

    private build(): void {
        this.root = this.mk('Root', this.node, 0, 0, 720, 1280);

        // 遮罩（镂空由 4 块矩形拼成）
        this.maskG = this.mk('Mask', this.root, 0, 0, 720, 1280).addComponent(Graphics);
        const maskNode = this.maskG.node;
        maskNode.on(Node.EventType.TOUCH_END, () => this.next(), this); // 点空白继续

        // 脉冲描边环
        this.ringNode = this.mk('Ring', this.root, 0, 0, 120, 120);
        this.ringG = this.ringNode.addComponent(Graphics);
        tween(this.ringNode)
            .repeatForever(
                tween(this.ringNode)
                    .to(0.7, { scale: v3(1.08, 1.08, 1) }, { easing: 'sineInOut' })
                    .to(0.7, { scale: v3(1, 1, 1) }, { easing: 'sineInOut' }),
            )
            .start();

        // 手指提示
        this.finger = this.mk('Finger', this.root, 0, 0, 40, 40);
        this.lab(this.mk('F', this.finger, 0, 0, 40, 40), '👆', 30, '#FFFFFF');
        tween(this.finger)
            .repeatForever(
                tween(this.finger)
                    .by(0.6, { position: v3(0, 14, 0) }, { easing: 'sineInOut' })
                    .by(0.6, { position: v3(0, -14, 0) }, { easing: 'sineInOut' }),
            )
            .start();

        // 引导卡片
        this.card = this.mk('Card', this.root, 0, 0, 600, 220);
        this.rect(this.card, '#101C2A', 246, 16);
        const accent = this.mk('Accent', this.card, -288, 0, 6, 180);
        this.rect(accent, '#F5C542', 255, 3);

        this.stepLabel = this.lab(this.mk('Step', this.card, -190, 78, 160, 26), '', 14, '#7FDBFF');
        this.stepLabel.horizontalAlign = Label.HorizontalAlign.LEFT;
        this.titleLabel = this.lab(this.mk('TTitle', this.card, 0, 44, 540, 36), '', 22, '#F5C542');
        this.titleLabel.horizontalAlign = Label.HorizontalAlign.LEFT;
        this.textLabel = this.lab(this.mk('TText', this.card, 0, -14, 540, 76), '', 15, '#EAF6F6');
        this.textLabel.horizontalAlign = Label.HorizontalAlign.LEFT;
        this.textLabel.verticalAlign = Label.VerticalAlign.TOP;
        this.textLabel.overflow = Label.Overflow.RESIZE_HEIGHT;

        this.prevBtn = this.mkBtn(this.card, 'Prev', 130, -78, 110, 44, '上一步', () => this.prev());
        this.mkBtn(this.card, 'Next', 250, -78, 110, 44, '下一步', () => this.next());
        this.mkBtn(this.root, 'Skip', 0, 0, 120, 40, '跳过引导', () => this.finish(false));

        this.layout();
        view.on('canvas-resize', this.layout, this);
    }

    private layout(): void {
        if (!this.root || !this.root.isValid) return;
        const s = view.getVisibleSize();
        const w = s.width || 720, h = s.height || 1280;
        this.root.getComponent(UITransform).setContentSize(new Size(w, h));
        this.maskG.node.getComponent(UITransform).setContentSize(new Size(w, h));
        const skip = this.root.getChildByName('Skip');
        if (skip) skip.setPosition(w / 2 - 90, h / 2 - 40, 0);
        this.paint(this.index);
    }

    // ============================================================
    // 步骤切换
    // ============================================================

    private goto(i: number): void {
        this.index = Math.max(0, Math.min(this.steps.length - 1, i));
        this.prevBtn.active = this.index > 0;
        this.paint(this.index);
    }
    private next(): void {
        if (this.index + 1 >= this.steps.length) { this.finish(true); return; }
        this.goto(this.index + 1);
    }
    private prev(): void { this.goto(this.index - 1); }

    private paint(i: number): void {
        const st = this.steps[i];
        if (!st || !this.root || !this.root.isValid) return;

        const s = view.getVisibleSize();
        const w = s.width || 720, h = s.height || 1280;

        if (this.stepLabel) this.stepLabel.string = `新手引导  ${i + 1} / ${this.steps.length}`;
        if (this.titleLabel) this.titleLabel.string = st.title || '';
        if (this.textLabel) this.textLabel.string = st.text || '';

        const target = this.findTarget(st.target);
        let hole: { x: number; y: number; w: number; h: number } = null;

        if (target) {
            const box = target.getComponent(UITransform).getBoundingBoxToWorld();
            const centerWorld = v3(box.x + box.width / 2, box.y + box.height / 2, 0);
            const local = this.root.getComponent(UITransform).convertToNodeSpaceAR(centerWorld);
            hole = { x: local.x, y: local.y, w: box.width + 24, h: box.height + 24 };
        }

        this.drawMask(w, h, hole);

        if (hole) {
            this.ringNode.active = true;
            this.finger.active = true;
            this.ringNode.getComponent(UITransform).setContentSize(new Size(hole.w, hole.h));
            this.ringNode.setPosition(hole.x, hole.y, 0);
            const g = this.ringG; g.clear();
            g.strokeColor = new Color().fromHEX('#7FDBFF'); g.lineWidth = 3;
            g.roundRect(-hole.w / 2, -hole.h / 2, hole.w, hole.h, 14); g.stroke();
            this.finger.setPosition(hole.x + hole.w / 2 - 6, hole.y - hole.h / 2 - 10, 0);
            // 卡片放在目标的反方向
            const above = hole.y < 0;
            this.card.setPosition(0, above ? hole.y + hole.h / 2 + 150 : hole.y - hole.h / 2 - 150, 0);
        } else {
            this.ringNode.active = false;
            this.finger.active = false;
            this.card.setPosition(0, 0, 0);
        }
        // 卡片越界修正
        const cp = this.card.position;
        const cy = Math.max(-h / 2 + 130, Math.min(h / 2 - 130, cp.y));
        this.card.setPosition(cp.x, cy, 0);
    }

    /** 画暗色遮罩，target 区域镂空 */
    private drawMask(w: number, h: number, hole: { x: number; y: number; w: number; h: number }): void {
        const g = this.maskG; g.clear();
        g.fillColor = new Color(5, 8, 16, 220);
        if (!hole) { g.rect(-w / 2, -h / 2, w, h); g.fill(); return; }
        const hx1 = hole.x - hole.w / 2, hx2 = hole.x + hole.w / 2;
        const hy1 = hole.y - hole.h / 2, hy2 = hole.y + hole.h / 2;
        // 上
        g.rect(-w / 2, hy2, w, h / 2 - hy2); g.fill();
        // 下
        g.rect(-w / 2, -h / 2, w, hy1 + h / 2); g.fill();
        // 左
        g.rect(-w / 2, hy1, hx1 + w / 2, hy2 - hy1); g.fill();
        // 右
        g.rect(hx2, hy1, w / 2 - hx2, hy2 - hy1); g.fill();
    }

    /** 按名字递归查找节点 */
    private findTarget(name: string): Node {
        if (!name) return null;
        const scene = director.getScene();
        if (!scene) return null;
        const walk = (n: Node): Node => {
            if (n.name === name && n.activeInHierarchy) return n;
            for (const c of n.children) { const r = walk(c); if (r) return r; }
            return null;
        };
        return walk(scene);
    }

    private finish(ok: boolean): void {
        view.off('canvas-resize', this.layout, this);
        const cb = this.onDone; this.onDone = null;
        if (this.root && this.root.isValid) this.root.destroy();
        this.root = null;
        if (GuideFlow._inst === this) GuideFlow._inst = null;
        cb && cb(ok);
        this.node.destroy();
    }

    onDestroy(): void {
        view.off('canvas-resize', this.layout, this);
        if (GuideFlow._inst === this) GuideFlow._inst = null;
    }

    // ============================================================
    // 绘制助手
    // ============================================================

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
    private lab(n: Node, text: string, fs: number, color = '#EAF6F6'): Label {
        let host = n;
        if (n.getComponent(Graphics) || n.getComponent(Sprite) || n.getComponent(Label)) {
            const ut = n.getComponent(UITransform);
            host = this.mk('Txt', n, 0, 0, ut.width, ut.height);
        }
        const l = host.addComponent(Label); l.string = text; l.fontSize = fs; l.lineHeight = fs + 4;
        l.color = new Color().fromHEX(color); l.isBold = true;
        l.horizontalAlign = Label.HorizontalAlign.CENTER; l.verticalAlign = Label.VerticalAlign.CENTER;
        return l;
    }
    private mkBtn(parent: Node, name: string, x: number, y: number, w: number, h: number, text: string, cb: Function): Node {
        const n = this.mk(name, parent, x, y, w, h);
        this.rect(n, '#2E6FD8', 250, 8);
        this.lab(n, text, 15, '#FFFFFF');
        n.addComponent(Button).transition = Button.Transition.SCALE;
        n.on(Button.EventType.CLICK, cb, this);
        return n;
    }
}
