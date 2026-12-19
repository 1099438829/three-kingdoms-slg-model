/**
 * Rok3D.ts —— 3D 模型渲染层（polyfork 三国定居点低模，primitive 程序化构建）
 * 为万国觉醒风格 2D 地图补充立体城堡 / NPC / 植物 / 草坪。
 * 使用内置 primitives + utils.MeshUtils.createMesh + ModelComponent 程序化构建低模，
 * 由独立 3D 正交相机渲染到 Layers.Enum.UI_3D 层，与 2D 地图坐标同步。
 * 后续可用 resources.load 加载 polyfork GLB（编辑器导入后）替换 primitive 模型。
 *
 * 坐标映射：地图 2D (x,y) → 3D (x, 0, y)，Y 向上为高度。
 * 3D 相机为正交俯视（等距风格），跟随 2D 地图 camPos/zoom。
 */
import { _decorator, Component, Node, Camera, ModelComponent, Mesh, Material, primitives, utils, Layers, Vec3, Color, Prefab, instantiate, resources, MeshRenderer } from 'cc';
const { ccclass } = _decorator;

const L3D = Layers.Enum.UI_3D; // 3D 层（现有 2D 相机 visibility 已含此层）

// 已导入的 polyfork 三国低模资源。外部 CC0 包未找到同等三国题材资产，统一沿用这一套写实低模。
const MODEL_MAP: Record<string, string> = {
    castle: 'governor-s-audience-hall-a4d777',
    wall: 'city-wall-run-1f4c31',
    tower: 'wall-corner-tower-524c61',
    npc: 'spear-soldier-dcfb4b',
    tree: 'village-elm-310fe2',
    bamboo: 'bamboo-grove-clump-7c747d',
    field: 'terraced-rice-paddy-tile-abc89a',
    watchtower: 'wall-watchtower-721547',
    siege: 'army-supply-cart-8cc498',
    shrine: 'ancestral-shrine-de7ed2',
    bridge: 'packed-earth-street-tile-dc6251',
    grass: 'stone-flagged-courtyard-tile-529c20',
    pavilion: 'timber-tower-house-494243',
};
const MODEL_ROOT = 'models/three_kingdoms/';

@ccclass('Rok3D')
export default class Rok3D extends Component {
    camNode: Node = null; cam: Camera = null;
    root3d: Node = null;      // 3D 世界根（跟随地图平移/缩放）
    worldW = 24000; worldH = 24000;
    matCache: Record<string, Material> = {};
    meshes: Record<string, Mesh> = {};
    prefabCache: Record<string, Prefab> = {};
    prefabLoading: Record<string, boolean> = {};
    private lastCullCenter = new Vec3();
    private cullRadius = 0;

    /** 初始化：优先复用场景已有的 3D 层（Wait3D 根 / WaitCam 相机），否则新建 */
    init(worldW: number, worldH: number, canvasW = 720, canvasH = 1280) {
        this.worldW = worldW; this.worldH = worldH;
        // 复用游戏已有的 3D 架构：Wait3D（3D 对象容器）+ WaitCam（3D 正交相机）
        const scene = this.node.scene;
        const existingRoot = scene ? scene.getChildByName('Wait3D') : null;
        const existingCam = scene ? scene.getChildByName('WaitCam') : null;
        if (existingRoot) {
            this.root3d = existingRoot;
        } else {
            this.root3d = new Node('Rok3DRoot');
            this.root3d.layer = L3D;
            this.root3d.parent = this.node;
        }
        const existingCamComp = existingCam ? existingCam.getComponent(Camera) : null;
        if (existingCamComp) {
            this.camNode = existingCam;
            this.cam = existingCamComp;
        } else {
            // 新建 3D 正交相机（俯视地图，等距）
            this.camNode = new Node('Rok3DCam');
            this.camNode.layer = L3D;
            this.camNode.parent = this.node;
            this.camNode.setPosition(new Vec3(0, 30000, 0));
            this.cam = this.camNode.addComponent(Camera);
            this.cam.projection = Camera.ProjectionType.ORTHO;
            this.cam.near = 1; this.cam.far = 80000;
            this.cam.visibility = L3D;               // 只渲染 3D 层
            this.cam.priority = -1;                   // 先于 2D 相机渲染：3D 永远在 2D 地图与 HUD 之下
            this.cam.clearFlags = Camera.ClearFlag.SOLID_COLOR; // 负责清屏：草地绿底
            this.cam.clearColor = new Color(125, 184, 90, 255);
            this.camNode.lookAt(new Vec3(0, 0, 0));
        }
        // 无论复用还是新建：3D 相机先渲染（priority -1）并负责清屏，2D 地图与 HUD 后叠加
        if (this.cam) {
            this.cam.priority = -1;
            this.cam.clearFlags = Camera.ClearFlag.SOLID_COLOR;
            this.cam.clearColor = new Color(125, 184, 90, 255);
            this.cam.visibility = L3D;
        }
        // 初始相机对准地图中心
        this.syncCam(12000, 12000, 0.1, canvasW, canvasH);
    }

