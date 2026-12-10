package proto

// ============================================================================
// storylet.go —— 故事片段（Storylet）系统协议结构
// 放到 server/slgserver/proto/storylet.go
//
// 核心约束：叙事出口是 SLG 界面内元素（气泡/目标栏/简报/战报/建筑/地块），
//           无独立播放器。storylet_activate 推送对话行+演出指令+目标文本。
// ============================================================================

// StoryletDialogueLine 单条对话行
type StoryletDialogueLine struct {
	Speaker        string  `json:"speaker"`
	Text           string  `json:"text"`
	Emotion        string  `json:"emotion"`
	BubbleDuration float64 `json:"bubbleDuration"`
}

// StoryletReward 故事片段奖励（绑定任务链完成，非"看完"）
type StoryletReward struct {
	Energy       int `json:"energy"`
	SpeedupMin   int `json:"speedupMin"`
	GachaTicket  int `json:"gachaTicket"`
	SeasonCoin   int `json:"seasonCoin"`
}

// StoryletObjective 目标（叙事驱动的操作引导）
type StoryletObjective struct {
	Text   string `json:"text"`   // 目标文本（叙事化）
	Action string `json:"action"` // 操作动作标识，如 build:dimension_parser:1
}

// StoryletActivate storylet_activate 推送消息体（核心消息）
type StoryletActivate struct {
	StoryletId    int                    `json:"storyletId"`
	ChainId       int                    `json:"chainId"`
	ChainStep     int                    `json:"chainStep"`
	NpcId         int                    `json:"npcId"`
	NpcName       string                 `json:"npcName"`
	Lines         []StoryletDialogueLine `json:"lines"`
	PerformEvent  string                 `json:"performEvent"`  // none/dimension_flicker/building_morph/unit_surge/screen_fold
	Objective     StoryletObjective      `json:"objective"`
	RewardPreview StoryletReward         `json:"rewardPreview"`
	RewardFlavor  string                 `json:"rewardFlavor"`  // 叙事化奖励描述
	Scope         string                 `json:"scope"`         // personal/alliance
	Required      bool                   `json:"required"`
}

// StoryletComplete 任务链步骤完成推送（含实发奖励）
type StoryletComplete struct {
	StoryletId   int            `json:"storyletId"`
	ChainId      int            `json:"chainId"`
	Reward       StoryletReward `json:"reward"`
	RewardFlavor string         `json:"rewardFlavor"`
	NextStorylet int            `json:"nextStorylet"` // 0=无
	ChainDone    bool           `json:"chainDone"`
}

// ============================================================================
// 请求/响应
// ============================================================================

// MyStoryletReq 我的故事片段进度
type MyStoryletReq struct{}

type StoryletProgressItem struct {
	StoryletId int    `json:"storyletId"`
	Status     string `json:"status"` // untriggered/triggered/completed/skipped
	ChainId    int    `json:"chainId"`
}

type MyStoryletRsp struct {
	Progress []StoryletProgressItem `json:"progress"`
}

// CompleteStoryletReq 完成当前故事片段目标（客户端执行 objective_action 后回报）
type CompleteStoryletReq struct {
	StoryletId int `json:"storyletId"`
}

type CompleteStoryletRsp struct {
	Reward       StoryletReward `json:"reward"`
	RewardFlavor string         `json:"rewardFlavor"`
	NextStorylet int            `json:"nextStorylet"`
	ChainDone    bool           `json:"chainDone"`
}

// SkipPerformReq 跳过演出（仍发奖，叙事信息已通过任务文本传达）
type SkipPerformReq struct {
	StoryletId int `json:"storyletId"`
}

type SkipPerformRsp struct {
	Skipped bool `json:"skipped"`
}
