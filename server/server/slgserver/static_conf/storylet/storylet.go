package storylet

// ============================================================================
// storylet.go —— 故事片段配置加载（贴 slgserver static_conf 风格）
// 放到 server/slgserver/static_conf/storylet/storylet.go
// 配置文件：data/conf/json/storylet/storylet_config.json
// ============================================================================

import (
	"encoding/json"
	"fmt"
	"go.uber.org/zap"
	"io/ioutil"
	"os"
	"path"
	"slgserver/config"
	"slgserver/log"
	"slgserver/server/slgserver/proto"
)

var Storylet storyletConf

type dialogueLine struct {
	Speaker        string  `json:"speaker"`
	Text           string  `json:"text"`
	Emotion        string  `json:"emotion"`
	BubbleDuration float64 `json:"bubble_duration"`
}

type reward struct {
	Energy      int `json:"energy"`
	SpeedupMin  int `json:"speedup_min"`
	GachaTicket int `json:"gacha_ticket"`
	SeasonCoin  int `json:"season_coin"`
}

type s struct {
	StoryletId         int            `json:"storylet_id"`
	SeasonId           int            `json:"season_id"`
	TriggerType        string         `json:"trigger_type"`
	TriggerParam       string         `json:"trigger_param"`
	PrerequisiteStorylet int          `json:"prerequisite_storylet"`
	ChainId            int            `json:"chain_id"`
	ChainStep          int            `json:"chain_step"`
	NpcId              int            `json:"npc_id"`
	DialogueLines      []dialogueLine `json:"dialogue_lines"`
	PerformEvent       string         `json:"perform_event"`
	ObjectiveText      string         `json:"objective_text"`
	ObjectiveAction    string         `json:"objective_action"`
	Reward             reward         `json:"reward"`
	RewardFlavor       string         `json:"reward_flavor"`
	SkipBehavior       string         `json:"skip_behavior"`
	Required           bool           `json:"required"`
	Scope              string         `json:"scope"`
	Repeatable         bool           `json:"repeatable"`
	DailyCap           int            `json:"daily_cap"`
}

type storyletConf struct {
	Title   string       `json:"title"`
	SeasonId int         `json:"season_id"`
	NpcMap  map[string]string `json:"npc_map"`
	SArr    []s          `json:"storylets"`
	SMap    map[int]s
	// 触发索引：trigger_type -> trigger_param -> []storylet
	TriggerIndex map[string]map[string][]int
}

func (this *storyletConf) Load() {
	jsonDir := config.File.MustValue("logic", "json_data", "../data/conf/")
	fileName := path.Join(jsonDir, "storylet", "storylet_config.json")
	jdata, err := ioutil.ReadFile(fileName)
	if err != nil {
		log.DefaultLog.Error("storylet load file error",
			zap.Error(err),
			zap.String("file", fileName))
		os.Exit(0)
	}

	json.Unmarshal(jdata, this)
	this.SMap = make(map[int]s)
	this.TriggerIndex = make(map[string]map[string][]int)
	for _, v := range this.SArr {
		this.SMap[v.StoryletId] = v
		if this.TriggerIndex[v.TriggerType] == nil {
			this.TriggerIndex[v.TriggerType] = make(map[string][]int)
		}
		this.TriggerIndex[v.TriggerType][v.TriggerParam] =
			append(this.TriggerIndex[v.TriggerType][v.TriggerParam], v.StoryletId)
	}
	fmt.Println("storylet config loaded:", len(this.SArr), "entries")
}

// Get 取指定 storylet 配置
func (this *storyletConf) Get(id int) *s {
	c, ok := this.SMap[id]
	if ok {
		return &c
	}
	return nil
}

// MatchTrigger 按事件类型+参数匹配 storylet ID 列表
func (this *storyletConf) MatchTrigger(triggerType, triggerParam string) []int {
	if m, ok := this.TriggerIndex[triggerType]; ok {
		if ids, ok2 := m[triggerParam]; ok2 {
			return ids
		}
	}
	return nil
}