    /** 同步 3D 相机与 2D 地图（拖动/缩放）
     * @param screenOffsetY 地图整体下移的屏幕像素（给顶部吸顶栏让位），需与 2D mapView/screenToWorld 同步
     */
    syncCam(camPosX: number, camPosY: number, zoom: number, canvasW = 720, canvasH = 1280, screenOffsetY = 0) {
        if (!this.camNode) return;
        // 3D 相机俯视：把地图中心对准 camPos，按 zoom 缩放视野
        this.cam.orthoHeight = canvasH / (zoom * 4); // 视野随缩放（zoom 越小看越大）
        // 屏幕 1 像素 = 1/(zoom*2) 世界单位；地图下移 OFFSET → 相机看向更大的 z
        const lookZ = camPosY + screenOffsetY / (zoom * 2);
        this.camNode.setPosition(new Vec3(camPosX, 30000, lookZ));
        this.camNode.lookAt(new Vec3(camPosX, 0, lookZ));
        // 3D 根反向缩放（保持模型世界尺寸稳定）
        this.root3d.setScale(new Vec3(1, 1, 1));
        this.root3d.setPosition(new Vec3(0, 0, 0));
        this.lastCullCenter.set(camPosX, 0, lookZ);
        this.cullRadius = Math.max(canvasW, canvasH) / Math.max(zoom * 2, 0.01) * 1.35;
        this.updateVisibility();
    }

    /**
     * GLB 异步替换 primitive 占位模型。占位模型先显示，资源加载完成后原子替换，
     * 因此慢设备或资源缺失不会阻塞地图启动。
     */
    private loadPrefabInto(kind: string, holder: Node, scale: number, faction = 'blue'): void {
        const assetName = MODEL_MAP[kind];
        if (!assetName || !holder || !holder.isValid) return;
        const path = MODEL_ROOT + assetName;
        const apply = (prefab: Prefab) => {
            if (!holder || !holder.isValid || !prefab) return;
            // 保留 holder 的世界坐标，替换其 primitive 子节点。
            holder.children.slice().forEach(child => child.destroy());
            const model = instantiate(prefab);
            model.name = 'GLB_' + assetName;
            model.layer = L3D;
            model.parent = holder;
            model.setScale(new Vec3(scale, scale, scale));
            // polyfork 资源以 XZ 地面为基准；军队朝向由外层行军节点控制。
            if (faction === 'red') model.setScale(new Vec3(-scale, scale, scale));
        };
        const cached = this.prefabCache[path];
        if (cached) { apply(cached); return; }
        if (this.prefabLoading[path]) return;
        this.prefabLoading[path] = true;
        resources.load(path, Prefab, (err, prefab) => {
            this.prefabLoading[path] = false;
            if (err || !prefab) {
                console.warn('[Rok3D] GLB load failed, keep primitive fallback:', path, err);
                return;
            }
            this.prefabCache[path] = prefab;
            apply(prefab);
        });
    }

