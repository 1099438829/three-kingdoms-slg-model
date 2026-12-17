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
    Button, UIOpacity, tween, view, director, EventTouch, sys,
    ResolutionPolicy, screen,
} from 'cc';

export const UI_LAYER = 33554432; // UI_2D
export const DESIGN_W = 720;
export const DESIGN_H = 1280;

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

let _safeCache: { w: number; h: number; insets: SafeInsets } | null = null;

/** H5 下优先读 Cocos 注入的 --safe-*，其次用 env(safe-area-inset-*) 探测，返回 CSS 像素。 */
function cssSafeInsets(): SafeInsets {
    const zero = { top: 0, bottom: 0, left: 0, right: 0 };
    try {
        if (typeof document === 'undefined' || !document.body) return zero;
        const rootCs = getComputedStyle(document.documentElement);
        const v = (name: string) => parseFloat(rootCs.getPropertyValue(name)) || 0;
        const vars = { top: v('--safe-top'), bottom: v('--safe-bottom'), left: v('--safe-left'), right: v('--safe-right') };
        if (vars.top || vars.bottom || vars.left || vars.right) return vars;

        let probe = document.getElementById('__cc_safe_probe') as HTMLElement;
        if (!probe) {
            probe = document.createElement('div');
            probe.id = '__cc_safe_probe';
            probe.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;'
                + 'padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);';
            document.body.appendChild(probe);
        }
        const cs = getComputedStyle(probe);
        return {
            top: parseFloat(cs.paddingTop) || 0,
            right: parseFloat(cs.paddingRight) || 0,
            bottom: parseFloat(cs.paddingBottom) || 0,
            left: parseFloat(cs.paddingLeft) || 0,
        };
    } catch (e) { return zero; }
}

/** 当前设备安全区（设计分辨率单位），供 HUD/弹窗统一避让刘海与手势条。 */
export function safeInsets(): SafeInsets {
    const s = viewSize();
    if (_safeCache && _safeCache.w === s.width && _safeCache.h === s.height) return _safeCache.insets;

    const result: SafeInsets = { top: 0, bottom: 0, left: 0, right: 0 };
    // 1) 引擎安全区（原生返回真实值；H5 读取 --safe-*；非异形屏返回整屏）
    try {
        const r: any = (sys as any).getSafeAreaRect ? (sys as any).getSafeAreaRect(false) : null;
        if (r && r.width > 0 && r.height > 0) {
            result.top = Math.max(0, s.height - (r.y + r.height));
            result.bottom = Math.max(0, r.y);
            result.left = Math.max(0, r.x);
            result.right = Math.max(0, s.width - (r.x + r.width));
        }
    } catch (e) {}
    // 2) H5：CSS 安全区，按设计分辨率/窗口宽度换算
    const css = cssSafeInsets();
    if (css.top || css.bottom || css.left || css.right) {
        const cssW = typeof window !== 'undefined' ? (window.innerWidth || 0) : 0;
        const k = cssW > 0 ? s.width / cssW : 1;
        result.top = Math.max(result.top, css.top * k);
        result.bottom = Math.max(result.bottom, css.bottom * k);
        result.left = Math.max(result.left, css.left * k);
        result.right = Math.max(result.right, css.right * k);
    } else if (typeof window !== 'undefined' && typeof navigator !== 'undefined') {
        // 3) 部分 H5 容器不支持 env()：对竖屏触屏设备给出保守留白，避免内容贴边。
        const touch = 'ontouchstart' in window || (navigator.maxTouchPoints || 0) > 0;
        const portrait = (window.innerHeight || 0) > (window.innerWidth || 0) * 1.5;
        if (touch && portrait) {
            const k = window.innerWidth > 0 ? s.width / window.innerWidth : 1;
            result.top = Math.max(result.top, 22 * k);
            result.bottom = Math.max(result.bottom, 16 * k);
        }
    }
    _safeCache = { w: s.width, h: s.height, insets: result };
    return result;
}
export function safeBounds(): SafeBounds {
    const s = viewSize(), i = safeInsets();
    return { ...i, width: Math.max(1, s.width - i.left - i.right), height: Math.max(1, s.height - i.top - i.bottom) };
}

// ============================================================================
// 设备适配（手机 / 平板 / 折叠屏，竖屏 / 横屏）
// ============================================================================

