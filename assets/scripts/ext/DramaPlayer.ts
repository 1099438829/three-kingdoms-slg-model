/**
 * DramaPlayer.ts —— 短剧 / 引导真实视频播放层（Web + Android）
 *
 * 职责：
 *  1. 用 cc.VideoPlayer 真实播放 videoSources 中的公开课/CC0 视频（已实测可 206 分段）。
 *  2. 引导页（Guide）：首次进入按页播放短剧 + 文案，可跳过，进度写入 localStorage。
 *  3. 章节播放（Chapter）：章节列表 + 播放器 + 字幕 + 进度 + 领奖，走 drama.watch / drama.finish 协议。
 *  4. 大屏播放：进入横屏全屏（Web requestFullscreen + 16:9 letterbox），跟随 canvas-resize 重排；
 *     竖屏时提示旋转，Android 依 VideoPlayer 原生全屏能力。
 *  5. 容错：主源播放失败自动切备源；离线/未连服时以本地配置播放，保证演示可用。
 *
 * 挂载：无需改场景，RokMain 中调用 DramaPlayer.showGuide() / DramaPlayer.openChapters() 即可。
 */
import {
    _decorator, Component, Node, Label, Sprite, UITransform, Size, Vec3, v3,
    Color, Graphics, UIOpacity, Button, resources, JsonAsset, director, view, sys,
    tween, VideoPlayer, Camera, VideoClip,
} from 'cc';
import { NetManager } from '../network/socket/NetManager';
import GuideFlow, { TutorialStep } from './GuideFlow';
import CivSelect, { FactionCfg } from './CivSelect';
import { UiKit, UITheme, viewSize } from './UiKit';

const { ccclass } = _decorator;
const L = 33554432; // UI_2D

// ===================== 配置结构 =====================
interface DramaLine { speaker: string; text: string; }
interface DramaChapterCfg {
    dramaId: number; title: string; video: string; duration: number; lines: string[];
    chapter?: number;          // 所属章节（1..4），对应 chaptersMeta
    isUnlocked?: boolean; isWatched?: boolean;
}
interface GuidePageCfg { id: number; title: string; video: string; subtitle: string; hint: string; }
interface IntroCfg {
    ep: number; label: string; title: string; subtitle: string; enterText: string; video: string;
}
interface ChapterMetaCfg { id: number; name: string; desc: string; }
interface DramaClientConfig {
    title: string;
    videoHost?: string;        // 视频静态服务根（相对路径会拼到它后面）；空则按源样使用
    videoQuery?: string;       // 追加到视频 URL 的查询串（如公网暂存的 ?sharecode=xxx）
    videoBase?: string;
    posterBase?: string;
    videoSources: { primary: string[]; fallback: string[] };
    intro?: IntroCfg;
    guide: { version: number; pages: GuidePageCfg[] };
    factions?: FactionCfg[];
    chaptersMeta?: ChapterMetaCfg[];
    chapters: DramaChapterCfg[];
    tutorialSteps?: TutorialStep[];
}

type PlayerMode = 'guide' | 'chapter';

@ccclass('DramaPlayer')
export default class DramaPlayer extends Component {
    private static _inst: DramaPlayer = null;
    static get instance(): DramaPlayer { return DramaPlayer._inst; }

    // ---------- 配置 ----------
    private cfg: DramaClientConfig = null;
    private sources: string[] = [];
    private sourceIndex = 0;
    private loadTimer: any = null;      // 加载超时切换备源
    private static readonly LOAD_TIMEOUT = 8; // 秒：主源迟迟不播放则切快速备源

    // ---------- UI ----------
    private root: Node = null;         // 全屏遮罩根
    private videoNode: Node = null;    // 挂 VideoPlayer 的节点
    private vp: VideoPlayer = null;
    private subtitleLabel: Label = null;
    private titleLabel: Label = null;
    private statusLabel: Label = null;
    private progressG: Graphics = null;
    private chapterRoot: Node = null;  // 章节列表面板
    private rotateHint: Node = null;   // 竖屏横屏提示
    private playBtnLabel: Label = null;
    private mode: PlayerMode = 'chapter';
    private chapterFilter = 0;         // 0=全部章节，1..4=按章节筛选
    private continuous = true;         // 连续播放（一集结束自动下一集）
    private tabNodes: Node[] = [];
    private verticalIntro = false;     // 竖屏全屏短剧开场（手机默认）
    private vTopBar: Node = null;      // 竖屏 HUD 顶部容器（标题 + 跳过）
    private vBottomBar: Node = null;   // 竖屏 HUD 底部容器（字幕 + 进入）
    private vEnterBtn: Node = null;    // 竖屏「进入战役战场」按钮：视频播完才显示，点击才进入
    private playBtnNode: Node = null;  // 横屏引导「进入战场」按钮：同样播完才显示
    private progressLabel: Label = null; // 竖屏用文字进度（避免原生 Graphics 每帧重绘崩溃）

    // 原生视频层级：Android VideoPlayer 是独立原生 View，stayOnBottom=true 时沉到 Cocos 画布下方。
    // 此时需临时隐藏游戏层并把 2D 相机背景设为透明，视频才能透出；HUD 作为 Cocos UI 浮在视频之上。
    private gameLayer: Node = null;
    private pendingGameLayer: Node = null;  // showGuide 传入，open() 内 close 后恢复
    private cam2d: Camera = null;
    private savedCamColor: Color = null;

    // ---------- 播放状态 ----------
    private playing = false;
    private watchSec = 0;              // 累计观看秒数（服务端发奖校验）
    private curChapter: DramaChapterCfg = null;
    private guidePageIndex = 0;
    private bigScreen = false;
    private subtitles: { at: number; text: string }[] = [];
    private lastSubtitle = -1;