    /** 只停用远离当前正交相机的模型，避免地图装饰持续参与渲染。 */
    updateVisibility(): void {
        if (!this.root3d || !this.cullRadius) return;
        const r2 = this.cullRadius * this.cullRadius;
        for (const n of this.root3d.children) {
            if (!n.isValid || n === this.camNode) continue;
            const p = n.position;
            n.active = (p.x - this.lastCullCenter.x) ** 2 + (p.z - this.lastCullCenter.z) ** 2 <= r2;
        }
    }

    /** 更新运行中模型的位置并触发轻量视野裁剪。 */
    setWorldPosition(node: Node, x: number, z: number): void {
        if (!node || !node.isValid) return;
        node.setPosition(new Vec3(x, node.position.y, z));
        this.updateVisibility();
    }

    /** 统一资源管线的占位模型入口。 */
    private tryReplaceWithPrefab(kind: string, parent: Node, scale: number, faction: string): void {
        this.loadPrefabInto(kind, parent, scale, faction);
    }

    mat(hex: string): Material {
        if (this.matCache[hex]) return this.matCache[hex];
        const m = new Material();
        m.initialize({ effectName: 'builtin-unlit' });
        m.setProperty('mainColor', new Color().fromHEX(hex));
        this.matCache[hex] = m;
        return m;
    }

    /** 创建 Mesh 缓存 */
    mesh(key: string, geo: any): Mesh {
        if (this.meshes[key]) return this.meshes[key];
        // 关键：createMesh 需要 calculateBounds=true，否则 minPosition/maxPosition
        // 不会从实际顶点数据计算，导致 worldBounds 错误、视锥剔除失败、模型不渲染。
        const m = utils.MeshUtils.createMesh(geo, null, { calculateBounds: true });
        this.meshes[key] = m;
        return m;
    }

    /** 在 3D 世界放置一个 primitive 模型（box/cylinder/sphere/cone/plane），返回节点 */
    placePrim(kind: 'box'|'cylinder'|'sphere'|'cone'|'plane', w: number, h: number, d: number,
               x: number, y: number, z: number, hex: string, parent?: Node): Node {
        const n = new Node(kind + '_' + Math.random().toString(36).slice(2, 7));
        n.layer = L3D;
        n.parent = parent || this.root3d;
        let geo: any;
        if (kind === 'box') geo = primitives.box({ width: w, height: h, length: d });
        else if (kind === 'cylinder') geo = primitives.cylinder(w / 2, w / 2, h);
        else if (kind === 'sphere') geo = primitives.sphere(w / 2);
        else if (kind === 'cone') geo = primitives.cone(w / 2, h);
        else geo = primitives.plane({ width: w, length: d, widthSegments: 1, lengthSegments: 1 });
        const mr = n.addComponent(ModelComponent);
        mr.mesh = this.mesh(kind + '_' + w + '_' + h + '_' + d + '_' + hex, geo);
        mr.material = this.mat(hex);
        n.setPosition(new Vec3(x, y, z));
        return n;
    }