export type UiDeviceKind = 'phone' | 'tablet' | 'foldable';

export interface UiDeviceProfile {
    kind: UiDeviceKind;
    label: string;        // 中文设备类型（设置面板展示用）
    portrait: boolean;
    width: number;        // 逻辑可见宽（>= 720）
    height: number;       // 逻辑可见高（>= 1280）
    aspect: number;       // 物理屏幕长短边比（>= 1）
    scale: number;        // 面板/弹窗缩放建议（平板/折叠屏宽屏适当放大，避免 UI 显小）
    safe: SafeBounds;
}

let _lastFitKey = '';
let _applyingResolution = false;

/**
 * 自适应设计分辨率（核心适配策略）：
 *  - 竖屏且长宽比 >= 16:9：固定宽 720（高度 >= 1280，手机细长屏）
 *  - 竖屏但较方（平板 4:3 / 折叠屏展开）：固定高 1280（宽度 >= 720，横向多出空间）
 *  - 横屏（平板/折叠屏横向）：固定高 1280（宽度 >= 1280）
 * 保证任意设备逻辑高度 >= 1280、逻辑宽度 >= 720，现有以 720×1280 为基准的坐标体系不溢出。
 */
export function installAdaptiveResolution(): void {
    if (_applyingResolution) return;
    let fw = 0, fh = 0;
    try {
        const ws = screen.windowSize;
        fw = Number(ws && ws.width) || 0;
        fh = Number(ws && ws.height) || 0;
    } catch (e) { /* ignore */ }
    if (fw <= 0 || fh <= 0) {
        try {
            const fs = view.getFrameSize();
            fw = fs.width; fh = fs.height;
        } catch (e) { return; }
    }
    if (fw <= 0 || fh <= 0) return;

    let policy = ResolutionPolicy.FIXED_HEIGHT;
    if (fh >= fw && (fh / fw) >= (DESIGN_H / DESIGN_W)) {
        policy = ResolutionPolicy.FIXED_WIDTH; // 细长竖屏手机
    }
    const key = `${Math.round(fw)}x${Math.round(fh)}:${policy}`;
    if (key === _lastFitKey) return; // 尺寸未变，避免 canvas-resize 递归
    _lastFitKey = key;
    _applyingResolution = true;
    try {
        view.setDesignResolutionSize(DESIGN_W, DESIGN_H, policy);
    } catch (e) { /* ignore */ }
    _applyingResolution = false;
}

/** 当前设备画像（手机 / 平板 / 折叠屏）与布局参数 */
export function uiDevice(): UiDeviceProfile {
    const s = viewSize();
    const safe = safeBounds();
    let fw = 0, fh = 0, dpr = 1;
    try {
        const ws = screen.windowSize;
        fw = Number(ws && ws.width) || 0;
        fh = Number(ws && ws.height) || 0;
        dpr = Number(screen.devicePixelRatio) || 1;
    } catch (e) { /* ignore */ }
    if (fw <= 0 || fh <= 0) { fw = s.width; fh = s.height; dpr = 1; }
    // 物理像素换算为近似 dp（CSS 像素），用于区分手机与平板
    const dpW = fw / dpr, dpH = fh / dpr;
    const shortDp = Math.min(dpW, dpH);
    const longDp = Math.max(dpW, dpH);
    const aspect = shortDp > 0 ? longDp / shortDp : 2;

    let kind: UiDeviceKind = 'phone';
    if (shortDp >= 600) kind = 'tablet';                 // iPad / Android 平板（短边 >= 600dp）
    else if (aspect <= 1.55) kind = 'foldable';          // 展开态折叠屏接近方形

    const label = kind === 'tablet' ? '平板' : kind === 'foldable' ? '折叠屏' : '手机';
    // 逻辑宽度大于 900 说明是平板/折叠屏宽屏，面板可适当放大（不超过安全区）
    const scale = s.width >= 1500 ? 1.28 : s.width >= 1180 ? 1.2 : s.width >= 900 ? 1.1 : 1;
    return {
        kind, label,
        portrait: s.height >= s.width,
        width: s.width, height: s.height,
        aspect, scale, safe,
    };
}