    // ============================================================
    // 公共入口
    // ============================================================

    /** 加载配置（幂等） */
    static ensure(): Promise<DramaPlayer> {
        if (DramaPlayer._inst) return Promise.resolve(DramaPlayer._inst);
        return new Promise((resolve, reject) => {
            resources.load('config/drama_client_config', JsonAsset, (e, asset) => {
                if (e || !asset) { reject(e || new Error('drama config missing')); return; }
                const scene = director.getScene();
                const canvas = scene?.getChildByName('Canvas') || scene;
                if (!canvas) { reject(new Error('no canvas')); return; }
                const n = new Node('DramaPlayer'); n.layer = L; n.parent = canvas;
                const p = n.addComponent(DramaPlayer);
                p.cfg = asset.json as DramaClientConfig;
                DramaPlayer._inst = p;
                resolve(p);
            });
        });
    }

    /**
     * 首次进入引导（若已完成则回调 completed=true 且不显示）。
     * 手机端默认竖屏全屏自动播放短剧（参考 sanguozhi 开场），可跳过；
     * Web 端可指定 bigScreen 走横屏大屏。
     */
    static showGuide(onDone?: (completed: boolean) => void, bigScreen = true, onReady?: () => void, gameLayer?: Node): Promise<void> {
        return DramaPlayer.ensure().then(p => {
            const key = 'rok_guide_version_v' + p.cfg.guide.version;
            const done = this.readFlag(key);
            if (done) { onReady && onReady(); onDone && onDone(true); return; }
            const native = !sys.isBrowser;                    // 原生（Android/iOS）走竖屏全屏
            p.verticalIntro = native;
            p.pendingGameLayer = gameLayer || null;           // 交给 open() 使用（open 内 close(false) 会清空 gameLayer）
            p.onReady = onReady || null;
            p.readyFired = false;
            // 兜底：视频迟迟不就绪也要关闭加载页，避免卡死。
            // 时长按视频实际长度动态取（取较小值避免过早/过晚），而非写死固定秒数。
            const introDur = Number((p.cfg.intro as any)?.duration) || 0;
            const navDur = Number((p.cfg.guide?.pages?.[0] as any)?.duration) || 0;
            const refDur = introDur || navDur || 26;
            const fallbackSec = Math.max(6, Math.min(refDur, 10));
            p.scheduleOnce(() => p.fireReady(), fallbackSec);
            p.open('guide', 0);
            if (bigScreen && !native) p.setBigScreen(true);   // 仅 Web 走横屏大屏
            p.onGuideDone = () => {
                this.writeFlag(key);
                // 对齐 sanguozhi runTutorial：开场短剧 → 选阵营 → 聚光引导
                // 后续引导只在首次出现：已选阵营跳过选阵营，已看过聚光引导跳过引导链
                const version = p.cfg.guide.version;
                const steps = p.cfg.tutorialSteps || [];
                const finishAll = () => onDone && onDone(false);
                const startTutorial = () => {
                    if (!steps.length || GuideFlow.isDone(version)) {
                        GuideFlow.markDone(version);
                        finishAll();
                        return;
                    }
                    GuideFlow.start(steps, () => {
                        GuideFlow.markDone(version);
                        finishAll();
                    });
                };
                if (CivSelect.chosen()) {
                    startTutorial();
                    return;
                }
                CivSelect.show(p.cfg.factions || [], () => startTutorial());
            };
        }).catch(() => onDone && onDone(true));
    }

    /** 打开章节列表（短剧入口） */
    static openChapters(): Promise<void> {
        return DramaPlayer.ensure().then(p => p.open('chapter', 0));
    }

    /** 直接播放指定章节 */
    static playChapter(dramaId: number): Promise<void> {
        return DramaPlayer.ensure().then(p => {
            const idx = p.cfg.chapters.findIndex(c => c.dramaId === dramaId);
            p.open('chapter', idx < 0 ? 0 : idx);
            p.playCurrent();
        });
    }

    /** 强制重看引导（设置里用） */
    static replayGuide(): Promise<void> {
        return DramaPlayer.ensure().then(p => p.open('guide', 0));
    }

    private onGuideDone: () => void = null;
    private onReady: () => void = null;       // 视频首帧就绪回调（关闭加载页）
    private readyFired = false;

    /** 视频首帧就绪：只触发一次 onReady，并置顶本层确保 HUD（跳过按钮）在最上 */
    private fireReady(): void {
        if (this.readyFired) return;
        this.readyFired = true;
        const canvas = this.node && this.node.parent;
        if (canvas && this.node.isValid) this.node.setSiblingIndex(canvas.children.length - 1);
        const cb = this.onReady; this.onReady = null;
        if (cb) cb();
    }

    private static readFlag(key: string): boolean {
        try { return typeof localStorage !== 'undefined' && localStorage.getItem(key) === '1'; }
        catch (e) { return false; }
    }
    private static writeFlag(key: string): void {
        try { if (typeof localStorage !== 'undefined') localStorage.setItem(key, '1'); } catch (e) {}
    }

    // ============================================================
    // 打开 / 关闭 / 布局
    // ============================================================