    /**
     * 放置一个组合模型（城堡/树/NPC/草坪），由多个 primitive 拼装。
     * mapX/mapY 为世界地图坐标；base 为地面高度。
     */
    placeModel(kind: string, mapX: number, mapY: number, scale = 1, faction = 'blue') {
        const parent = new Node('M3D_' + kind + '_' + mapX.toFixed(0) + '_' + mapY.toFixed(0));
        parent.layer = L3D;
        parent.parent = this.root3d;
        parent.setPosition(new Vec3(mapX, 0, mapY));
        parent.setScale(new Vec3(scale, scale, scale));
        const blue = faction === 'blue';
        switch (kind) {
            case 'castle': { // 主城/议事厅：基座 + 中央主楼 + 四角塔 + 旗杆
                this.placePrim('box', 900, 60, 900, 0, 30, 0, '#8a7a5c', parent);          // 基座
                this.placePrim('box', 500, 260, 500, 0, 190, 0, '#9a8a6a', parent);          // 主楼
                this.placePrim('cone', 520, 220, 520, 0, 430, 0, '#6a4a2a', parent);         // 主顶
                this.placePrim('cylinder', 70, 260, 70, 0, 520, 0, '#e8b84a', parent);       // 旗杆
                this.placePrim('box', 160, 120, 8, 0, 560, 0, blue ? '#3AA6FF' : '#C43A2A', parent); // 旗帜
                for (const [dx, dz] of [[-330,-330],[330,-330],[-330,330],[330,330]]) {
                    this.placePrim('cylinder', 140, 420, 140, dx, 210, dz, '#7a6a4c', parent); // 角楼
                    this.placePrim('cone', 150, 140, 150, dx, 490, dz, '#5a4a2a', parent);      // 角顶
                }
                break;
            }
            case 'wall': { // 城墙段
                this.placePrim('box', 1600, 220, 160, 0, 110, 0, '#8a7a5c', parent);
                this.placePrim('box', 1600, 60, 220, 0, 250, 0, '#6a5a3c', parent);
                break;
            }
            case 'tower': { // 瞭望塔/角楼
                this.placePrim('cylinder', 180, 500, 180, 0, 250, 0, '#8a7a5c', parent);
                this.placePrim('cone', 200, 180, 200, 0, 590, 0, '#5a4a2a', parent);
                break;
            }
            case 'npc': { // NPC/士兵：身体 + 头 + 腿
                this.placePrim('box', 70, 110, 50, 0, 95, 0, '#4A6FA5', parent);   // 身体
                this.placePrim('sphere', 60, 60, 60, 0, 190, 0, '#E8C9A0', parent); // 头
                this.placePrim('box', 24, 60, 24, -20, 25, 0, '#3a3a3a', parent);   // 左腿
                this.placePrim('box', 24, 60, 24, 20, 25, 0, '#3a3a3a', parent);    // 右腿
                this.placePrim('box', 20, 130, 6, 30, 140, 0, '#8a6a2a', parent);   // 长矛
                break;
            }
            case 'tree': { // 树：树干 + 树冠
                this.placePrim('cylinder', 36, 160, 36, 0, 80, 0, '#6a4a2a', parent);   // 树干
                this.placePrim('sphere', 150, 150, 150, 0, 240, 0, '#4a8a3c', parent);   // 树冠
                this.placePrim('cone', 130, 120, 130, 0, 330, 0, '#5a9a4c', parent);     // 树尖
                break;
            }
            case 'bamboo': { // 竹林：多根细竹
                for (let i = 0; i < 5; i++) {
                    const dx = (i - 2) * 50, dz = (i % 2) * 40 - 20;
                    this.placePrim('cylinder', 16, 260, 16, dx, 130, dz, '#3a8a3c', parent);
                    this.placePrim('sphere', 90, 90, 90, dx, 280, dz, '#4a9a4c', parent);
                }
                break;
            }
            case 'grass': { // 草坪块
                this.placePrim('box', 400, 20, 400, 0, 10, 0, '#5a9a3c', parent);
                break;
            }
            case 'field': { // 农田/稻田
                this.placePrim('box', 500, 20, 500, 0, 10, 0, '#a08a3c', parent);
                for (let i = -1; i <= 1; i++) {
                    this.placePrim('box', 480, 16, 60, 0, 26, i * 150, '#8a7a2a', parent);
                }
                break;
            }
            case 'flag': { // 联盟旗帜
                this.placePrim('cylinder', 20, 260, 20, 0, 130, 0, '#6a5a3c', parent);
                this.placePrim('box', 120, 70, 6, 70, 230, 0, '#2E6FD8', parent);
                break;
            }
            case 'watchtower': { // 高瞭望塔（战地哨塔）
                this.placePrim('box', 260, 40, 260, 0, 20, 0, '#7a6a4c', parent);          // 基座
                this.placePrim('cylinder', 150, 620, 150, 0, 330, 0, '#9a8a6a', parent);    // 塔身
                this.placePrim('box', 320, 40, 320, 0, 660, 0, '#6a5a3c', parent);          // 瞭望台
                this.placePrim('cone', 360, 160, 360, 0, 760, 0, '#5a4a2a', parent);        // 塔顶
                this.placePrim('box', 90, 60, 6, 60, 800, 0, blue ? '#3AA6FF' : '#C43A2A', parent); // 旗
                break;
            }
            case 'siege': { // 攻城器械：车架 + 抛臂 + 配重 + 轮
                this.placePrim('box', 380, 80, 200, 0, 80, 0, '#6a4a2a', parent);           // 车架
                this.placePrim('box', 60, 480, 60, -120, 300, 0, '#8a6a3c', parent);        // 抛臂
                this.placePrim('box', 160, 160, 160, 140, 380, 0, '#5a3a22', parent);       // 配重
                this.placePrim('cylinder', 120, 30, 120, -120, 60, 100, '#3a2a1a', parent); // 轮1
                this.placePrim('cylinder', 120, 30, 120, -120, 60, -100, '#3a2a1a', parent);// 轮2
                break;
            }
            case 'shrine': { // 圣坛/祭坛：台阶 + 方台 + 光柱
                this.placePrim('box', 420, 30, 420, 0, 15, 0, '#8a8a8a', parent);           // 台阶
                this.placePrim('box', 300, 30, 300, 0, 45, 0, '#a0a0a0', parent);           // 二层
                this.placePrim('box', 160, 140, 160, 0, 130, 0, '#c0c0c0', parent);         // 台体
                this.placePrim('cylinder', 40, 260, 40, 0, 330, 0, blue ? '#7FDBFF' : '#FFB347', parent); // 光柱
                break;
            }
            case 'bridge': { // 木桥
                this.placePrim('box', 600, 30, 160, 0, 40, 0, '#8a6a3c', parent);           // 桥面
                for (const dx of [-240, 0, 240]) {
                    this.placePrim('box', 30, 120, 200, dx, 100, 0, '#6a4a2a', parent);     // 桥墩
                }
                break;
            }
            case 'rock': { // 岩石/山石
                this.placePrim('sphere', 220, 160, 220, 0, 70, 0, '#7a7a72', parent);
                this.placePrim('sphere', 140, 110, 140, 110, 60, 40, '#8a8a80', parent);
                this.placePrim('sphere', 120, 90, 120, -90, 50, -30, '#6a6a62', parent);
                break;
            }
            case 'crystal': { // 晶簇资源点
                this.placePrim('cone', 120, 260, 120, 0, 130, 0, '#7FDBFF', parent);
                this.placePrim('cone', 90, 180, 90, 80, 90, 40, '#5FC8E8', parent);
                this.placePrim('cone', 80, 160, 80, -70, 80, -30, '#9FE8FF', parent);
                break;
            }
            case 'campfire': { // 营地火堆
                this.placePrim('cylinder', 120, 30, 120, 0, 15, 0, '#5a3a22', parent);      // 柴堆
                this.placePrim('cone', 90, 160, 90, 0, 120, 0, '#FF7A2A', parent);          // 火焰
                this.placePrim('cone', 50, 100, 50, 0, 180, 0, '#FFD24A', parent);          // 火心
                break;
            }
            case 'pavilion': { // 凉亭/驿站
                this.placePrim('box', 360, 30, 360, 0, 15, 0, '#9a8a6a', parent);           // 台基
                for (const [dx, dz] of [[-150,-150],[150,-150],[-150,150],[150,150]]) {
                    this.placePrim('cylinder', 30, 260, 30, dx, 145, dz, '#6a4a2a', parent); // 柱
                }
                this.placePrim('cone', 460, 180, 460, 0, 360, 0, '#5a4a2a', parent);        // 亭顶
                break;
            }
        }
        this.tryReplaceWithPrefab(kind, parent, scale, faction);
        return parent;
    }

