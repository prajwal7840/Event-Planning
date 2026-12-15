#!/bin/bash
# Deploy a new code release to an already provisioned and launched server. Run as root from the extracted release:
#   sudo bash /opt/gather/releases/<id>/deploy/update.sh
# Installs dependencies, switches /opt/gather/current, restarts the app and rolls back if the health check fails.
# Schema changes are not applied here; run new migrations separately before switching.
set -euo pipefail
umask 077

REGION="${AWS_REGION:-ap-southeast-2}"
RELEASE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
step() { printf '\n== %s\n' "$*"; }
fail() { printf 'UPDATE_FAILED: %s\n' "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || fail "run as root (sudo)"
[[ "$RELEASE_DIR" == /opt/gather/releases/* ]] || fail "extract the release under /opt/gather/releases/<id> first"
[[ -L /opt/gather/current && -f /etc/gather/gather.env ]] || fail "server not provisioned; run provision.sh first"
PREVIOUS="$(readlink /opt/gather/current)"
[[ "$PREVIOUS" != "$RELEASE_DIR" ]] || fail "this release is already active"

step "Install production dependencies (no install scripts)"
cd "$RELEASE_DIR"
npm ci --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error
npm audit --omit=dev --audit-level=high || fail "npm audit reported high/critical vulnerabilities"
chown -R root:gather "$RELEASE_DIR"
chmod -R u=rwX,g=rX,o= "$RELEASE_DIR"
install -o root -g gather -m 0750 "$RELEASE_DIR/deploy/bin/gather-start" /opt/gather/bin/gather-start
install -o root -g root -m 0644 "$RELEASE_DIR/deploy/systemd/gather.service" /etc/systemd/system/gather.service
systemctl daemon-reload

step "Runtime settings"
grep -q '^PLAN_DRAFT_AI=' /etc/gather/gather.env || printf 'PLAN_DRAFT_AI=%s\n' "${PLAN_DRAFT_AI:-bedrock}" >> /etc/gather/gather.env
grep -E '^(PLAN_DRAFT_AI|EVENT_PLAN_AI_MODEL)=' /etc/gather/gather.env || true

step "Switch release and restart"
ln -sfn "$RELEASE_DIR" /opt/gather/current.new && mv -T /opt/gather/current.new /opt/gather/current
systemctl restart gather
TOKEN="$(aws ssm get-parameter --region "$REGION" --name /gather/production/healthcheck-token --with-decryption --query Parameter.Value --output text)"
for attempt in $(seq 1 30); do
  code="$(curl -s -o /dev/null -w '%{http_code}' -H @<(printf 'Authorization: Bearer %s' "$TOKEN") http://127.0.0.1:5000/api/health || true)"
  [[ "$code" == 200 ]] && break
  sleep 2
done
if [[ "$code" != 200 ]]; then
  journalctl -u gather -n 30 --no-pager
  ln -sfn "$PREVIOUS" /opt/gather/current.new && mv -T /opt/gather/current.new /opt/gather/current
  systemctl restart gather
  fail "health check returned ${code:-no response}; rolled back to $PREVIOUS"
fi
printf '\nUPDATE_OK: %s is live (previous: %s)\n' "$RELEASE_DIR" "$PREVIOUS"
