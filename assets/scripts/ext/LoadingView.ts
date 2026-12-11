/**
 * LoadingView.ts —— 启动加载页（全屏不透明 + 进度条）
 *
 * 流程：
 *  - App 启动最先创建，全屏盖住主界面与视频层；
 *  - 资源/主界面构建阶段推进进度；
 *  - 视频首帧（PLAYING）就绪后 setProgress(1) 并淡出销毁，露出全屏短视频。
 *
 * 进度条用「满宽 Graphics 画一次 + 节点 scale.x 缩放」实现，避免原生平台
 * 每帧 Graphics.clear()/fill() 触发 UIModelProxy 断言崩溃。
 */
import {
    _decorator, Component, Node, UITransform, Size, Label, view, UIOpacity, tween,
} from 'cc';
import { UiKit, UITheme, viewSize } from './UiKit';

const { ccclass } = _decorator;
const L = 33554432; // UI_2D

@ccclass('LoadingView')
export default class LoadingView extends Component {
    private static _inst: LoadingView = null;

    private barFill: Node = null;
    private pctLabel: Label = null;
    private barW = 520;
    private progress = 0;
    private closing = false;

    /** 创建并显示加载页（幂等，永远置顶） */
    static show(): LoadingView {
        if (LoadingView._inst) return LoadingView._inst;
        const canvas = UiKit.canvas();
        if (!canvas) return null;
        const n = new Node('LoadingView');
        n.layer = L;
        n.parent = canvas;
        n.setSiblingIndex(canvas.children.length - 1);
        const p = n.addComponent(LoadingView);
        LoadingView._inst = p;
        p.build();
        return p;
    }

    static setProgress(v: number): void { if (LoadingView._inst) LoadingView._inst.setP(v); }

    /** 淡出销毁；after 在销毁后回调（此时视频层已完全露出） */
    static hide(after?: () => void): void { if (LoadingView._inst) LoadingView._inst.close(after); }

    static isShowing(): boolean { return !!LoadingView._inst && !LoadingView._inst.closing; }

    private build(): void {
        const vs = viewSize();
        const root = UiKit.node('Root', this.node, 0, 0, vs.width, vs.height);
        UiKit.rect(root, UITheme.color.bg, 255);

        const titleY = Math.min(200, vs.height * 0.14);
        UiKit.label(UiKit.node('Title', root, 0, titleY, vs.width - 80, 72), '维度觉醒', 48, UITheme.color.gold);
        UiKit.label(UiKit.node('Sub', root, 0, titleY - 70, vs.width - 80, 40), '三国 · 剧情纪元', 20, UITheme.color.cyan);

        this.barW = Math.min(vs.width - 120, 620);
        const barY = -40;
        const bar = UiKit.node('Bar', root, 0, barY, this.barW, 22);
        UiKit.rect(bar, '#16263A', 255, 11);
        const fill = UiKit.node('Fill', bar, 0, 0, this.barW - 6, 14);
        UiKit.rect(fill, UITheme.color.gold, 255, 7);
        this.barFill = fill;

        this.pctLabel = UiKit.label(UiKit.node('Percent', root, 0, barY - 48, 200, 36), '0%', 22, UITheme.color.text);
        UiKit.label(UiKit.node('Tip', root, 0, UiKit.bottom(90), vs.width - 60, 32),
            '正在准备剧情影像…', 14, UITheme.color.dim);

        this.setP(0.02);
        view.on('canvas-resize', this.layout, this);
    }

    setP(v: number): void {
        this.progress = Math.max(0, Math.min(1, v));
        const wf = this.barW - 6;
        if (this.barFill && this.barFill.isValid) {
            this.barFill.setScale(this.progress, 1, 1);
            this.barFill.setPosition(-wf * (1 - this.progress) / 2, 0, 0);
        }
        if (this.pctLabel && this.pctLabel.isValid) {
            this.pctLabel.string = Math.round(this.progress * 100) + '%';
        }
    }

    private close(after?: () => void): void {
        if (this.closing) return;
        this.closing = true;
        this.setP(1);
        view.off('canvas-resize', this.layout, this);
        const op = this.node.getComponent(UIOpacity) || this.node.addComponent(UIOpacity);
        tween(op).to(0.25, { opacity: 0 }).call(() => {
            if (this.node && this.node.isValid) this.node.destroy();
            if (LoadingView._inst === this) LoadingView._inst = null;
            if (after) after();
        }).start();
    }

    private layout(): void {
        const vs = viewSize();
        const root = this.node.getChildByName('Root');
        if (root && root.isValid) root.getComponent(UITransform).setContentSize(new Size(vs.width, vs.height));
    }

    /** 加载期间始终保持置顶（视频层、选阵营层都可能在之后创建） */
    lateUpdate(): void {
        const canvas = UiKit.canvas();
        if (canvas && this.node.parent === canvas) {
            const last = canvas.children.length - 1;
            if (this.node.getSiblingIndex() !== last) this.node.setSiblingIndex(last);
        }
    }

    onDestroy(): void {
        view.off('canvas-resize', this.layout, this);
        if (LoadingView._inst === this) LoadingView._inst = null;
    }
}
