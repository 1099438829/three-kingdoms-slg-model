package logic

// ============================================================================
// tick.go —— 统一逻辑定时调度器（对齐主流游戏服 tick/loop 设计）
// 位置：server/slgserver/logic/tick.go
//
// 设计：
//   1. 所有周期性逻辑（土地放弃/拆除、城内建造队列推进等）注册为 TickTask；
//   2. 单一调度协程按最小粒度（1s）驱动，任务按自身 Interval 节流执行；
//   3. 任务异常 panic 捕获并记录日志，避免单任务拖垮整个 tick；
//   4. 便于测试：可直接调用 RunTick(now) 单步执行。
// ============================================================================

import (
	"runtime/debug"
	"sync"
	"time"

	"go.uber.org/zap"
	"slgserver/log"
)

type TickTask struct {
	Name     string
	Interval time.Duration
	Fn       func(now int64)
	lastRun  time.Time
}

var (
	tickMu    sync.Mutex
	tickTasks []*TickTask
	tickOnce  sync.Once
)

// RegisterTick 注册周期任务（必须在 StartTicker 之前调用）
func RegisterTick(name string, interval time.Duration, fn func(now int64)) {
	if interval <= 0 {
		interval = time.Second
	}
	tickMu.Lock()
	tickTasks = append(tickTasks, &TickTask{Name: name, Interval: interval, Fn: fn})
	tickMu.Unlock()
}

// StartTicker 启动统一调度协程
func StartTicker() {
	tickOnce.Do(func() {
		go func() {
			ticker := time.NewTicker(time.Second)
			defer ticker.Stop()
			for now := range ticker.C {
				RunTick(now.Unix())
			}
		}()
	})
}

// RunTick 执行所有到期任务（测试可直接调用）
func RunTick(now int64) {
	tickMu.Lock()
	tasks := make([]*TickTask, len(tickTasks))
	copy(tasks, tickTasks)
	tickMu.Unlock()

	cur := time.Unix(now, 0)
	for _, t := range tasks {
		if !t.lastRun.IsZero() && cur.Sub(t.lastRun) < t.Interval {
			continue
		}
		t.lastRun = cur
		runTaskSafe(t, now)
	}
}

func runTaskSafe(t *TickTask, now int64) {
	defer func() {
		if r := recover(); r != nil {
			log.DefaultLog.Error("tick task panic",
				zap.String("task", t.Name),
				zap.Any("panic", r),
				zap.ByteString("stack", debug.Stack()))
		}
	}()
	t.Fn(now)
}
