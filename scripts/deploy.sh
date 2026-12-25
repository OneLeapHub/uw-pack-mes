#!/usr/bin/env bash
# =============================================================================
# 部署机脚本骨架（五步）—— 集成中心「部署登记」标准脚本
# -----------------------------------------------------------------------------
# 用法：
#   scripts/deploy.sh env=sandbox                       # webhook 触发（默认分支 HEAD）
#   scripts/deploy.sh env=sandbox --commit <sha>         # 手动重跑（同 commit 不跳号）
#   scripts/deploy.sh env=prod --commit <上线审批锁定的 commit>   # 上线 / 聚合调度
#   scripts/deploy.sh env=prod --commit <sha> --停机     # 大版本停机部署（切维护态 → 停旧起新 → 探测 ok → 切回）
#   --停机 可选 --maint-seconds <秒>（维护窗口预估时长，默认 300，到期自动失效）
#
# 调用方约定：
#   · webhook 接收端（POST /hooks/{systemId}）验完 whs_ 签名后调 env=sandbox
#   · 平台 POST /internal/deploy/{systemId}（mode=auto|retry|recovery）由部署机接收端
#     翻译成本脚本调用：env 照传，retry 时同槽位同 commit 重跑，recovery 必带 reason
#   · 本脚本只依赖 bash + git + curl + node，不碰 docker.sock 以外的平台内部状态
#   · 成败都回调 deploy-report；不回调平台只能等 deploy_report_timeout_s(900s) 判 timeout
#
# 需要准备的环境变量（应用仓库根目录 .env，开工包 B 块里的五行）：
#   HUB_BASE              平台地址，如 http://127.0.0.1:3100 或 https://hub.internal
#   HUB_SYSTEM_ID         系统 ID（= systemId）
#   HUB_CLIENT_ID         应用 client_id（= systemId）
#   HUB_CLIENT_SECRET     hsk_ 开头的应用凭证
# 以及部署机侧（脚本不落盘）：
#   HUB_DEPLOY_WEBHOOK_SECRET  仅 webhook 接收端用，脚本本身不需要
#   DEPLOY_TRIGGER_SECRET      仅 /internal/deploy 验签用，脚本本身不需要
# =============================================================================
set -euo pipefail

# ---------- 参数解析：env=sandbox|prod  --commit <sha>  [--branch <name>]  [--停机] [--maint-seconds N] ----------
ENV_NAME=""; COMMIT=""; BRANCH=""; DOWNTIME=0; MAINT_SECONDS=300
while [ $# -gt 0 ]; do
  case "$1" in
    env=*) ENV_NAME="${1#env=}" ;;
    --commit) shift; COMMIT="${1:-}" ;;
    --branch) shift; BRANCH="${1:-}" ;;
    --停机|--downtime) DOWNTIME=1 ;;
    --maint-seconds) shift; MAINT_SECONDS="${1:-300}" ;;
    *) echo "未知参数：$1" >&2; exit 2 ;;
  esac
  shift
done

if [ "$ENV_NAME" != "sandbox" ] && [ "$ENV_NAME" != "prod" ]; then
  echo "必须带 env=sandbox 或 env=prod（当前：${ENV_NAME:-空}）" >&2
  exit 2
fi
if [ "$ENV_NAME" = "prod" ] && [ -z "$COMMIT" ]; then
  echo "env=prod 必须带 --commit <上线审批锁定的 commit>（生产不允许跟分支 HEAD）" >&2
  exit 2
fi

APP_DIR="${APP_DIR:-$(pwd)}"
cd "$APP_DIR"

# .env 五行（HUB_BASE / HUB_SYSTEM_ID / HUB_CLIENT_ID / HUB_CLIENT_SECRET，外加 webhook secret）
if [ -f .env ]; then
  set -a; . ./.env; set +a
fi
: "${HUB_BASE:?缺少 HUB_BASE}"
: "${HUB_SYSTEM_ID:?缺少 HUB_SYSTEM_ID}"
: "${HUB_CLIENT_ID:?缺少 HUB_CLIENT_ID}"
: "${HUB_CLIENT_SECRET:?缺少 HUB_CLIENT_SECRET}"

