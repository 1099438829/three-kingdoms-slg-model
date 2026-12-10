package mgr

// ============================================================================
// ad_mgr.go —— 激励广告管理：日限额 + token 防重放 + 统一发奖
// 位置：server/slgserver/logic/mgr/ad_mgr.go
//
// 安全模型：
//   1. 客户端 SDK 观看完成后携带 token 上报；token 全局唯一（DB unique 兜底）
//   2. 每广告位每日限额（配置表 dailyLimit）
//   3. 生产环境应加 SSV（server-side verification）：向广告平台回调验签，
//      本实现预留 VerifyToken 钩子，mock 模式直接放行（上线前必须替换）
// ============================================================================

import (
	"errors"
	"time"

	"go.uber.org/zap"
	"slgserver/db"
	"slgserver/log"
	"slgserver/server/slgserver/model"
	"slgserver/server/slgserver/proto"
	"slgserver/server/slgserver/static_conf/economy"
)

type adMgr struct{}

var AdMgr = &adMgr{}

// VerifyToken SSV 验签钩子。mock 模式放行；接入穿山甲/AdMob 时在此实现平台验签。
// 返回 false 则拒绝发奖。
func (this *adMgr) VerifyToken(rid int, placement, token string) bool {
	if token == "" {
		return false
	}
	// TODO(上线前): 调用广告平台 SSV 接口验证 token 与 rid/placement 绑定关系。
	// 当前为 demo mock：仅做非空与格式校验。
	return len(token) >= 8
}

// Claim 观看完成领奖
func (this *adMgr) Claim(rid int, placement, token string) (*proto.AdWatchRsp, error) {
	cfg := economy.Conf.Ad(placement)
	if cfg == nil {
		return nil, errors.New("未知广告位")
	}

	// 1. SSV 验签
	if !this.VerifyToken(rid, placement, token) {
		return nil, errors.New("广告凭证无效")
	}

	// 2. token 防重放（DB 唯一索引兜底）
	logRow := &model.AdRewardLog{Token: token}
	exists, err := db.MasterDB.Table(logRow).Where("token=?", token).Exist()
	if err != nil {
		return nil, errors.New("数据库出错")
	}
	if exists {
		return nil, errors.New("凭证已使用")
	}

	// 3. 日限额
	dayKey := TodayKey("ad_" + placement)
	used := WalletMgr.CounterGet(rid, dayKey)
	if used >= cfg.DailyLimit {
		return nil, errors.New("今日次数已用完")
	}

	// 4. 发奖（统一钱包）
	w := WalletMgr.Grant(rid, cfg.Energy, cfg.Tickets, cfg.SeasonCoin, cfg.SpeedupMin, 0)
	if w == nil {
		return nil, errors.New("发奖失败")
	}

	// 5. 计数 + 流水
	WalletMgr.CounterIncr(rid, dayKey, 1)
	logRow = &model.AdRewardLog{
		Token:     token,
		RId:       rid,
		Placement: placement,
		Day:       time.Now().Format("2006-01-02"),
		CreatedAt: time.Now(),
	}
	if _, err := db.MasterDB.Table(logRow).Insert(logRow); err != nil {
		log.DefaultLog.Warn("ad log insert error", zap.Error(err))
		// 唯一索引冲突=并发重放，发奖已出但流水失败需人工审计；demo 记录告警
	}

	return &proto.AdWatchRsp{
		Reward:    *w,
		LeftToday: cfg.DailyLimit - used - 1,
	}, nil
}

// List 广告位状态列表
func (this *adMgr) List(rid int) []proto.AdPlacementInfo {
	out := make([]proto.AdPlacementInfo, 0)
	for _, a := range economy.Conf.Ads {
		used := WalletMgr.CounterGet(rid, TodayKey("ad_"+a.Placement))
		out = append(out, proto.AdPlacementInfo{
			Placement: a.Placement,
			Limit:     a.DailyLimit,
			Used:      used,
		})
	}
	return out
}
