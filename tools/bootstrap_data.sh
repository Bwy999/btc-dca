#!/usr/bin/env bash
# Sats Garden 首次部署冷启动数据初始化脚本
# 用途：在新仓库或全新环境中一次性生成全部同源静态 data/*.json，避免首次上线等待各定时任务逐一跑完。
# 用法：
#   bash tools/bootstrap_data.sh              # 生成全部预计算 JSON
#   bash tools/bootstrap_data.sh --sync-seeds # 同时刷新 source/index.html 内置兜底种子
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

mkdir -p data data/v28

ok=0
fail=0
failed_list=()

run_step() {
  local name="$1"
  shift
  echo "==> [$name] $*"
  if "$@"; then
    echo "✓ [$name] 完成"
    ok=$((ok + 1))
  else
    echo "✗ [$name] 失败（继续执行其余任务）"
    fail=$((fail + 1))
    failed_list+=("$name")
  fi
}

run_step "v28"         python3 tools/v28_build_data.py data/v28
run_step "market"      python3 tools/precompute_market.py data
run_step "etf"         python3 tools/precompute_etf.py data/etf-flows.json
run_step "funding"     python3 tools/precompute_funding.py --mode backfill --live-out data/funding_rate.json --hist-out data/funding_rate_history.json
run_step "monthly"     python3 tools/precompute_monthly.py data/monthly.json
run_step "lth-chips"   python3 tools/precompute_lth_chips.py data/lth-chips.json
run_step "old-coins"   python3 tools/precompute_old_coins.py data/old-coins.json
run_step "illiquid"    python3 tools/precompute_illiquid.py data/illiquid.json
run_step "daily-state" python3 tools/daily_state.py data/daily-state.json
run_step "quantum"     python3 tools/quantum_status.py data/quantum.json

if [[ "${1:-}" == "--sync-seeds" ]]; then
  run_step "sync-seeds" python3 tools/sync_seeds.py source/index.html --write --check
fi

echo ""
echo "========================================"
echo "冷启动初始化汇总：成功 ${ok} 项，失败 ${fail} 项"
if (( fail > 0 )); then
  echo "失败项：${failed_list[*]}"
  exit 1
fi
echo "全部预计算数据已就绪，可运行 python3 tools/check_deploy.py . --require-ledger --require-data 复核。"