# ---------- 文件锁：同应用同一时刻只跑一份脚本，避免两次 push 交错 ----------
LOCK_DIR="${DEPLOY_LOCK_DIR:-/tmp}/hub-deploy-${HUB_SYSTEM_ID}"
mkdir -p "$(dirname "$LOCK_DIR")"
exec 9>"${LOCK_DIR}.lock"
if command -v flock >/dev/null 2>&1; then
  flock -w 600 9 || { echo "等待部署锁超时" >&2; exit 1; }
else
  # macOS 无 flock 时用 mkdir 抢占式锁：目录内写持锁 PID，持有者已被 kill -9（trap 不执行）时自动回收陈旧锁
  acquire_mkdir_lock() {
    local tries=0 holder
    until mkdir "$LOCK_DIR" 2>/dev/null; do
      tries=$((tries + 1))
      holder="$(cat "$LOCK_DIR/pid" 2>/dev/null || true)"
      if [ -n "$holder" ] && [ "$holder" != "$$" ] && ! kill -0 "$holder" 2>/dev/null; then
        rm -f "$LOCK_DIR/pid" 2>/dev/null || true
        rmdir "$LOCK_DIR" 2>/dev/null || rm -rf "$LOCK_DIR" 2>/dev/null || true
        continue
      fi
      # 没有 pid 文件且等待超过 30 秒：同样按陈旧锁处理（上次脚本可能死在写 pid 之前）
      if [ -z "$holder" ] && [ "$tries" -ge 30 ]; then
        rm -f "$LOCK_DIR/pid" 2>/dev/null || true
        rmdir "$LOCK_DIR" 2>/dev/null || rm -rf "$LOCK_DIR" 2>/dev/null || true
        continue
      fi
      sleep 1
    done
    echo "$$" > "$LOCK_DIR/pid"
  }
  acquire_mkdir_lock
  trap 'rm -f "$LOCK_DIR/pid" 2>/dev/null || true; rmdir "$LOCK_DIR" 2>/dev/null || rm -rf "$LOCK_DIR" 2>/dev/null || true' EXIT
fi

# ---------- 部署日志与回调（成败都回调） ----------
LOG_FILE="$(mktemp -t hub-deploy-XXXXXX.log)"
FAILED_STEP=""
CONTRACT_VERSION=""
DEPLOY_COMMIT=""

log() { echo "[$(date '+%F %T')] $*" | tee -a "$LOG_FILE" >&2; }

# 从契约包读版本：contracts/package.json 的 contractVersion（单一事实源）
read_contract_version() {
  node -e "try{const p=require('./contracts/package.json');process.stdout.write(String(p.contractVersion||''))}catch{}" 2>/dev/null || true
}

# 回调 deploy-report：先换 token 再 POST；sub 不匹配 403、无 token 401
report() {
  local result="$1" step="${2:-}" logtail="${3:-}"
  local cv="$CONTRACT_VERSION"
  [ -z "$cv" ] && cv="$(read_contract_version)"
  local token
  token="$(get_token)"
  if [ -z "$token" ]; then
    log "换 token 失败，无法回调 deploy-report（平台会按 900s 超时判 timeout）"
    return 1
  fi
  local body
  if [ "$result" = "success" ]; then
    body="{\"commit\":\"${DEPLOY_COMMIT}\",\"env\":\"${ENV_NAME}\",\"contractVersion\":\"${cv}\",\"result\":\"success\"}"
  else
    body="$(node -e '
      const [commit, env, cv, step, tail] = process.argv.slice(1);
      process.stdout.write(JSON.stringify({ commit, env, contractVersion: cv, result: "failed", step, log: tail }));
    ' "$DEPLOY_COMMIT" "$ENV_NAME" "$cv" "$step" "${logtail:0:4096}")"
  fi
  curl -sS -X POST "${HUB_BASE%/}/api/v1/integrations/${HUB_SYSTEM_ID}/deploy-report" \
    -H 'Content-Type: application/json' \
    -H "x-service-token: ${token}" \
    -d "$body" >/dev/null || { log "deploy-report 回调失败"; return 1; }
  log "deploy-report 已回调：env=${ENV_NAME} result=${result} commit=${DEPLOY_COMMIT} contract=${cv}"
}

