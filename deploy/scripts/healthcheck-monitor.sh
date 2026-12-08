#!/usr/bin/env bash
# =============================================================================
# SakuraPay Health & Readiness Probe Monitor
# Cron example (every 1 minute):
#   * * * * * /opt/sakurapay/deploy/scripts/healthcheck-monitor.sh
# =============================================================================
set -euo pipefail

READY_URL="${READY_URL:-http://127.0.0.1:4000/api/v1/health/ready}"
STATUS_CODE="$(curl -s -o /tmp/sakurapay-health.json -w "%{http_code}" --max-time 5 "${READY_URL}" || echo "000")"

if [ "${STATUS_CODE}" != "200" ]; then
  echo "[ALERT] $(date -u +%FT%TZ) SakuraPay readiness check failed (HTTP ${STATUS_CODE})" >&2
  cat /tmp/sakurapay-health.json >&2 || true
  exit 1
fi
