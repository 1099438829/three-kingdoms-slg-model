/**
 * GuideView.ts —— 独立引导视图（页面层隔离）
 *
 * 思路（按需求）：新开一个 view，先进入引导页面；引导页面结束后再交还原来的页面层。
 *  1. enter(gameLayer) 时把原游戏页面层（RokMain 节点）隐藏，引导独占全屏；
 *  2. 引导链：开场短剧（DramaPlayer）→ 选阵营（CivSelect）→ 聚光引导（GuideFlow）；
 *  3. 全链结束后恢复游戏页面层，销毁引导层，回调 onDone。
 *
 * 这样原生 VideoPlayer 与游戏 HUD 不再混叠：引导期间游戏层完全不渲染。
 */
import {
    _decorator, Component, Node, UITransform, Size, view,
} from 'cc';
import DramaPlayer from './DramaPlayer';
import { UiKit, viewSize } from './UiKit';

const { ccclass } = _decorator;
const L = 33554432; // UI_2D

@ccclass('GuideView')
export default class GuideView extends Component {
    private static _inst: GuideView = null;

    private gameLayer: Node = null;   // 被隐藏的原游戏页面层
    private viewRoot: Node = null;    // 引导专用全屏层
    private onDone: () => void = null;
    private finished = false;

    /**
     * 进入引导视图。若已在引导中或无法创建，则直接回调。
     * @param gameLayer 原游戏页面层节点（引导期间隐藏，结束后恢复）
     * @param onDone    引导全部结束后的回调
     */
    static enter(gameLayer: Node, onDone?: () => void): void {
        if (GuideView._inst) { onDone && onDone(); return; }
        const canvas = UiKit.canvas();
        if (!canvas) { onDone && onDone(); return; }

        const n = new Node('GuideView');
        n.layer = L;
        n.parent = canvas;
        n.setSiblingIndex(canvas.children.length - 1); // 置顶，独占屏幕
        const p = n.addComponent(GuideView);
        GuideView._inst = p;
        p.gameLayer = gameLayer;
        p.onDone = onDone;
        p.build();
        p.run();
    }

    private build(): void {
        const vs = viewSize();
        this.viewRoot = UiKit.node('GuideLayer', this.node, 0, 0, vs.width, vs.height);
        view.on('canvas-resize', this.layout, this);
    }

    private layout(): void {
        if (!this.viewRoot || !this.viewRoot.isValid) return;
        const vs = viewSize();
        this.viewRoot.getComponent(UITransform).setContentSize(new Size(vs.width, vs.height));
    }

    private run(): void {
        // 1) 隐藏原游戏页面层，引导独占屏幕
        if (this.gameLayer && this.gameLayer.isValid) this.gameLayer.active = false;
        // 2) 引导链：短剧 → 选阵营 → 聚光；DramaPlayer.showGuide 已串好，结束统一回调
        DramaPlayer.showGuide(() => this.finish());
    }

    private finish(): void {
        if (this.finished) return;
        this.finished = true;
        // 交还原来的页面层
        if (this.gameLayer && this.gameLayer.isValid) this.gameLayer.active = true;
        view.off('canvas-resize', this.layout, this);
        if (this.viewRoot && this.viewRoot.isValid) this.viewRoot.destroy();
        this.viewRoot = null;
        if (GuideView._inst === this) GuideView._inst = null;
        const cb = this.onDone; this.onDone = null;
        if (this.node && this.node.isValid) this.node.destroy();
        cb && cb();
    }

    onDestroy(): void {
        view.off('canvas-resize', this.layout, this);
        if (!this.finished && this.gameLayer && this.gameLayer.isValid) this.gameLayer.active = true;
        if (GuideView._inst === this) GuideView._inst = null;
    }
}