/**
 * 让固定尺寸面板按安全区自动缩放（保留面板内部设计坐标，不重排内容）：
 *  - 小屏 / 折叠屏横向：等比缩小到安全区内；
 *  - 平板 / 折叠屏展开宽屏：最多放大到 uiDevice().scale。
 */
export function fitPanelScale(panel: Node, w: number, h: number): void {
    if (!panel || !panel.isValid) return;
    const dev = uiDevice();
    const b = dev.safe;
    const maxScale = Math.max(1, dev.scale);
    const s = Math.max(0.45, Math.min(maxScale, (b.width - 12) / w, (b.height - 12) / h));
    panel.setScale(s, s, 1);
}

/** 绑定面板自适应：立即适配 + 旋转/折叠屏展开时自动重新适配，面板销毁时自动解绑 */
export function autoFitPanel(layer: Node, panel: Node, w: number, h: number): void {
    const apply = () => { fitPanelScale(panel, w, h); };
    apply();
    view.on('canvas-resize', apply);
    const cleanup = () => view.off('canvas-resize', apply);
    if (layer && layer.isValid) layer.on(Node.EventType.NODE_DESTROYED, cleanup);
    if (panel && panel.isValid) panel.on(Node.EventType.NODE_DESTROYED, cleanup);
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

    // ---------- 交互控件（主流 SLG 设置/开关样式） ----------
    /** 开关：胶囊底 + 圆点，点击切换。 */
    static toggle(parent: Node, name: string, x: number, y: number, w: number, h: number,
                  on: boolean, onChange: (v: boolean) => void): Node {
        const n = UiKit.node(name, parent, x, y, w, h);
        let value = on;
        const draw = () => {
            const g = n.getComponent(Graphics) || n.addComponent(Graphics);
            g.clear();
            g.fillColor = new Color().fromHEX(value ? UITheme.color.green : UITheme.color.disabled);
            g.roundRect(-w / 2, -h / 2, w, h, h / 2); g.fill();
            g.fillColor = new Color().fromHEX('#F5EFE0');
            const knobX = value ? w / 2 - h / 2 : -w / 2 + h / 2;
            g.circle(knobX, 0, h / 2 - 4); g.fill();
        };
        draw();
        UiKit.button(n, () => { value = !value; draw(); onChange(value); });
        return n;
    }

    /** 滑杆：轨道 + 金色进度 + 圆钮，拖动或点击均可调整 0~1。 */
    static slider(parent: Node, name: string, x: number, y: number, w: number, h: number,
                  value: number, onChange: (v: number) => void): Node {
        const n = UiKit.node(name, parent, x, y, w, h);
        const trackW = w - h;
        let val = Math.max(0, Math.min(1, value));
        const g = n.addComponent(Graphics);
        const draw = () => {
            g.clear();
            g.fillColor = new Color().fromHEX(UITheme.color.panelDeep);
            g.roundRect(-trackW / 2, -4, trackW, 8, 4); g.fill();
            g.fillColor = new Color().fromHEX(UITheme.color.gold);
            if (val > 0) { g.roundRect(-trackW / 2, -4, Math.max(8, trackW * val), 8, 4); g.fill(); }
            g.fillColor = new Color().fromHEX('#F5EFE0');
            g.circle(-trackW / 2 + trackW * val, 0, h / 2 - 2); g.fill();
        };
        const apply = (e: EventTouch) => {
            const ui = e.getUILocation();
            const local = n.getComponent(UITransform).convertToNodeSpaceAR(v3(ui.x, ui.y, 0));
            val = Math.max(0, Math.min(1, (local.x + trackW / 2) / trackW));
            draw();
            onChange(val);
        };
        n.on(Node.EventType.TOUCH_START, apply, n);
        n.on(Node.EventType.TOUCH_MOVE, apply, n);
        draw();
        return n;
    }

    /** 顶部分段标题：标题 + 金色短线，用于设置/排行榜等内容分组。 */
    static sectionTitle(parent: Node, text: string, x: number, y: number, w: number): Label {
        const l = UiKit.label(UiKit.node('Section', parent, x, y, w, 28), text, UITheme.fs.sub, UITheme.color.gold,
            Label.HorizontalAlign.LEFT);
        const line = UiKit.node('SectionLine', parent, x + 36, y - 18, w - 72, 1);
        UiKit.rect(line, UITheme.color.gold, 70);
        return l;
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
