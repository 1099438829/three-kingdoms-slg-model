#!/usr/bin/env bash
# 客户端 TypeScript 类型检查（使用 Cocos Creator 自带 tsc，无需 node_modules）
# 用法：bash .workbuddy/skills/three-kingdoms-slg-net/scripts/check_client_ts.sh [过滤正则]
# 说明：仓库存在若干历史类型错误（Color.a 只读 / Label 命名空间 / padStart 等），
#      默认只输出改动文件（ext、network、map、config）相关诊断。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
TSC="/Applications/CocosCreator.app/Contents/Resources/app.asar.unpacked/node_modules/typescript/bin/tsc"
FILTER="${1:-ServerSession|ExtPush|ExtModule|ExtItem|ExtUnion|ExtMap|ExtArmy|ExtGeneral|NetNode|GameConfig|MapCommand}"

if [ ! -f "$TSC" ]; then
  echo "[FAIL] 未找到 Cocos 内置 tsc: $TSC" >&2
  exit 1
fi

CFG="$(mktemp -t tsconfig.check.XXXXXX.json)"
cat > "$CFG" <<EOF
{
  "compilerOptions": {
    "target": "ES2015", "module": "ES2015", "strict": false,
    "experimentalDecorators": true, "skipLibCheck": true,
    "moduleResolution": "node", "noEmit": true, "lib": ["ES2015", "DOM"]
  },
  "include": [
    "$ROOT/assets/scripts/**/*.ts",
    "$ROOT/temp/declarations/**/*.d.ts"
  ]
}
EOF

OUT="$(node "$TSC" -p "$CFG" 2>&1 || true)"
rm -f "$CFG"

HITS="$(printf '%s\n' "$OUT" | grep -E "$FILTER" || true)"
if [ -n "$HITS" ]; then
  echo "$HITS"
  echo "[INFO] 以上为过滤后的诊断；若为 Color.a 只读 / Label 命名空间 / padStart 等历史问题可忽略"
else
  echo "[OK] 过滤范围内无类型错误"
fi