    /** 便捷：按 polyfork id 放置（GLB 优先，primitive 作为回退） */
    placeById(polyId: string, mapX: number, mapY: number, scale = 1) {
        const kind = this.kindOf(polyId);
        this.placeModel(kind, mapX, mapY, scale);
    }

    /**
     * 加载采集车队（polyfork army-supply-cart 开源 GLB，编辑器导入后由 resources.load 加载）。
     * 返回一个可移动的 holder 节点（立即可用，位置=地图坐标），GLB 异步填充；
     * 若 GLB 未就绪（首次构建资源未导入），回退程序化 primitive 车队，保证采集可见。
     * scale 统一控制车队世界尺寸（GLB 模型单位≈1，故需放大；primitive 直接按世界单位构建）。
     */
    loadCart(mapX: number, mapY: number, scale = 1): Node {
        const holder = new Node('Cart_' + mapX.toFixed(0) + '_' + mapY.toFixed(0));
        holder.layer = L3D;
        holder.parent = this.root3d;
        holder.setPosition(new Vec3(mapX, 0, mapY));
        // 直接用程序化 primitive 车队（与已验证可渲染的 castle primitive 同一管线，保证显示）。
        // 开源 GLB（army-supply-cart-8cc498）已下载并生成 meta 供编辑器导入；
        // 待 GLB 在运行时渲染验证通过后再切回 resources.load 路径。
        this.placeCartPrim(holder, 1.5);
        this.loadPrefabInto('siege', holder, scale * 1.5);
        return holder;
    }

