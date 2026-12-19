package proto

type LoginReq struct {
	RId      int    `json:"rid"`
	NickName string `json:"nickName"`
	Token    string `json:"token"`
}

type LoginRsp struct {
	RId      int    `json:"rid"`
	NickName string `json:"nickName"`
}

type LogoutReq struct {
	RId      int	`json:"RId"`
}

type LogoutRsp struct {
	RId      int	`json:"RId"`
}

type ChatReq struct {
	Type	int8	`json:"type"`	//0世界聊天、1联盟聊天
	Msg		string 	`json:"msg"`
}


type ChatMsg struct {
	RId      int    `json:"rid"`
	NickName string `json:"nickName"`
	Type	int8	`json:"type"`	//0世界聊天、1联盟聊天
	Msg		string 	`json:"msg"`
	Time	int64	`json:"time"`
}


type HistoryReq struct {
	Type	int8	`json:"type"`	//0世界聊天、1联盟聊天
}

type HistoryRsp struct {
	Type	int8      `json:"type"`	//0世界聊天、1联盟聊天
	Msgs	[]ChatMsg `json:"msgs"`
}

type JoinReq struct {
	Type	int8	`json:"type"`	//0世界聊天、1联盟聊天
	Id		int		`json:"id"`
}

type JoinRsp struct {
	Type	int8	`json:"type"`	//0世界聊天、1联盟聊天
	Id		int		`json:"id"`
}

type ExitReq struct {
	Type	int8	`json:"type"`	//0世界聊天、1联盟聊天
	Id		int		`json:"id"`
}

type ExitRsp struct {
	Type	int8	`json:"type"`	//0世界聊天、1联盟聊天
	Id		int		`json:"id"`
}

// UnlockReq 聊天解锁状态查询（客户端进服后询问）
type UnlockReq struct {
}

// UnlockRsp 聊天解锁状态：城堡/主城达到指定等级才解锁，默认关闭
type UnlockRsp struct {
	HallLevel     int8 `json:"hallLevel"`     // 当前主城等级
	RequiredLevel int8 `json:"requiredLevel"` // 解锁所需等级
	Unlocked      bool `json:"unlocked"`      // 是否已解锁
}