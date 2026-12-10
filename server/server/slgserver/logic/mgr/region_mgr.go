package mgr

// ============================================================================
// region_mgr.go —— v2 连续自由沙盘管理
// RegionAt(点定位) / FindPath(NavMesh A*) / March(自由行军) /
// Retarget/Garrison/Retreat/Join / IsConnected(迁城) / Capture(region_capture)
// 红线：无格子；连续坐标插值
// ============================================================================

import (
	"container/heap"
	"encoding/json"
	"math"
	"sync"
	"time"

	"go.uber.org/zap"
	"slgserver/db"
	"slgserver/log"
	"slgserver/server/slgserver/model"
)

type regionMgr struct {
	mutex   sync.RWMutex
	regions map[string]*model.Region
}

var RMgrV2 = &regionMgr{regions: make(map[string]*model.Region)}

// Load 加载区域（含 boundary/neighbors 反序列化）
func (this *regionMgr) Load() {
	list := make([]model.Region, 0)
	if err := db.MasterDB.Table(&model.Region{}).Find(&list); err != nil {
		log.DefaultLog.Warn("region load error", zap.Error(err))
		return
	}
	for i := range list {
		r := &list[i]
		r.Parse()
		this.regions[r.RegionId] = r
	}
}

// Seed 演示区域种子（不规则多边形，无格子）
func (this *regionMgr) Seed() {
	if len(this.regions) > 0 {
		return
	}
	defs := []struct {
		id      string
		terrain string
		pts     []model.Vec2
		nei     []string
	}{
		{"region_home_01", "grass", []model.Vec2{{X: 0, Y: 0}, {X: 60, Y: 8}, {X: 72, Y: 52}, {X: 30, Y: 70}, {X: -8, Y: 44}}, []string{"region_rift_01", "region_gate_01"}},
		{"region_rift_01", "desert", []model.Vec2{{X: 72, Y: 52}, {X: 128, Y: 40}, {X: 150, Y: 86}, {X: 96, Y: 104}, {X: 60, Y: 80}}, []string{"region_home_01", "region_singularity"}},
		{"region_gate_01", "grass", []model.Vec2{{X: 30, Y: 70}, {X: 72, Y: 52}, {X: 96, Y: 104}, {X: 70, Y: 140}, {X: 18, Y: 122}}, []string{"region_home_01", "region_singularity"}},
		{"region_singularity", "oasis", []model.Vec2{{X: 96, Y: 104}, {X: 150, Y: 86}, {X: 176, Y: 132}, {X: 132, Y: 168}, {X: 70, Y: 140}}, []string{"region_rift_01", "region_gate_01"}},
	}
	for _, d := range defs {
		b, _ := json.Marshal(d.pts)
		n, _ := json.Marshal(d.nei)
		cx, cy := centroid(d.pts)
		r := &model.Region{
			RegionId: d.id, Boundary: string(b), CentroidX: cx, CentroidY: cy,
			DimensionLevel: 3, TerrainType: d.terrain, ResourceYield: 100,
			MovementSpeedMod: 1.0, Neighbors: string(n),
		}
		r.Parse()
		db.MasterDB.Table(r).Insert(r)
		this.regions[d.id] = r
	}
}

func centroid(pts []model.Vec2) (float64, float64) {
	var sx, sy float64
	for _, p := range pts {
		sx += p.X
		sy += p.Y
	}
	return sx / float64(len(pts)), sy / float64(len(pts))
}

// RegionAt 连续坐标点定位（ray-casting）
func (this *regionMgr) RegionAt(x, y float64) *model.Region {
	this.mutex.RLock()
	defer this.mutex.RUnlock()
	for _, r := range this.regions {
		if r.Contains(x, y) {
			return r
		}
	}
	return nil
}

func (this *regionMgr) Get(id string) *model.Region {
	this.mutex.RLock()
	defer this.mutex.RUnlock()
	return this.regions[id]
}

// ============================================================================
// NavMesh A*（区域邻接图 + 连续坐标路径；水域不可通行/山地高代价）
// ============================================================================
type pathNode struct {
	id   string
	g, f float64
	idx  int
}
type pq []*pathNode