fail() {
  FAILED_STEP="$1"
  log "✗ 第 ${1} 步失败：${2:-}"
  if [ "${MAINT_ON:-0}" = "1" ]; then
    # 维护态保持到回滚/修复完成（大版本停机部署硬约束：探测 ok 前不切回）
    log "维护态保持：部署失败，排查/回滚完成并确认健康后手动切回：POST /api/ops/maintenance {on:false}"
  fi
  report failed "$1" "$(tail -c 4000 "$LOG_FILE" 2>/dev/null || true)" || true
  exit 1
}

# 换应用令牌（deploy-report 与 status 查询共用）
get_token() {
  curl -sS -X POST "${HUB_BASE%/}/api/v1/integrations/token" \
    -H 'Content-Type: application/json' \
    -d "{\"client_id\":\"${HUB_CLIENT_ID}\",\"client_secret\":\"${HUB_CLIENT_SECRET}\"}" \
    | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{process.stdout.write(JSON.parse(s).access_token||'')}catch{}})" 2>/dev/null || true
}

# 应用维护开关（POST /api/ops/maintenance）：容器部署时进容器打本机 127.0.0.1:3000，
# 本地替身（无 docker / 未起容器）时打 APP_MAINT_URL（默认 http://127.0.0.1:3000/api/ops/maintenance）。
# APP_OPS_TOKEN 已设置时带 x-app-ops-token 头；未设置时容器内本机调用即被允许。
app_ops_maintenance() {
  local on="$1" until="${2:-}"
  local url="${APP_MAINT_URL:-http://127.0.0.1:${APP_PORT:-3000}/api/ops/maintenance}"
  local payload
  payload="$(node -e 'const [on,until]=process.argv.slice(1);process.stdout.write(JSON.stringify({on:on==="true",...(until?{until}:{}),reason:"停机部署"}))' "$on" "$until")"
  if command -v docker >/dev/null 2>&1 && { [ -f docker-compose.yml ] || [ -f compose.yml ]; } && docker compose ps -q app 2>/dev/null | grep -q .; then
    docker compose exec -T app node -e '
      const [url, token, payload] = process.argv.slice(1);
      fetch(url, { method: "POST", headers: { "content-type": "application/json", ...(token ? { "x-app-ops-token": token } : {}) }, body: payload })
        .then((r) => r.text().then((t) => { process.stdout.write(t); process.exit(r.ok ? 0 : 1); }))
        .catch((e) => { console.error(String(e)); process.exit(1); });
    ' "http://127.0.0.1:3000/api/ops/maintenance" "${APP_OPS_TOKEN:-}" "$payload" >>"$LOG_FILE" 2>&1
  else
    curl -sS -X POST "$url" -H 'Content-Type: application/json' \
      ${APP_OPS_TOKEN:+-H "x-app-ops-token: ${APP_OPS_TOKEN}"} -d "$payload" >>"$LOG_FILE" 2>&1
  fi
}

# 健康检查（/healthz）：容器部署走 docker compose exec，否则 curl 本机端口
app_healthz() {
  if command -v docker >/dev/null 2>&1 && { [ -f docker-compose.yml ] || [ -f compose.yml ]; } && docker compose ps -q app 2>/dev/null | grep -q .; then
    docker compose exec -T app node -e 'fetch("http://127.0.0.1:3000/healthz").then((r)=>{process.exit(r.ok?0:1)}).catch(()=>process.exit(1))' >>"$LOG_FILE" 2>&1
  else
    curl -sS -f -m 3 "http://127.0.0.1:${APP_PORT:-3000}/healthz" >>"$LOG_FILE" 2>&1
  fi
}

# ---------- 停机部署：切维护态（必须排在停容器之前，大版本停机部署硬约束） ----------
MAINT_ON=0
MAINT_UNTIL=""
if [ "$DOWNTIME" = "1" ]; then
  MAINT_UNTIL="$(node -e 'process.stdout.write(new Date(Date.now()+Number(process.argv[1])*1000).toISOString())' "$MAINT_SECONDS")"
  log "⓪ 切维护态（--停机；until=${MAINT_UNTIL}，约 ${MAINT_SECONDS} 秒）——排在停容器之前"
  if app_ops_maintenance true "$MAINT_UNTIL"; then
    MAINT_ON=1
    log "维护态已开启（本地开关，前端全局拦截 + 写 API 拒写）"
  else
    fail 0 "切维护态失败：无法调用 POST /api/ops/maintenance（停机部署硬约束，不能带病往下停容器）"
  fi
