package proto

// ============================================================================
// drama_progress 补充：进度同步 proto（被 model/drama.go 引用）
// 合并到 proto/dimension.go 或独立放 proto/drama.go 均可
// 这里独立成文件更清晰
// ============================================================================

// DramaProgress 玩家单集短剧进度（客户端同步用）
type DramaProgress struct {
	Id            int  `json:"id"`
	RId           int  `json:"rid"`
	DramaId       int  `json:"dramaId"`
	IsUnlocked    bool `json:"isUnlocked"`
	IsWatched     bool `json:"isWatched"`
	RewardClaimed bool `json:"rewardClaimed"`
	UnlockRefId   int  `json:"unlockRefId"`
}