func (p pq) Len() int            { return len(p) }
func (p pq) Less(i, j int) bool  { return p[i].f < p[j].f }
func (p pq) Swap(i, j int)       { p[i], p[j] = p[j], p[i]; p[i].idx = i; p[j].idx = j }
func (p *pq) Push(x interface{}) { n := x.(*pathNode); n.idx = len(*p); *p = append(*p, n) }
func (p *pq) Pop() interface{}   { old := *p; n := old[len(old)-1]; old[len(old)-1] = nil; *p = old[:len(old)-1]; return n }

func terrainCost(t string) float64 {
	switch t {
	case "water":
		return math.Inf(1)
	case "mountain":
		return 2.5
	default:
		return 1.0
	}
}

// FindPath 区域级 A* → 连续坐标路径点（质心连线，客户端再做局部避让）
func (this *regionMgr) FindPath(fromRegion, toRegion string) []model.Vec2 {
	this.mutex.RLock()
	defer this.mutex.RUnlock()
	start, goal := this.regions[fromRegion], this.regions[toRegion]
	if start == nil || goal == nil {
		return nil
	}
	open := &pq{}
	heap.Init(open)
	gScore := map[string]float64{fromRegion: 0}
	came := map[string]string{}
	h := func(id string) float64 {
		r := this.regions[id]
		return math.Hypot(r.CentroidX-goal.CentroidX, r.CentroidY-goal.CentroidY)
	}
	heap.Push(open, &pathNode{id: fromRegion, g: 0, f: h(fromRegion)})
	closed := map[string]bool{}
	for open.Len() > 0 {
		cur := heap.Pop(open).(*pathNode)
		if cur.id == toRegion {
			break
		}
		if closed[cur.id] {
			continue
		}
		closed[cur.id] = true
		cr := this.regions[cur.id]
		for _, nb := range cr.NeighborArr {
			nr := this.regions[nb]
			if nr == nil || closed[nb] {
				continue
			}
			cost := terrainCost(nr.TerrainType)
			if math.IsInf(cost, 1) {
				continue
			}
			ng := cur.g + math.Hypot(nr.CentroidX-cr.CentroidX, nr.CentroidY-cr.CentroidY)*cost
			if old, ok := gScore[nb]; !ok || ng < old {
				gScore[nb] = ng
				came[nb] = cur.id
				heap.Push(open, &pathNode{id: nb, g: ng, f: ng + h(nb)})
			}
		}
	}
	// 回溯
	ids := []string{toRegion}
	for c := toRegion; c != fromRegion; {
		p, ok := came[c]
		if !ok {
			return nil
		}
		ids = append([]string{p}, ids...)
		c = p
	}
	pts := make([]model.Vec2, 0, len(ids))
	for _, id := range ids {
		r := this.regions[id]
		pts = append(pts, model.Vec2{X: r.CentroidX, Y: r.CentroidY})
	}
	return pts
}

// ============================================================================
// 自由行军（连续插值；途中 retarget/garrison/retreat/join）
// ============================================================================
func (this *regionMgr) March(rid int, armyId int64, from, to model.Vec2) *model.March {
	fr := this.RegionAt(from.X, from.Y)
	tr := this.RegionAt(to.X, to.Y)
	var path []model.Vec2
	if fr != nil && tr != nil {
		path = this.FindPath(fr.RegionId, tr.RegionId)
	}
	if path == nil {
		path = []model.Vec2{from, to}
	}
	// 终点替换为任意目标坐标（非格子中心）
	path[len(path)-1] = to
	pb, _ := json.Marshal(path)
	speed := 1.0
	if tr != nil {
		speed = tr.MovementSpeedMod
		if DRMgrV2.LevelOf(tr.RegionId) == 4 {
			speed *= model.V2March4DMult
		}
	}
	m := &model.March{
		ArmyId: armyId, RId: rid, FromX: from.X, FromY: from.Y, ToX: to.X, ToY: to.Y,
		Path: string(pb), Progress: 0, Speed: speed, State: "moving",
	}
	if tr != nil {
		m.TargetRegionId = tr.RegionId
	}
	db.MasterDB.Table(m).Insert(m)
	m.PathArr = path
	return m
}

