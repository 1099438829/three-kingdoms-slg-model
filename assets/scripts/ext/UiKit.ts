/**
 * UiKit.ts —— 全局统一 UI 框架
 *
 * 所有 UI（主界面 HUD、短剧、引导、阵营选择、各类弹窗）共用本文件：
 *  1. UITheme  : 统一配色 / 字号 / 圆角，避免各处散落魔法值
 *  2. UiKit    : 统一的绘制助手（节点 / 底色 / 文字 / 按钮 / 动效）
 *  3. UiKit.modal : 统一弹窗工厂（全屏遮罩 + 面板 + 标题栏 + 关闭按钮 + 内容区）
 *
 * 约定：所有尺寸均来自 view.getVisibleSize()，禁止写死 720×1280。
 * 坐标仍以父节点中心为原点，方便既有面板内容平滑迁入。
 */
import {
    Node, UITransform, Size, v3, Color, Graphics, Label, Sprite,
    Button, UIOpacity, tween, view, director,
} from 'cc';

export const UI_LAYER = 33554432; // UI_2D

/** 全局主题：颜色 / 字号 / 圆角 */
export const UITheme = {
    color: {
        // 写实低模三国主题：墨青底色 + 朱砂强调 + 暖金信息层级。
        bg: '#101820',
        mask: '#080D12',
        panel: '#26333A',
        panelDeep: '#182228',
        panelAlt: '#314047',
        slot: '#405158',
        slotActive: '#9A3F32',
        gold: '#D6A84F',
        cyan: '#86B6B5',
        text: '#F1E9D2',
        sub: '#C4C0A8',
        dim: '#9DA59B',
        danger: '#A83F32',
        green: '#789B67',
        close: '#63362F',
        disabled: '#4B5658',
    },
    fs: { title: 26, sub: 15, body: 16, small: 13, tiny: 11 },
    radius: { panel: 18, btn: 10, chip: 8 },
    alpha: { mask: 215, panel: 245 },
    bar: { top: 170, bottom: 96, titleH: 46 },
};

/** 当前可见尺寸（全屏自适应唯一来源） */
export function viewSize(): { width: number; height: number } {
    const s = view.getVisibleSize();
    return { width: s.width || 720, height: s.height || 1280 };
}

export interface SafeInsets { top: number; bottom: number; left: number; right: number; }
export interface SafeBounds extends SafeInsets { width: number; height: number; }

/** Native safe-area values when available, with conservative phone fallbacks. */
export function safeInsets(): SafeInsets {
    const s = viewSize();
    try {
        const native = (view as any).getSafeAreaRect && (view as any).getSafeAreaRect();
        if (native && native.width > 0 && native.height > 0) {
            return { top: Math.max(0, s.height - (native.y + native.height)), bottom: Math.max(0, native.y),
                left: Math.max(0, native.x), right: Math.max(0, s.width - (native.x + native.width)) };
        }
    } catch (e) {}
    const narrow = Math.min(s.width, s.height) < 500;
    return narrow ? { top: 30, bottom: 28, left: 10, right: 10 } : { top: 8, bottom: 8, left: 8, right: 8 };
}
export function safeBounds(): SafeBounds {
    const s = viewSize(), i = safeInsets();
    return { ...i, width: Math.max(1, s.width - i.left - i.right), height: Math.max(1, s.height - i.top - i.bottom) };
}

export interface ModalHandle {
    layer: Node;      // 全屏层（遮罩 + 面板）
    panel: Node;      // 面板本体，内容以它为父节点（中心为原点）
    titleLabel: Label | null;
    close(): void;
}

export interface ModalOptions {
    title?: string;
    width?: number;
    height?: number;
    parent?: Node | null;
    onClose?: () => void;
    closeOnMask?: boolean;
    richTitle?: boolean; // 标题栏是否带金色分隔线
}

export class UiKit {
    // ---------- 基础绘制助手 ----------
    static node(name: string, parent: Node, x: number, y: number, w: number, h: number): Node {
        const n = new Node(name);
        n.layer = UI_LAYER;
        n.parent = parent;
        n.setPosition(v3(x, y, 0));
        n.addComponent(UITransform).setContentSize(new Size(w, h));
        return n;
    }

    static rect(n: Node, hex: string, alpha = 255, radius = 0): Graphics {
        const g = n.getComponent(Graphics) || n.addComponent(Graphics);
        g.clear();
        const ut = n.getComponent(UITransform);
        const w = ut.width, h = ut.height;
        g.fillColor = new Color().fromHEX(hex);
        g.fillColor.a = alpha;
        if (radius > 0) g.roundRect(-w / 2, -h / 2, w, h, radius);
        else g.rect(-w / 2, -h / 2, w, h);
        g.fill();
        return g;
    }

    /** 文字节点：若宿主已有 Graphics/Sprite/Label，则文字挂到子节点，避免一个节点两个 UIRenderer */
    static label(n: Node, text: string, fs: number, color = UITheme.color.text,
                 align: Label.HorizontalAlign = Label.HorizontalAlign.CENTER): Label {
        let host = n;
        if (n.getComponent(Graphics) || n.getComponent(Sprite) || n.getComponent(Label)) {
            const ut = n.getComponent(UITransform);
            host = UiKit.node('Txt', n, 0, 0, ut.width, ut.height);
        }
        const l = host.addComponent(Label);
        l.string = text;
        l.fontSize = fs;
        l.lineHeight = fs + 4;
        l.color = new Color().fromHEX(color);
        l.isBold = true;
        l.horizontalAlign = align;
        l.verticalAlign = Label.VerticalAlign.CENTER;
        return l;
    }