fi

# ---------- 步骤 1 · 拉代码（git fetch + git reset --hard，不用 pull） ----------
log "① 拉代码"
if [ "$ENV_NAME" = "prod" ]; then
  TARGET="$COMMIT"
else
  TARGET="${COMMIT:-${BRANCH:-HEAD}}"
fi
git fetch --prune --tags origin >>"$LOG_FILE" 2>&1 || fail 1 "git fetch 失败"
git reset --hard "$TARGET" >>"$LOG_FILE" 2>&1 || fail 1 "git reset --hard $TARGET 失败"
DEPLOY_COMMIT="$(git rev-parse --short HEAD)"
export DEPLOY_COMMIT
log "已切到 ${DEPLOY_COMMIT}"

# ---------- 步骤 2 · 契约门槛（锚点落后或语义失效 → exit 1，不部署） ----------
log "② 契约门槛 check:hub"
if ! npm run --silent check:hub >>"$LOG_FILE" 2>&1; then
  fail check "check:hub 未通过（锚点落后或语义失效），按输出里的升级指令改 package.json 锚点后重新 push"
fi
CONTRACT_VERSION="$(read_contract_version)"
log "check:hub 通过，锚点 ${CONTRACT_VERSION}"

# ---------- 步骤 3 · 构建 ----------
log "③ 构建"
if ! (npm run build >>"$LOG_FILE" 2>&1 || npm run --silent build:server >>"$LOG_FILE" 2>&1); then
  fail 3 "构建失败"
fi

# ---------- 步骤 4 · 部署 ----------
log "④ 部署"
if [ -f docker-compose.yml ] || [ -f compose.yml ]; then
  if command -v docker >/dev/null 2>&1; then
    # 停机部署（--停机）：先停旧容器再起新容器（旧版按旧模型写数据会污染新版，不允许新旧并存）
    if [ "$DOWNTIME" = "1" ]; then
      docker compose stop app >>"$LOG_FILE" 2>&1 || true
      log "已停旧容器（停机部署：停旧起新）"
    fi
    docker compose up -d --build >>"$LOG_FILE" 2>&1 || fail 4 "docker compose up -d 失败"
  else
    # 本机替身场景（无 docker）：有 compose 文件但无法起容器，仅记录
    log "发现 compose 文件但本机无 docker，跳过容器启动（本地替身模式）"
  fi
else
  # 无 compose 的本地/替身场景：仅记录，实际容器启动由接入方补充
  log "未发现 compose 文件，跳过容器启动（本地替身模式）"
fi

# ---------- 步骤 4.5 · 健康检查（停机部署：探测 ok 之前不切回维护态） ----------
if [ "$MAINT_ON" = "1" ]; then
  log "④.5 等待健康检查（/healthz）通过（20 秒窗口）"
  HEALTH_OK=0
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    if app_healthz; then HEALTH_OK=1; break; fi
    sleep 2
  done
  if [ "$HEALTH_OK" != "1" ]; then
    # 不切回：维护态保持到排查/回滚完成；fail 会回调 result=failed（维护态保持）
    fail health "停机部署后健康检查未通过（维护态保持，不回切）"
  fi
  log "健康检查通过"
fi

# ---------- 步骤 5 · 回调 deploy-report（成功）→ 切回维护态 ----------
log "⑤ 回调 deploy-report"
report success || true

if [ "$MAINT_ON" = "1" ]; then
  log "⑥ 切回维护态（健康检查已通过）"
  if app_ops_maintenance false; then
    log "维护态已切回：业务恢复"
  else
    log "⚠ 切回维护态失败，请手动调用 POST /api/ops/maintenance {on:false}（或等待 until 到期自动失效）"
  fi
fi

log "✓ 部署完成：${DEPLOY_COMMIT}（env=${ENV_NAME}，契约 ${CONTRACT_VERSION}）"
