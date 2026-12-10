package constant

// ============================================================================
// code_dimension_drama.go —— 维度/短剧新增错误码
// 放到 slgserver/constant/ 下（与 code.go 同包，追加即可）
// 实际整合时：直接把下面两个常量追加到 constant/code.go，避免新建文件
// ============================================================================

// 短剧相关
const (
	DramaRewardClaimed = 63 // 短剧奖励已领取
	DramaWatchTooShort = 64 // 观看时长不足
)