    /** 程序化 primitive 车队兜底（车斗+顶盖+双轮+小旗+辕，参考 army-supply-cart 结构） */
    placeCartPrim(holder: Node, scale = 1) {
        const s = scale;
        this.placePrim('box', 250 * s, 120 * s, 380 * s, 0, 100 * s, 0, '#8a6a3c', holder);       // 车斗
        this.placePrim('box', 300 * s, 50 * s, 420 * s, 0, 205 * s, 0, '#9a7a4c', holder);        // 顶盖
        this.placePrim('cylinder', 110 * s, 30 * s, 110 * s, 135 * s, 60 * s, 0, '#5a3a22', holder); // 右轮
        this.placePrim('cylinder', 110 * s, 30 * s, 110 * s, -135 * s, 60 * s, 0, '#5a3a22', holder);// 左轮
        this.placePrim('cylinder', 18 * s, 200 * s, 18 * s, 0, 320 * s, 170 * s, '#6a5a3c', holder); // 旗杆
        this.placePrim('box', 70 * s, 46 * s, 6 * s, 35 * s, 380 * s, 170 * s, '#2E6FD8', holder);   // 蓝旗
    }

    private kindOf(polyId: string): string {
        if (/audience|city-gate|corner|watchtower|que-pillar|shrine|timber|wine-inn|farmhouse|stable|smithy/.test(polyId)) return 'castle';
        if (/wall|palisade|fence/.test(polyId)) return 'wall';
        if (/signal|drum-tower|beacon|watch-tower|lookout/.test(polyId)) return 'watchtower';
        if (/siege|catapult|trebuchet|ram/.test(polyId)) return 'siege';
        if (/shrine|altar|sanctuary|temple/.test(polyId)) return 'shrine';
        if (/bridge|crossing/.test(polyId)) return 'bridge';
        if (/rock|boulder|mountain|cliff/.test(polyId)) return 'rock';
        if (/crystal|gem|ore|mine/.test(polyId)) return 'crystal';
        if (/campfire|camp|bonfire/.test(polyId)) return 'campfire';
        if (/pavilion|gazebo|station|post/.test(polyId)) return 'pavilion';
        if (/tower/.test(polyId)) return 'tower';
        if (/soldier|crossbow|general|strategist|farmer|horse/.test(polyId)) return 'npc';
        if (/tree|bamboo|pine|willow|elm|mulberry|peach|jujube|scholar/.test(polyId)) return 'tree';
        if (/paddy|field/.test(polyId)) return 'field';
        if (/banner|flag/.test(polyId)) return 'flag';
        if (/tile|street|courtyard/.test(polyId)) return 'grass';
        return 'tree';
    }
}
