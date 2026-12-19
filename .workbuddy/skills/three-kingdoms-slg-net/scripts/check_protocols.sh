#!/usr/bin/env bash
# 协议一致性自检：客户端发出的协议名 ↔ 服务端路由表；客户端监听的 ext.* 推送 ↔ 服务端推送产出
# 用法：bash .workbuddy/skills/three-kingdoms-slg-net/scripts/check_protocols.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
exec python3 - "$ROOT" <<'PY'
import os, re, sys, glob

root = sys.argv[1]
scripts_dir = os.path.join(root, 'assets', 'scripts')
server_dir = os.path.join(root, 'server')

# ---------- 1. 客户端发出的协议名 ----------
client_sent = set()
send_pat = re.compile(r"""(?:name\s*:\s*['"]([A-Za-z]+\.[A-Za-z.]+)['"]|(?:request(?:<[^>]*>)?|send)\(\s*['"]([A-Za-z]+\.[A-Za-z.]+)['"])""")
for path in glob.glob(os.path.join(scripts_dir, '**', '*.ts'), recursive=True):
    with open(path, encoding='utf-8') as f:
        text = f.read()
    for m in send_pat.finditer(text):
        name = m.group(1) or m.group(2)
        if name and name.split('.')[-1] != 'xxx':
            client_sent.add(name)

# ---------- 2. 服务端路由表 ----------
server_routes = set()
group_pat = re.compile(r'(\w+)\s*:?=\s*\w+\.Group\(\s*"([^"]+)"\s*\)')
add_pat = re.compile(r'(\w+)\.AddRouter\(\s*"([^"]+)"')
controller_dirs = [
    os.path.join(server_dir, 'server', 'slgserver', 'controller'),
    os.path.join(server_dir, 'server', 'loginserver', 'controller'),
    os.path.join(server_dir, 'server', 'chatserver', 'controller'),
]
for d in controller_dirs:
    for path in glob.glob(os.path.join(d, '*.go')):
        with open(path, encoding='utf-8') as f:
            text = f.read()
        var2prefix = {}
        for m in group_pat.finditer(text):
            var2prefix[m.group(1)] = m.group(2)
        for m in add_pat.finditer(text):
            var, msg = m.group(1), m.group(2)
            prefix = var2prefix.get(var)
            if prefix is None:
                continue
            if prefix == '*':
                continue
            server_routes.add(prefix + '.' + msg)

missing = sorted(n for n in client_sent if n not in server_routes)

# ---------- 3. 推送覆盖 ----------
server_pushes = set()
push_pat = re.compile(r'(?:PushByRoleId\(\s*[^,]+,\s*|broadcastUnion\(\s*[^,]+,\s*[^,]+,\s*)"([^"]+)"')
pushname_pat = re.compile(r'PushMsgName\(\)\s*string\s*\{\s*return\s*"([^"]+)"')
for path in glob.glob(os.path.join(server_dir, '**', '*.go'), recursive=True):
    with open(path, encoding='utf-8') as f:
        text = f.read()
    for m in push_pat.finditer(text):
        server_pushes.add(m.group(1))
    for m in pushname_pat.finditer(text):
        server_pushes.add(m.group(1))

client_ext_listens = set()
listen_pat = re.compile(r"""EventMgr\.on\(\s*'(ext\.[A-Za-z.]+)'""")
# 客户端内部事件（非服务端推送），不参与比对
local_events = {
    'ext.item.view', 'ext.equip.view', 'ext.gold.view', 'ext.union.view', 'ext.map.view',
    'ext.army.updated', 'ext.warReport.updated', 'ext.ui.open', 'ext.equip.open',
    'ext.union.openTerritory', 'ext.union.placeFlag', 'ext.union.territoryChanged',
    'ext.map.fogClear', 'ext.map.owner.view', 'ext.union.flagBuilt.view',
}
for path in glob.glob(os.path.join(scripts_dir, '**', '*.ts'), recursive=True):
    with open(path, encoding='utf-8') as f:
        text = f.read()
    for m in listen_pat.finditer(text):
        name = m.group(1)
        if name in local_events:
            continue
        # 仅统计形如 ext.<域>.<动作> 的服务端推送监听
        if name.count('.') == 2:
            client_ext_listens.add(name)

unproduced = sorted(n for n in client_ext_listens if n not in server_pushes)

print('客户端发出协议 %d 条，服务端路由 %d 条' % (len(client_sent), len(server_routes)))
if missing:
    print('\n[FAIL] 客户端发出但服务端无路由:')
    for n in missing:
        print('  - ' + n)
else:
    print('[OK] 所有客户端协议均有服务端路由')

print('\n服务端推送 %d 条，客户端 ext 推送监听 %d 条' % (len(server_pushes), len(client_ext_listens)))
if unproduced:
    print('[WARN] 客户端监听但服务端未产出推送:')
    for n in unproduced:
        print('  - ' + n)
else:
    print('[OK] 客户端 ext 推送监听均有服务端产出')

sys.exit(1 if missing else 0)
PY
