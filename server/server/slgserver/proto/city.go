package proto

type Facility struct {
	Name    string `json:"name"`
	Level   int8   `json:"level"`
	Type    int8   `json:"type"`
	UpTime  int64  `json:"up_time"`  // 升级开始时间戳，0 表示该等级已经升级完成了
	EndTime int64  `json:"end_time"` // 升级完成时间戳，0 表示当前未在升级
	Cost    int    `json:"cost"`     // 当前升级总耗时（秒）
}

// CityQueueItem 建造/升级队列项（服务端权威，实时推送）
type CityQueueItem struct {
	Id       int     `json:"id"`
	CityId   int     `json:"cityId"`
	Kind     int8    `json:"kind"`     // 1=设施升级
	TargetId int16   `json:"targetId"` // 设施类型
	TargetLv int16   `json:"targetLv"` // 目标等级
	StartAt  int64   `json:"startAt"`  // 开始时间戳（秒）
	EndAt    int64   `json:"endAt"`    // 结束时间戳（秒）
	Progress float64 `json:"progress"` // 0~1
}

type FacilitiesReq struct {
	CityId int `json:"cityId"`
}

type FacilitiesRsp struct {
	CityId     int             `json:"cityId"`
	Facilities []Facility      `json:"facilities"`
	Queue      []CityQueueItem `json:"queue"`
	ServerTime int64           `json:"server_time"`
}

type UpFacilityReq struct {
	CityId int  `json:"cityId"`
	FType  int8 `json:"fType"`
}

type UpFacilityRsp struct {
	CityId     int             `json:"cityId"`
	Facility   Facility        `json:"facility"`
	RoleRes    RoleRes         `json:"role_res"`
	Queue      []CityQueueItem `json:"queue"`
	ServerTime int64           `json:"server_time"`
}

type CityQueueReq struct {
	CityId int `json:"cityId"`
}

type CityQueueRsp struct {
	CityId     int             `json:"cityId"`
	Queue      []CityQueueItem `json:"queue"`
	ServerTime int64           `json:"server_time"`
}

// CityQueuePush 队列进度推送（每秒推进）
type CityQueuePush struct {
	CityId     int             `json:"cityId"`
	Queue      []CityQueueItem `json:"queue"`
	ServerTime int64           `json:"server_time"`
}

// CityFacilityUpdatePush 设施等级变化推送（升级完成 / 状态变化）
type CityFacilityUpdatePush struct {
	CityId     int        `json:"cityId"`
	Facility   Facility   `json:"facility"`
	Facilities []Facility `json:"facilities"`
	ServerTime int64      `json:"server_time"`
}

type UpCityReq struct {
	CityId int `json:"cityId"`
}

type UpCityRsp struct {
	City MapRoleCity `json:"city"`
}
