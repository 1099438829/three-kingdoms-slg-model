package model

import "fmt"

// ============================================================================
// city_queue.go —— 城内建造/升级队列（服务端权威调度）
// 位置：server/slgserver/model/city_queue.go
//
// 设计对齐主流 SLG 服务端：
//   1. 队列数据落库（tb_city_queue_<serverId>），重启可恢复；
//   2. 队列只记录「谁、在哪个城、升级什么、何时开始/结束、状态」，
//      具体等级推进仍由 Facility.GetLevel() 依据配置耗时计算，避免双份状态；
//   3. 由 logic/tick.go 的统一定时调度器驱动 logic/city/city_logic.go 推进并推送。
// ============================================================================

const (
	CityQueueStatusRunning = 0 // 进行中
	CityQueueStatusDone    = 1 // 已完成
	CityQueueStatusCancel  = 2 // 已取消

	CityQueueKindFacilityUp = 1 // 设施升级
)

type CityQueue struct {
	Id       int   `xorm:"id pk autoincr" json:"id"`
	RId      int   `xorm:"rid index" json:"rid"`
	CityId   int   `xorm:"cityId index" json:"cityId"`
	Kind     int8  `xorm:"kind" json:"kind"`
	TargetId int16 `xorm:"targetId" json:"targetId"` // 设施类型（facility type）
	TargetLv int16 `xorm:"targetLv" json:"targetLv"` // 目标等级
	StartAt  int64 `xorm:"startAt" json:"startAt"`   // 开始时间戳（秒）
	EndAt    int64 `xorm:"endAt" json:"endAt"`       // 结束时间戳（秒）
	Status   int8  `xorm:"status" json:"status"`
}

func (this *CityQueue) TableName() string {
	return "tb_city_queue" + fmt.Sprintf("_%d", ServerId)
}
