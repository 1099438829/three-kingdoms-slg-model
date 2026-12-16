package proto

type LoginReq struct {
	Username 	string    	`json:"username"`
	Password 	string    	`json:"password"`
	Ip		 	string		`json:"ip"`
	Hardware	string		`json:"hardware"`
}

type LoginRsp struct {
	Username 	string    	`json:"username"`
	Password 	string    	`json:"password"`
	Session	 	string		`json:"session"`
	UId			int			`json:"uid"`
}

// RegisterReq 账号注册（WS 直连，客户端首次登录自动建号）
type RegisterReq struct {
	Username 	string    	`json:"username"`
	Password 	string    	`json:"password"`
	Hardware	string		`json:"hardware"`
}

type RegisterRsp struct {
	UId			int			`json:"uid"`
	Username 	string    	`json:"username"`
}

type ReLoginReq struct {
	Session 	string	`json:"session"`
	Ip			string	`json:"ip"`
	Hardware	string	`json:"hardware"`
}

type ReLoginRsp struct {
	Session string    	`json:"session"`
}

type LogoutReq struct {
	UId      int		`json:"uid"`
}

type LogoutRsp struct {
	UId      int		`json:"uid"`
}

type Server struct {
	Id		int			`json:"id"`
	Slg		string		`json:"slg"`
	Chat	string		`json:"chat"`
}

type ServerListReq struct {

}

type ServerListRsp struct {
	Lists	[]Server
}
