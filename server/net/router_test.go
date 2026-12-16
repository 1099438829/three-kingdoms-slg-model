package net

import (
	"errors"
	"testing"
)

type testConn struct {
	props map[string]interface{}
}

func (this *testConn) SetProperty(key string, value interface{}) { this.props[key] = value }
func (this *testConn) GetProperty(key string) (interface{}, error) {
	v, ok := this.props[key]
	if !ok {
		return nil, errors.New("not found")
	}
	return v, nil
}
func (this *testConn) RemoveProperty(key string)   { delete(this.props, key) }
func (this *testConn) Addr() string                { return "test" }
func (this *testConn) Push(name string, data interface{}) {}

// TestRouterMultiSegment 验证三段式协议名（ext.item.use）能被分发到 ext 组的 item.use
func TestRouterMultiSegment(t *testing.T) {
	r := &Router{}
	called := ""
	g := r.Group("ext")
	g.AddRouter("item.use", func(req *WsMsgReq, rsp *WsMsgRsp) {
		called = "ext.item.use"
	})
	g.AddRouter("forge.craft", func(req *WsMsgReq, rsp *WsMsgRsp) {
		called = "ext.forge.craft"
	})

	req := &WsMsgReq{
		Body: &ReqBody{Seq: 1, Name: "ext.item.use", Msg: map[string]interface{}{}},
		Conn: &testConn{props: map[string]interface{}{}},
	}
	rsp := &WsMsgRsp{Body: &RspBody{}}
	r.Run(req, rsp)
	if called != "ext.item.use" {
		t.Fatalf("expect ext.item.use handler called, got %q", called)
	}

	called = ""
	req.Body.Name = "ext.forge.craft"
	r.Run(req, rsp)
	if called != "ext.forge.craft" {
		t.Fatalf("expect ext.forge.craft handler called, got %q", called)
	}
}

// TestRouterTwoSegmentCompat 验证两段式协议名（army.myList）保持原有分发行为
func TestRouterTwoSegmentCompat(t *testing.T) {
	r := &Router{}
	called := ""
	g := r.Group("army")
	g.AddRouter("myList", func(req *WsMsgReq, rsp *WsMsgRsp) { called = "army.myList" })

	req := &WsMsgReq{
		Body: &ReqBody{Seq: 1, Name: "army.myList", Msg: map[string]interface{}{}},
		Conn: &testConn{props: map[string]interface{}{}},
	}
	r.Run(req, &WsMsgRsp{Body: &RspBody{}})
	if called != "army.myList" {
		t.Fatalf("expect army.myList handler called, got %q", called)
	}
}

// TestRouterWildcardGroup 验证网关通配分组仍能收到任意前缀消息
func TestRouterWildcardGroup(t *testing.T) {
	r := &Router{}
	called := ""
	g := r.Group("*")
	g.AddRouter("*", func(req *WsMsgReq, rsp *WsMsgRsp) { called = req.Body.Name })

	req := &WsMsgReq{
		Body: &ReqBody{Seq: 1, Name: "ext.item.use", Msg: map[string]interface{}{}},
		Conn: &testConn{props: map[string]interface{}{}},
	}
	r.Run(req, &WsMsgRsp{Body: &RspBody{}})
	if called == "" {
		t.Fatalf("expect wildcard group called for ext.item.use")
	}
}