    private open(mode: PlayerMode, pageOrChapter: number): void {
        this.close(false);
        // close(false) 会清空 gameLayer，这里从 showGuide 传入的待用值恢复，供竖屏引导隐藏使用
        if (this.pendingGameLayer && this.pendingGameLayer.isValid) this.gameLayer = this.pendingGameLayer;
        this.pendingGameLayer = null;
        this.mode = mode;
        if (mode === 'guide') this.guidePageIndex = pageOrChapter;
        else this.curChapter = this.cfg.chapters[pageOrChapter] || this.cfg.chapters[0];

        // 竖屏全屏引导：原生 VideoPlayer 沉到 Cocos 画布下方，必须临时隐藏游戏层、
        // 并把 2D 相机背景设为透明，视频才能透出；HUD 作为普通 UI 浮在视频之上。
        if (this.verticalIntro && mode === 'guide') {
            if (this.gameLayer && this.gameLayer.isValid) this.gameLayer.active = false;
            const canvas = this.node && this.node.parent;
            if (canvas) {
                for (const c of canvas.getComponentsInChildren(Camera)) {
                    if (c && c.isValid && (c.visibility & L) !== 0) { this.cam2d = c; break; }
                }
            }
            if (this.cam2d && this.cam2d.clearColor) {
                this.savedCamColor = this.cam2d.clearColor.clone();
                this.cam2d.clearColor = new Color(0, 0, 0, 0);
            }
        }

        const vs = viewSize();
        this.root = this.mk('DramaRoot', this.node, 0, 0, vs.width, vs.height);
        // 注意：此处不能画不透明底，否则会挡住沉在底层的原生视频画面。
        this.animateIn(this.root);
        this.buildVideo();
        this.buildHud();
        if (mode === 'chapter') this.buildChapterList();
        this.buildRotateHint();
        this.layout();
        view.on('canvas-resize', this.layout, this);
        this.playCurrent();
    }

    /** 关闭播放器 */
    close(fireGuideDone = true): void {
        view.off('canvas-resize', this.layout, this);
        if (this.loadTimer) { this.unschedule(this.loadTimer); this.loadTimer = null; }
        if (this.vp) {
            this.vp.stop();
            // Cocos 3.8 Node 无 offAll()，用 removeAllListeners 清理事件
            if (typeof (this.vp.node as any).removeAllListeners === 'function') {
                (this.vp.node as any).removeAllListeners();
            }
            this.vp = null;
        }
        this.exitBigScreenDom();
        // 恢复被临时隐藏的游戏层与相机背景
        if (this.cam2d && this.cam2d.isValid && this.savedCamColor) {
            this.cam2d.clearColor = this.savedCamColor;
        }
        this.cam2d = null; this.savedCamColor = null;
        if (this.gameLayer && this.gameLayer.isValid) this.gameLayer.active = true;
        this.gameLayer = null;
        if (this.root && this.root.isValid) this.root.destroy();
        this.root = null; this.videoNode = null; this.progressG = null;
        this.chapterRoot = null; this.rotateHint = null;
        this.vTopBar = null; this.vBottomBar = null; this.progressLabel = null; this.vEnterBtn = null; this.playBtnNode = null;
        this.playing = false;
        if (this.mode === 'guide' && fireGuideDone && this.onGuideDone) {
            const cb = this.onGuideDone; this.onGuideDone = null; cb();
        }
    }

    onDestroy() { this.close(false); if (DramaPlayer._inst === this) DramaPlayer._inst = null; }

    /** 根据屏幕尺寸重排（竖屏开场全屏铺满；其余横屏大屏/竖版 letterbox） */
    private layout(): void {
        if (!this.root || !this.root.isValid) return;
        const s = viewSize();
        const w = s.width, h = s.height;
        this.root.getComponent(UITransform).setContentSize(new Size(w, h));
        const landscape = w > h;

        // 竖屏全屏短剧开场：视频铺满画布，HUD 顶部/底部贴边
        if (this.verticalIntro && this.mode === 'guide') {
            if (this.rotateHint) this.rotateHint.active = false;
            if (this.videoNode && this.videoNode.isValid) {
                // COVER 铺满：以高度为基准放大，左右超出屏幕的部分裁切（节点居中）
                const coverW = Math.max(w, h * 9 / 16);
                this.videoNode.getComponent(UITransform).setContentSize(new Size(coverW, h));
                this.videoNode.setPosition(0, 0, 0);
            }
            const hud = this.root.getChildByName('Hud');
            if (hud) {
                hud.setPosition(0, 0, 0);
                hud.getComponent(UITransform).setContentSize(new Size(w, h));
            }
            this.layoutVerticalHud(w, h);
            return;
        }

        if (this.rotateHint) this.rotateHint.active = !landscape && this.bigScreen;
        const vw = landscape ? Math.min(w * 0.86, 1280) : w - 24;
        const vh = vw * 9 / 16;
        const vy = landscape ? 0 : h / 2 - vh / 2 - 90;
        if (this.videoNode && this.videoNode.isValid) {
            this.videoNode.getComponent(UITransform).setContentSize(new Size(vw, vh));
            this.videoNode.setPosition(0, vy, 0);
        }
        if (this.root.getChildByName('Hud')) this.root.getChildByName('Hud').setPosition(0, -h / 2 + 100, 0);
        if (this.chapterRoot && this.chapterRoot.isValid) {
            this.chapterRoot.setPosition(landscape ? -w / 2 + 170 : 0, landscape ? 0 : -h / 2 + 300, 0);
        }
    }

    // ============================================================
    // 播放核心
    // ============================================================

    private playCurrent(): void {
        const url = this.currentVideoUrl();
        this.sources = [url, ...(this.cfg.videoSources.fallback || []).filter(u => u !== url)];
        this.sourceIndex = 0;
        this.watchSec = 0;
        this.lastSubtitle = -1;
        this.applySource(this.sources[0]);
        this.watchChapter();
    }

    private currentVideoUrl(): string {
        if (this.mode === 'guide') {
            const intro = this.cfg.intro;
            if (intro && intro.video) return intro.video;
            const p = this.cfg.guide.pages[this.guidePageIndex];
            return p ? p.video : (this.cfg.videoSources.primary[0] || '');
        }
        return this.curChapter?.video || (this.cfg.videoSources.primary[0] || '');
    }