// NpcName 取 NPC 名
func (this *storyletConf) NpcName(npcId int) string {
	if n, ok := this.NpcMap[fmt.Sprintf("%d", npcId)]; ok {
		return n
	}
	return ""
}

// ============================================================================
// 导出访问器：返回 proto 结构（供 logic/mgr 跨包使用，避免暴露未导出类型 s）
// ============================================================================

// ActivateProto 构造 storylet_activate 消息体
func (this *storyletConf) ActivateProto(id int) *proto.StoryletActivate {
	c, ok := this.SMap[id]
	if !ok {
		return nil
	}
	lines := make([]proto.StoryletDialogueLine, 0, len(c.DialogueLines))
	for _, l := range c.DialogueLines {
		lines = append(lines, proto.StoryletDialogueLine{
			Speaker:        l.Speaker,
			Text:           l.Text,
			Emotion:        l.Emotion,
			BubbleDuration: l.BubbleDuration,
		})
	}
	scope := c.Scope
	if scope == "" {
		scope = "personal"
	}
	return &proto.StoryletActivate{
		StoryletId:   c.StoryletId,
		ChainId:      c.ChainId,
		ChainStep:    c.ChainStep,
		NpcId:        c.NpcId,
		NpcName:      this.NpcName(c.NpcId),
		Lines:        lines,
		PerformEvent: c.PerformEvent,
		Objective: proto.StoryletObjective{
			Text:   c.ObjectiveText,
			Action: c.ObjectiveAction,
		},
		RewardPreview: proto.StoryletReward{
			Energy:      c.Reward.Energy,
			SpeedupMin:  c.Reward.SpeedupMin,
			GachaTicket: c.Reward.GachaTicket,
			SeasonCoin:  c.Reward.SeasonCoin,
		},
		RewardFlavor: c.RewardFlavor,
		Scope:        scope,
		Required:     c.Required,
	}
}

// RewardProto 取奖励 proto
func (this *storyletConf) RewardProto(id int) proto.StoryletReward {
	c, ok := this.SMap[id]
	if !ok {
		return proto.StoryletReward{}
	}
	return proto.StoryletReward{
		Energy:      c.Reward.Energy,
		SpeedupMin:  c.Reward.SpeedupMin,
		GachaTicket: c.Reward.GachaTicket,
		SeasonCoin:  c.Reward.SeasonCoin,
	}
}

// Meta 取基础元信息
func (this *storyletConf) Meta(id int) (chainId, chainStep, prerequisite int, flavor, skipBehavior string, required bool) {
	c, ok := this.SMap[id]
	if !ok {
		return 0, 0, 0, "", "give_reward", false
	}
	return c.ChainId, c.ChainStep, c.PrerequisiteStorylet, c.RewardFlavor, c.SkipBehavior, c.Required
}

// NextInChain 取同链下一步 storylet ID（0=无）
func (this *storyletConf) NextInChain(id int) int {
	c, ok := this.SMap[id]
	if !ok || c.ChainId <= 0 {
		return 0
	}
	for _, v := range this.SArr {
		if v.ChainId == c.ChainId && v.ChainStep == c.ChainStep+1 {
			return v.StoryletId
		}
	}
	return 0
}

// Repeatable 是否日常可重复
func (this *storyletConf) Repeatable(id int) bool {
	c, ok := this.SMap[id]
	return ok && c.Repeatable
}

// DailyCap 每日上限（0=不限）
func (this *storyletConf) DailyCap(id int) int {
	c, ok := this.SMap[id]
	if !ok {
		return 0
	}
	return c.DailyCap
}

// Scope 取 scope（空=personal）
func (this *storyletConf) Scope(id int) string {
	c, ok := this.SMap[id]
	if !ok {
		return ""
	}
	return c.Scope
}

// ActionOf 取 objective_action（供动作控制器匹配自动完成）
func (this *storyletConf) ActionOf(id int) string {
	c, ok := this.SMap[id]
	if !ok {
		return ""
	}
	return c.ObjectiveAction
}