    static button(n: Node, cb: Function, enabled = true): Button {
        let b = n.getComponent(Button);
        if (!b) b = n.addComponent(Button);
        b.transition = Button.Transition.SCALE;
        b.zoomScale = 0.92;
        if (enabled) n.on(Button.EventType.CLICK, cb as any, n);
        else b.interactable = false;
        return b;
    }

    static mkButton(parent: Node, name: string, x: number, y: number, w: number, h: number,
                    text: string, cb: Function, hex = UITheme.color.slotActive, enabled = true): Node {
        const n = UiKit.node(name, parent, x, y, w, h);
        UiKit.rect(n, enabled ? hex : UITheme.color.disabled, 250, UITheme.radius.btn);
        UiKit.label(n, text, UITheme.fs.body, enabled ? '#FFFFFF' : UITheme.color.dim);
        UiKit.button(n, cb, enabled);
        return n;
    }

    static animateIn(n: Node): void {
        tween(n).stop();
        n.setScale(0.92, 0.92, 1);
        const op = n.getComponent(UIOpacity) || n.addComponent(UIOpacity);
        tween(op).stop();
        op.opacity = 0;
        tween(n).to(0.18, { scale: v3(1, 1, 1) }, { easing: 'backOut' }).start();
        tween(op).to(0.14, { opacity: 255 }).start();
    }

    // ---------- 布局助手 ----------
    /** 距顶部 y 像素处的纵坐标 */
    static top(y = 0): number { const i = safeInsets(); return viewSize().height / 2 - i.top - y; }
    /** 距底部安全区 y 像素处的纵坐标 */
    static bottom(y = 0): number { const i = safeInsets(); return -viewSize().height / 2 + i.bottom + y; }
    static left(x = 0): number { const i = safeInsets(); return -viewSize().width / 2 + i.left + x; }
    static right(x = 0): number { const i = safeInsets(); return viewSize().width / 2 - i.right - x; }

    // ---------- 统一弹窗 ----------
    /**
     * 打开统一风格弹窗。
     * 面板尺寸会按当前可见区域自动收缩，不会超出屏幕。
     * 返回的 panel 与面板中心同坐标系，调用方直接往 panel 里加内容即可。
     */
    static modal(parent: Node | null, opts: ModalOptions): ModalHandle {
        const vs = viewSize();
        const bounds = safeBounds();
        const host = parent || UiKit.canvas();
        const width = Math.max(240, Math.min(opts.width || 570, bounds.width - 8));
        const height = Math.max(180, Math.min(opts.height || 660, bounds.height - 8));
        const titleH = UITheme.bar.titleH;

        const layer = UiKit.node('ModalLayer', host, 0, 0, vs.width, vs.height);
        // 全屏遮罩
        const mask = UiKit.node('Mask', layer, 0, 0, vs.width, vs.height);
        UiKit.rect(mask, UITheme.color.mask, UITheme.alpha.mask);
        // 面板
        const panel = UiKit.node('ModalPanel', layer, 0, 0, width, height);
        UiKit.rect(panel, UITheme.color.panel, UITheme.alpha.panel, UITheme.radius.panel);

        let titleLabel: Label | null = null;
        if (opts.title) {
            const bar = UiKit.node('TitleBar', panel, 0, height / 2 - titleH / 2 - 6, width - 24, titleH - 6);
            UiKit.rect(bar, UITheme.color.panelDeep, 200, UITheme.radius.chip);
            titleLabel = UiKit.label(UiKit.node('T', bar, -30, 0, width - 120, titleH - 10),
                opts.title, UITheme.fs.title, UITheme.color.gold);
            if (opts.richTitle !== false) {
                const line = UiKit.node('Line', panel, 0, height / 2 - titleH - 10, width - 40, 2);
                UiKit.rect(line, UITheme.color.gold, 120);
            }
        }

        const handle: ModalHandle = {
            layer,
            panel,
            titleLabel,
            close: () => {
                try {
                    if (opts.onClose) opts.onClose();
                } finally {
                    if (layer && layer.isValid) layer.destroy();
                }
            },
        };

        // 关闭按钮
        const closeBtn = UiKit.node('Close', panel, width / 2 - 36, height / 2 - titleH / 2 - 6, 48, 40);
        UiKit.rect(closeBtn, UITheme.color.close, 255, UITheme.radius.chip);
        UiKit.label(closeBtn, '×', 26);
        UiKit.button(closeBtn, () => handle.close());

        if (opts.closeOnMask !== false) {
            UiKit.button(mask, () => handle.close());
        }

        UiKit.animateIn(panel);
        return handle;
    }

    /** 关闭弹窗层（若节点仍有效） */
    static closeModal(layer: Node | null): void {
        if (layer && layer.isValid) layer.destroy();
    }

    /** 取 Canvas 节点 */
    static canvas(): Node | null {
        const scene = director.getScene();
        return scene ? (scene.getChildByName('Canvas') || scene) : null;
    }
}