    /** 相对路径拼到视频静态服务根 + 查询串；绝对路径（http(s)://）原样使用 */
    private resolveUrl(url: string): string {
        if (!url) return url;
        if (/^(https?:)?\/\//.test(url)) return url;              // 已是绝对 URL
        const host = (this.cfg.videoHost || '').replace(/\/+$/, '');
        const q = this.cfg.videoQuery || '';
        const path = url.replace(/^\/+/, '');
        // An empty host keeps the URL relative to the deployed Web origin;
        // native builds can continue to use their packaged video resources.
        return (host ? host + '/' : '') + path + q;
    }

    /** 从 url 推断本地打包资源路径（videos/epNN.mp4 -> resources/videos/epNN） */
    private localClipPath(url: string): string {
        const m = /(?:^|\/)videos\/(ep\d+)\.mp4/i.exec(url || '');
        return m ? 'videos/' + m[1] : '';
    }

    private applySource(url: string): void {
        if (!this.vp || !url) return;
        // 切源必须先 stop，否则原生 VideoPlayer 可能继续缓冲旧地址不重新加载
        try { this.vp.stop(); } catch (e) {}
        if (this.loadTimer) { this.unschedule(this.loadTimer); this.loadTimer = null; }
        this.setStatus('加载中…');
        this.buildSubtitles();

        // 引导开场：优先播放 App 包内的本地视频（sanguozhi 原版素材），避免公网限速黑屏
        const localPath = (this.mode === 'guide') ? this.localClipPath(url) : '';
        if (localPath) {
            resources.load(localPath, VideoClip, (err, clip) => {
                if (err || !clip || !this.vp || !this.vp.isValid) {
                    // 本地资源缺失时回退到远程
                    this.applyRemote(url);
                    return;
                }
                this.vp.resourceType = VideoPlayer.ResourceType.LOCAL;
                this.vp.clip = clip;
                this.vp.loop = false;
                this.vp.play();
                this.setStatus('播放中');
            });
            return;
        }
        this.applyRemote(url);
    }

    /** 远程 URL 播放（章节 / 本地资源缺失回退） */
    private applyRemote(url: string): void {
        if (!this.vp || !url) return;
        const fullUrl = this.resolveUrl(url);
        try { this.vp.stop(); } catch (e) {}
        this.vp.resourceType = VideoPlayer.ResourceType.REMOTE;
        this.vp.remoteURL = fullUrl;
        this.vp.loop = false;
        this.vp.play();
        this.setStatus('加载中…');
        // 慢源兜底：若 LOAD_TIMEOUT 秒仍未进入 PLAYING（如公网暂存源限速），自动切下一个备源
        if (this.loadTimer) { this.unschedule(this.loadTimer); this.loadTimer = null; }
        const idx = this.sourceIndex;
        this.loadTimer = () => {
            if (this.playing || this.sourceIndex !== idx) return;
            this.setStatus('源加载缓慢，切换备源…');
            this.onVideoError();
        };
        this.scheduleOnce(this.loadTimer, DramaPlayer.LOAD_TIMEOUT);
    }

    /** 播放出错：切下一个备源 */
    private onVideoError(): void {
        this.sourceIndex++;
        if (this.sourceIndex < this.sources.length) {
            this.setStatus(`源异常，切换备源 ${this.sourceIndex}/${this.sources.length - 1}`);
            this.applySource(this.sources[this.sourceIndex]);
        } else {
            this.setStatus('视频源不可用，可稍后重试或查看章节文字');
            if (this.mode === 'guide') {
                this.fireReady();       // 异常兜底放行
                this.showGuideEnter();  // 仍显示进入按钮，避免卡在引导层
            }
        }
    }

    private onCompleted(): void {
        this.playing = false;
        this.setStatus('播放完成');
        if (this.mode === 'guide') {
            // 引导：视频播完不自动跳转，也不自动进入；仅在最后一页播完后显示「进入」按钮，由玩家点击进入
            const pages = this.cfg.guide.pages || [];
            if (!this.cfg.intro && this.guidePageIndex + 1 < pages.length) {
                this.guidePageIndex++;
                this.syncGuideText();
                this.playCurrent();
                return;
            }
            this.showGuideEnter();
            return;
        }
        this.finishChapter();
        this.playNextContinuous();
    }

    /** 引导视频播放完成：显示「进入战役战场」按钮（竖屏），横屏提示点击进入；不自动关闭 */
    private showGuideEnter(): void {
        if (this.vEnterBtn && this.vEnterBtn.isValid) {
            this.vEnterBtn.active = true;
            this.setStatus('播放完成，点击进入战役战场');
            return;
        }
        // 横屏 HUD 的 Play 按钮本身就是「进入战场」，播完后才显示
        if (this.playBtnNode && this.playBtnNode.isValid) this.playBtnNode.active = true;
        this.setStatus('播放完成，点击进入战场');
    }

    /** 连续播放：本集结束自动播下一集（同一章节内） */
    private playNextContinuous(): void {
        if (!this.continuous || this.mode !== 'chapter' || !this.curChapter) return;
        const list = this.visibleChapters();
        const i = list.findIndex(c => c.dramaId === this.curChapter.dramaId);
        if (i < 0 || i + 1 >= list.length) { this.setStatus('本章已播完'); return; }
        this.curChapter = list[i + 1];
        this.syncChapterTitle();
        this.highlightChapterRow();
        this.playCurrent();
        this.setStatus(`连续播放：第 ${i + 2}/${list.length} 集`);
    }

    update(dt: number): void {
        // 竖屏引导期间每帧强制隐藏游戏层 + 相机透明，兜底异步构建/其他逻辑重新激活游戏层
        // （主界面是 loadSprites().then 异步构建的，open() 里的单次隐藏会因竞态失效）
        if (this.mode === 'guide' && this.verticalIntro) {
            if (this.gameLayer && this.gameLayer.isValid && this.gameLayer.active) this.gameLayer.active = false;
            // 相机兜底查找（open 时相机可能尚未就绪）
            if (!this.cam2d || !this.cam2d.isValid) {
                const canvas = this.node && this.node.parent;
                if (canvas) for (const c of canvas.getComponentsInChildren(Camera)) {
                    if (c && c.isValid && (c.visibility & L) !== 0) { this.cam2d = c; break; }
                }
            }
            if (this.cam2d && this.cam2d.isValid && this.cam2d.clearColor && this.cam2d.clearColor.a !== 0) {
                if (!this.savedCamColor) this.savedCamColor = this.cam2d.clearColor.clone();
                this.cam2d.clearColor = new Color(0, 0, 0, 0);
            }
            // 短剧层保持最顶，避免异步构建的新节点盖住跳过按钮/HUD
            const canvas = this.node && this.node.parent;
            if (canvas && this.node.isValid && this.node.getSiblingIndex() !== canvas.children.length - 1) {
                this.node.setSiblingIndex(canvas.children.length - 1);
            }
        }
        if (!this.playing || !this.vp) return;
        // 累计观看时长（服务端 80% 校验使用）
        this.watchSec += dt;
        // 进度条
        const dur = this.vp.duration || (this.mode === 'chapter' ? this.curChapter?.duration : 0) || 1;
        const t = this.vp.currentTime || 0;
        this.drawProgress(Math.min(1, t / dur));
        if (this.progressLabel) {
            const fmt = (sec: number) =>
                `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
            this.progressLabel.string = `${fmt(t)} / ${fmt(dur)}`;
        }
        // 字幕轮播
        if (this.subtitles.length) {
            let idx = 0;
            for (let i = 0; i < this.subtitles.length; i++) if (t >= this.subtitles[i].at) idx = i;
            if (idx !== this.lastSubtitle) {
                this.lastSubtitle = idx;
                if (this.subtitleLabel) this.subtitleLabel.string = this.subtitles[idx].text;
            }
        }
    }

    private buildSubtitles(): void {
        this.subtitles = [];
        if (this.mode === 'guide') {
            const intro = this.cfg.intro;
            if (intro && intro.subtitle) this.subtitles.push({ at: 0, text: intro.subtitle });
            else {
                const p = this.cfg.guide.pages[this.guidePageIndex];
                if (p) this.subtitles.push({ at: 0, text: p.subtitle });
            }
        } else if (this.curChapter) {
            const lines = this.curChapter.lines || [];
            const dur = this.curChapter.duration || 10;
            lines.forEach((line, i) => this.subtitles.push({ at: i * dur / Math.max(1, lines.length), text: line }));
        }
        if (this.subtitleLabel) this.subtitleLabel.string = this.subtitles[0]?.text || '';
    }

    // ============================================================
    // 引导流程
    // ============================================================

    private nextGuidePage(): void {
        const pages = this.cfg.guide.pages || [];
        if (this.guidePageIndex + 1 >= pages.length) { this.close(true); return; }
        this.guidePageIndex++;
        this.syncGuideText();
        this.playCurrent();
    }

    private skipGuide(): void {
        if (this.mode === 'guide') this.close(true);
    }

    private syncGuideText(): void {
        const intro = this.cfg.intro;
        if (intro) {
            if (this.titleLabel) this.titleLabel.string = `${intro.label || 'PROLOGUE'}  ${intro.title || ''}`;
            if (this.statusLabel) {
                // 竖屏开场字幕单独显示，这里放操作提示，避免两行重复文案
                const hint = this.verticalIntro
                    ? (this.cfg.guide.pages[this.guidePageIndex]?.hint || '')
                    : (intro.subtitle || '');
                this.statusLabel.string = hint;
            }
            return;
        }
        const p = this.cfg.guide.pages[this.guidePageIndex];
        if (!p) return;
        if (this.titleLabel) this.titleLabel.string = `${p.title}  (${this.guidePageIndex + 1}/${this.cfg.guide.pages.length})`;
        if (this.statusLabel) this.statusLabel.string = p.hint;
    }

    // ============================================================
    // 章节 + 服务端协议
    // ============================================================

    private finishChapter(): void {
        if (!this.curChapter) return;
        const dur = this.curChapter.duration || 1;
        // 观看不足 80% 不给奖（与服务端 drama.finish 校验一致）
        if (this.watchSec < dur * 0.8) {
            this.setStatus(`观看时长不足（${this.watchSec.toFixed(0)}/${dur}s），完整观看可领奖`);
            return;
        }
        this.setStatus('领取奖励中…');
        this.send('drama.finish', { dramaId: this.curChapter.dramaId, watchDuration: Math.round(this.watchSec) })
            .then(rsp => {
                if (rsp && rsp.code === 0) {
                    const next = rsp.msg?.nextDramaId;
                    this.setStatus(next > 0 ? `领奖成功！下一集 ID ${next}` : '领奖成功！');
                } else {
                    this.setStatus('本地完成（未连服，奖励将在联网后同步）');
                }
            })
            .catch(() => this.setStatus('本地完成（离线演示）'));
    }

    /** 进入章节时通知服务端并取其权威视频地址（失败则用本地配置） */
    private watchChapter(): void {
        if (this.mode !== 'chapter' || !this.curChapter) return;
        this.send('drama.watch', { dramaId: this.curChapter.dramaId }).then(rsp => {
            if (rsp && rsp.code === 0 && rsp.msg?.videoUrl) {
                // 服务端地址优先
                this.sources[0] = rsp.msg.videoUrl;
                if (this.sourceIndex === 0) this.applySource(this.sources[0]);
            }
        }).catch(() => {});
    }

    private send(name: string, msg: any): Promise<any> {
        return new Promise(resolve => {
            let settled = false;
            const done = (v: any) => { if (!settled) { settled = true; resolve(v); } };
            try {
                NetManager.getInstance().send({ name, msg }).then(done).catch(() => done(null));
            } catch (e) { done(null); }
            setTimeout(() => done(null), 3000); // 离线超时兜底
        });
    }

    // ============================================================
    // 大屏播放
    // ============================================================

    private toggleBigScreen(): void {
        this.bigScreen = !this.bigScreen;
        if (this.bigScreen) {
            this.setStatus('大屏模式：横屏观看体验更佳');
            this.enterBigScreenDom();
        } else {
            this.setStatus('已退出大屏模式');
            this.exitBigScreenDom();
        }
        this.layout();
    }

    /** 显式设置大屏开关（默认引导进入时用） */
    setBigScreen(on: boolean): void {
        if (this.bigScreen === on) return;
        this.bigScreen = on;
        if (on) {
            this.setStatus('大屏模式：横屏观看体验更佳');
            this.enterBigScreenDom();
        } else {
            this.setStatus('已退出大屏模式');
            this.exitBigScreenDom();
        }
        this.layout();
    }

    /** Web：对 video 的容器（游戏根）请求全屏，保留 Cocos 自绘 UI；Android 走原生层 */
    private enterBigScreenDom(): void {
        if (!sys.isBrowser || typeof document === 'undefined') return;
        const el = this.vp?.nativeVideo as HTMLVideoElement;
        // 优先全屏游戏容器，避免原生 video 全屏把自定义 HUD/字幕盖掉
        const host = (el && el.parentElement)
            || document.getElementById('GameCanvas')
            || document.querySelector('.cocos-game-container');
        const target = (host && (host as HTMLElement).requestFullscreen && host !== el)
            ? host : el;
        if (target && (target as HTMLElement).requestFullscreen) {
            try {
                const r = (target as HTMLElement).requestFullscreen();
                if (r && typeof (r as Promise<void>).catch === 'function') (r as Promise<void>).catch(() => {});
            } catch (e) {}
        }
    }
    private exitBigScreenDom(): void {
        if (!sys.isBrowser || typeof document === 'undefined') return;
        try { if (document.fullscreenElement) document.exitFullscreen(); } catch (e) {}
    }

    // ============================================================
    // UI 构建（与 RokMain 同风格，程序化绘制）
    // ============================================================

    private buildVideo(): void {
        const vs = viewSize();
        // 竖屏开场：按高度 COVER 铺满（9:16 素材在更瘦长屏幕上左右裁切），保持 keepAspectRatio=true
        // 才能让 Cocos 的 HUD（跳过/字幕）正常浮在视频之上；keepAspectRatio=false 会让原生视频盖住 HUD
        const coverW = Math.max(vs.width, vs.height * 9 / 16);
        this.videoNode = this.mk('Video', this.root, 0, 0, coverW, vs.height);
        const vert = this.verticalIntro && this.mode === 'guide';
        if (!vert) this.rect(this.videoNode, '#000000', 255);
        this.vp = this.videoNode.addComponent(VideoPlayer);
        this.vp.resourceType = VideoPlayer.ResourceType.REMOTE;
        // 原生平台视频是独立 View：竖屏全屏引导时沉到画布下方（画布已透明），
        // 这样 Cocos 的 HUD（右上角跳过 / 字幕 / 进入按钮）才能正常盖在视频之上。
        // 非全屏章节播放仍保持视频在上层，维持既有行为。
        this.vp.stayOnBottom = this.verticalIntro && this.mode === 'guide';
        this.vp.node.on(VideoPlayer.EventType.PLAYING, () => {
            this.playing = true; this.setStatus('播放中');
            if (this.loadTimer) { this.unschedule(this.loadTimer); this.loadTimer = null; }
            if (this.mode === 'guide' && this.verticalIntro) this.fireReady();
        }, this);
        this.vp.node.on(VideoPlayer.EventType.PAUSED, () => { this.playing = false; }, this);
        this.vp.node.on(VideoPlayer.EventType.COMPLETED, this.onCompleted, this);
        this.vp.node.on(VideoPlayer.EventType.ERROR, this.onVideoError, this);
    }

    private buildHud(): void {
        // 竖屏全屏开场：极简 HUD（顶部标题+跳过，底部字幕+进入按钮）
        if (this.verticalIntro && this.mode === 'guide') { this.buildVerticalHud(); return; }
        const vs = viewSize();
        const hudW = Math.min(vs.width - 24, 1160);
        const hud = this.mk('Hud', this.root, 0, UiKit.bottom(100), hudW, 200);

        this.titleLabel = this.lab(this.mk('Title', hud, 0, 150, hudW - 160, 40),
            this.mode === 'guide' ? '序章·引导' : (this.curChapter?.title || '短剧'), 22, UITheme.color.gold);
        this.statusLabel = this.lab(this.mk('Status', hud, 0, 112, hudW - 160, 28), '', 14, UITheme.color.sub);

        // 字幕条
        this.rect(this.mk('SubBg', hud, 0, 66, hudW - 120, 46), UITheme.color.panelDeep, 210, 8);
        this.subtitleLabel = this.lab(this.mk('Subtitle', hud, 0, 66, hudW - 140, 42), '', 16, UITheme.color.text);

        // 进度条
        this.progressG = this.mk('Progress', hud, 0, 30, hudW - 120, 8).addComponent(Graphics);

        // 控制按钮
        const playText = this.mode === 'guide' ? (this.cfg.intro?.enterText || '进入战场') : '暂停';
        this.playBtnNode = this.mkBtn(hud, 'Play', -230, -18, 150, 44, playText, () => {
            if (this.mode === 'guide') { this.close(true); return; }   // 开场结束 → 进入聚光引导
            if (!this.vp) return;
            if (this.playing) { this.vp.pause(); if (this.playBtnLabel) this.playBtnLabel.string = '播放'; }
            else { this.vp.play(); if (this.playBtnLabel) this.playBtnLabel.string = '暂停'; }
        });
        // 引导模式：视频播完前不显示进入按钮
        if (this.mode === 'guide' && this.playBtnNode) this.playBtnNode.active = false;
        if (this.mode === 'chapter') this.playBtnLabel = this.lab(hud.getChildByName('Play'), '暂停', 15);

        this.mkBtn(hud, 'Back10', -140, -18, 80, 44, '↞10s', () => { if (this.vp) this.vp.currentTime = Math.max(0, this.vp.currentTime - 10); });
        this.mkBtn(hud, 'Fwd10', -45, -18, 80, 44, '10s↠', () => { if (this.vp) this.vp.currentTime += 10; });
        this.mkBtn(hud, 'Big', 60, -18, 90, 44, '大屏', () => this.toggleBigScreen());
        this.mkBtn(hud, 'Skip', 220, -18, 130, 44, this.mode === 'guide' ? '跳过引导' : '章节列表', () => {
            if (this.mode === 'guide') this.skipGuide();
            else this.buildChapterList(true);
        });
        this.mkBtn(hud, 'Close', 315, 150, 60, 40, '×', () => this.close(true));

        if (this.mode === 'guide') this.syncGuideText();
    }

    /**
     * 竖屏全屏开场 HUD（手机默认，参考 sanguozhi 短视频开场）：
     * 顶部 PROLOGUE 标题 + 右上角「跳过 ›」，底部字幕 + 进度 + 「进入战役战场」按钮。
     * 不显示横屏章节控制（大屏 / 快进 / 关闭）。
     */
    private buildVerticalHud(): void {
        const vs = viewSize();
        const w = vs.width, h = vs.height;
        const hud = this.mk('Hud', this.root, 0, 0, w, h);

        // 顶部：PROLOGUE 标题（左） + 右上角「跳过 ›」
        const top = this.mk('VTop', hud, 0, 0, w, 96);
        this.vTopBar = top;
        const intro = this.cfg.intro;
        this.titleLabel = this.lab(
            this.mk('VTitle', top, -76, 0, Math.max(160, w - 260), 44),
            `${intro?.label || 'PROLOGUE'}  ${intro?.title || ''}`, 18, UITheme.color.gold);
        this.titleLabel.horizontalAlign = Label.HorizontalAlign.LEFT;
        // 跳过固定在右上角（UiKit.right：距右边缘留白）
        this.mkBtn(top, 'VSkip', UiKit.right(78), 0, 116, 44, '跳过 ›', () => this.skipGuide());

        // 底部：字幕 / 提示 / 文字进度 / 主按钮
        const bottom = this.mk('VBottom', hud, 0, 0, w, 300);
        this.vBottomBar = bottom;
        this.rect(this.mk('VSubBg', bottom, 0, 46, Math.max(200, w - 48), 52), UITheme.color.panelDeep, 205, 10);
        this.subtitleLabel = this.lab(
            this.mk('VSubtitle', bottom, 0, 46, Math.max(200, w - 64), 48),
            intro?.subtitle || '', 15, UITheme.color.text);
        this.statusLabel = this.lab(
            this.mk('VStatus', bottom, 0, 4, Math.max(200, w - 48), 28), '', 13, UITheme.color.sub);
        // 文字进度替代 Graphics 进度条：原生平台每帧 clear/fill 会触发 UIModelProxy 断言崩溃
        this.progressLabel = this.lab(
            this.mk('VProgressText', bottom, 0, -30, Math.max(200, w - 48), 24),
            '00:00 / 00:00', 12, UITheme.color.cyan);
        this.vEnterBtn = this.mkBtn(bottom, 'VEnter', 0, -84, Math.min(360, w - 64), 56,
            intro?.enterText || '进入战役战场', () => this.close(true));
        // 首次打开：视频播放结束前不显示进入按钮（播完后在 onCompleted 中显示）
        if (this.vEnterBtn) this.vEnterBtn.active = false;

        this.layoutVerticalHud(w, h);
        this.syncGuideText();
    }

    /** 竖屏 HUD 顶部/底部贴边（自适应安全区） */
    private layoutVerticalHud(w: number, h: number): void {
        const topInset = Math.max(58, Math.min(120, h * 0.07));
        const bottomInset = Math.max(52, Math.min(110, h * 0.06));
        if (this.vTopBar && this.vTopBar.isValid) {
            this.vTopBar.setPosition(0, UiKit.top(topInset) - 48, 0);
        }
        if (this.vBottomBar && this.vBottomBar.isValid) {
            this.vBottomBar.setPosition(0, UiKit.bottom(bottomInset) + 150, 0);
        }
    }

    /** 当前筛选下的剧集列表 */
    private visibleChapters(): DramaChapterCfg[] {
        const all = this.cfg.chapters || [];
        if (!this.chapterFilter) return all;
        return all.filter(c => (c.chapter || 1) === this.chapterFilter);
    }

    private buildChapterList(force = false): void {
        if (this.mode !== 'chapter') return;
        if (this.chapterRoot && this.chapterRoot.isValid) {
            this.chapterRoot.active = force ? !this.chapterRoot.active : true;
            return;
        }
        const s = viewSize();
        const panelH = Math.min(s.height - 260, 900);
        this.chapterRoot = this.mk('Chapters', this.root, 0, 0, 340, panelH);
        this.rect(this.chapterRoot, '#101C2A', 246, 12);

        this.lab(this.mk('CTitle', this.chapterRoot, 0, panelH / 2 - 40, 300, 40), '三国剧场', 20, '#F5C542');

        // 章节页签（chaptersMeta）
        const metas = this.cfg.chaptersMeta || [];
        this.tabNodes = [];
        const tabY = panelH / 2 - 88;
        const tabW = metas.length ? Math.min(84, 320 / metas.length) : 84;
        metas.forEach((m, i) => {
            const x = -160 + tabW / 2 + i * (tabW + 4);
            const tb = this.mk('Tab' + i, this.chapterRoot, x, tabY, tabW, 40);
            this.rect(tb, (this.chapterFilter === m.id) ? '#2E6FD8' : '#22344A', 250, 8);
            this.lab(tb, '第' + '一二三四五六'[m.id - 1] + '章', 13, '#FFFFFF');
            this.btn(tb, () => { this.chapterFilter = m.id; this.rebuildChapterRows(); });
            this.tabNodes.push(tb);
        });

        this.rebuildChapterRows();
        this.layout();
    }

    /** 重绘剧集行（切换章节页签时） */
    private rebuildChapterRows(): void {
        if (!this.chapterRoot || !this.chapterRoot.isValid) return;
        // 清掉旧行
        this.chapterRoot.children.slice().forEach(c => {
            if (c.name.startsWith('C') && c.name !== 'CTitle') c.destroy();
        });
        // 页签高亮
        this.tabNodes.forEach((tb, i) => {
            const meta = (this.cfg.chaptersMeta || [])[i];
            if (meta) this.rect(tb, (this.chapterFilter === meta.id) ? '#2E6FD8' : '#22344A', 250, 8);
        });

        const list = this.visibleChapters();
        const panelH = this.chapterRoot.getComponent(UITransform).height;
        const top = panelH / 2 - 150;
        const rowH = Math.max(48, Math.min(78, (panelH - 220) / Math.max(1, list.length)));
        list.forEach((c, i) => {
            const y = top - i * (rowH + 6);
            if (y < -panelH / 2 + 30) return;
            const row = this.mk('C' + i, this.chapterRoot, 0, y, 310, rowH);
            const sel = c.dramaId === this.curChapter?.dramaId;
            this.rect(row, sel ? '#2E6FD8' : '#22344A', 250, 8);
            this.lab(this.mk('CN' + i, row, 0, rowH > 60 ? 14 : 6, 290, 26), `EP${String(c.dramaId).padStart(2, '0')}  ${c.title}`, 14, '#FFFFFF');
            this.lab(this.mk('CD' + i, row, 0, rowH > 60 ? -16 : -14, 290, 22),
                `时长 ${c.duration}s · ${(c.lines && c.lines[0]) || ''}`, 11, '#9FC3D6');
            this.btn(row, () => {
                this.curChapter = c;
                this.syncChapterTitle();
                this.highlightChapterRow();
                this.playCurrent();
            });
        });
        this.chapterRoot.getChildByName('CList')?.destroy();
        const cl = this.mk('CList', this.chapterRoot, 0, -panelH / 2 + 26, 300, 26);
        this.rect(cl, '#1A2C40', 220, 6);
        this.lab(cl, `${list.length} 集 · 连续播放 ${this.continuous ? '开' : '关'}（点击切换）`, 11, '#7FDBFF');
        this.btn(cl, () => { this.continuous = !this.continuous; this.rebuildChapterRows(); });
    }

    private highlightChapterRow(): void {
        this.rebuildChapterRows();
    }

    private syncChapterTitle(): void {
        const c = this.curChapter;
        if (this.titleLabel) {
            const meta = (this.cfg.chaptersMeta || []).find(m => m.id === (c?.chapter || 1));
            this.titleLabel.string = c ? `${meta ? meta.name + ' · ' : ''}第${c.dramaId}集 ${c.title}` : '短剧';
        }
    }

    private buildRotateHint(): void {
        this.rotateHint = this.mk('RotateHint', this.root, 0, 200, 560, 260);
        this.rect(this.rotateHint, '#0A141C', 235, 14);
        this.lab(this.mk('RT', this.rotateHint, 0, 40, 520, 44), '请横屏观看大屏模式', 22, '#F5C542');
        this.lab(this.mk('RS', this.rotateHint, 0, -20, 520, 36), '旋转设备或点击「大屏」退出全屏', 15, '#9FC3D6');
        this.rotateHint.active = false;
    }

    private setStatus(s: string): void { if (this.statusLabel && this.statusLabel.isValid) this.statusLabel.string = s; }

    private drawProgress(pct: number): void {
        if (!this.progressG || !this.progressG.isValid) return;
        const g = this.progressG; g.clear();
        g.fillColor = new Color().fromHEX('#22344A'); g.rect(-300, -4, 600, 8); g.fill();
        g.fillColor = new Color().fromHEX('#F5C542'); g.rect(-300, -4, 600 * Math.max(0, Math.min(1, pct)), 8); g.fill();
    }

    // ---------- 绘制助手（统一委托 UiKit，风格与全局一致） ----------
    private mk(name: string, parent: Node, x: number, y: number, w: number, h: number): Node {
        return UiKit.node(name, parent, x, y, w, h);
    }
    private rect(n: Node, hex: string, alpha = 255, radius = 0): Graphics {
        return UiKit.rect(n, hex, alpha, radius);
    }
    private lab(n: Node, text: string, fs: number, color = UITheme.color.text): Label {
        return UiKit.label(n, text, fs, color);
    }
    private mkBtn(parent: Node, name: string, x: number, y: number, w: number, h: number, text: string, cb: Function): Node {
        return UiKit.mkButton(parent, name, x, y, w, h, text, cb);
    }
    private btn(n: Node, cb: Function): void {
        UiKit.button(n, cb);
    }
    private animateIn(n: Node): void {
        UiKit.animateIn(n);
    }
}
