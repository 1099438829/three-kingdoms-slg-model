package logic

/**
 * hall_level.go —— 聊天解锁等级校验（城堡/主城达到 4 级才允许聊天）
 *
 * 聊天服与 slg 服共用同一个 MySQL（db.MasterDB）。这里直接读取
 * tb_city_facility_<sid> 中 rid 对应的设施 JSON，取 type=0（主城）的等级。
 * 使用短 TTL 缓存避免每条聊天都查库；缓存随设施升级推送失效。
 */

import (
	"encoding/json"
	"fmt"
	"slgserver/config"
	"slgserver/db"
	"slgserver/log"
	"sync"
	"time"

	"go.uber.org/zap"
)

// ChatUnlockLevel 聊天解锁所需的主城等级
const ChatUnlockLevel = 4

type facilityRow struct {
	Type         int8 `json:"type"`
	PrivateLevel int8 `json:"level"`
	UpTime       int64 `json:"up_time"`
}

type cityFacilityRow struct {
	Rid        int    `xorm:"rid"`
	Facilities string `xorm:"facilities"`
}

var (
	lvCacheMutex sync.RWMutex
	lvCache      = make(map[int]cachedLevel)
)

type cachedLevel struct {
	level   int8
	expires time.Time
}

// HallLevel 返回角色主城等级；查不到时返回 1（未解锁）。
func HallLevel(rid int) int8 {
	lvCacheMutex.RLock()
	c, ok := lvCache[rid]
	lvCacheMutex.RUnlock()
	if ok && time.Now().Before(c.expires) {
		return c.level
	}

	level := int8(1)
	if db.MasterDB != nil {
		serverID := config.File.MustInt("logic", "server_id", 1)
		table := fmt.Sprintf("tb_city_facility_%d", serverID)
		row := &cityFacilityRow{}
		has, err := db.MasterDB.Table(table).Where("rid = ?", rid).Get(row)
		if err != nil {
			log.DefaultLog.Warn("chat hall level query error", zap.Error(err))
		} else if has && row.Facilities != "" {
			var fs []facilityRow
			if e := json.Unmarshal([]byte(row.Facilities), &fs); e == nil {
				for _, f := range fs {
					if f.Type == 0 { // 主城
						l := f.PrivateLevel
						// 若正在升级，按已完成等级计（UpTime>0 表示升级中，等级尚未+1）
						if l < 1 {
							l = 1
						}
						level = l
						break
					}
				}
			}
		}
	}

	lvCacheMutex.Lock()
	lvCache[rid] = cachedLevel{level: level, expires: time.Now().Add(20 * time.Second)}
	lvCacheMutex.Unlock()
	return level
}

// InvalidateHallLevel 设施升级完成时调用，立即失效缓存
func InvalidateHallLevel(rid int) {
	lvCacheMutex.Lock()
	delete(lvCache, rid)
	lvCacheMutex.Unlock()
}

// ChatUnlocked 是否满足聊天解锁条件
func ChatUnlocked(rid int) bool {
	return HallLevel(rid) >= ChatUnlockLevel
}