func (this *regionMgr) SetState(m *model.March, state string) {
	m.State = state
	db.MasterDB.Table(m).ID(m.Id).Cols("state").Update(m)
}

func (this *regionMgr) Retarget(m *model.March, to model.Vec2) {
	m.ToX, m.ToY = to.X, to.Y
	m.Progress = 0
	m.State = "moving"
	db.MasterDB.Table(m).ID(m.Id).Cols("to_x", "to_y", "progress", "state").Update(m)
}

// PositionAt 连续插值当前位置
func (this *regionMgr) PositionAt(m *model.March) model.Vec2 {
	pts := m.PathArr
	if len(pts) == 0 {
		json.Unmarshal([]byte(m.Path), &pts)
	}
	if len(pts) < 2 {
		return model.Vec2{X: m.ToX, Y: m.ToY}
	}
	// 按弧长插值
	total := 0.0
	segs := make([]float64, len(pts)-1)
	for i := 0; i < len(pts)-1; i++ {
		segs[i] = math.Hypot(pts[i+1].X-pts[i].X, pts[i+1].Y-pts[i].Y)
		total += segs[i]
	}
	d := m.Progress * total
	for i, s := range segs {
		if d <= s {
			t := d / s
			return model.Vec2{X: pts[i].X + (pts[i+1].X-pts[i].X)*t, Y: pts[i].Y + (pts[i+1].Y-pts[i].Y)*t}
		}
		d -= s
	}
	return pts[len(pts)-1]
}

// IsConnected 迁城连通判定（区域邻接 BFS，非格子）
func (this *regionMgr) IsConnected(unionId int, targetRegion string) bool {
	this.mutex.RLock()
	defer this.mutex.RUnlock()
	seen := map[string]bool{}
	queue := []string{}
	for _, r := range this.regions {
		if r.OwnerUnionId == unionId {
			queue = append(queue, r.RegionId)
			seen[r.RegionId] = true
		}
	}
	for len(queue) > 0 {
		cur := queue[0]
		queue = queue[1:]
		if cur == targetRegion {
			return true
		}
		for _, nb := range this.regions[cur].NeighborArr {
			if !seen[nb] {
				seen[nb] = true
				queue = append(queue, nb)
			}
		}
	}
	return false
}

// Capture 占领区域 → region_capture 事件
func (this *regionMgr) Capture(rid, unionId int, regionId string) bool {
	r := this.Get(regionId)
	if r == nil {
		return false
	}
	r.OwnerUnionId = unionId
	db.MasterDB.Table(r).ID(r.RegionId).Cols("owner_union_id").Update(r)
	SMgr.OnEvent(rid, "region_capture", regionId)
	return true
}

// FlankBonus 夹击加成：同目标接敌路数（每多一路+10%，上限+30%）
func (this *regionMgr) FlankBonus(targetRegion string) float64 {
	marches := make([]model.March, 0)
	db.MasterDB.Table(&model.March{}).Where("target_region_id=? and state=?", targetRegion, "moving").Find(&marches)
	n := len(marches)
	if n <= 1 {
		return 0
	}
	b := float64(n-1) * 0.1
	if b > 0.3 {
		b = 0.3
	}
	return b
}

// Tick 行军推进（连续插值）
func (this *regionMgr) Tick(dt float64) {
	marches := make([]model.March, 0)
	db.MasterDB.Table(&model.March{}).Where("state=?", "moving").Find(&marches)
	for i := range marches {
		m := &marches[i]
		m.Progress += dt * m.Speed / 60.0
		if m.Progress >= 1 {
			m.Progress = 1
			m.State = "garrisoned"
		}
		db.MasterDB.Table(m).ID(m.Id).Cols("progress", "state").Update(m)
	}
}

var _ = time.Now
