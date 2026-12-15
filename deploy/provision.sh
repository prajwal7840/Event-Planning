#!/bin/bash
# One-time / repeatable server setup for Gather on Amazon Linux 2023. Run as root from an extracted release:
#   sudo bash /opt/gather/releases/<id>/deploy/provision.sh
# It never starts the app or opens public access; deploy/launch.sh does that once a domain and HTTPS exist.
# Safe to re-run: every step checks what is already in place.
set -euo pipefail
umask 077

REGION="${AWS_REGION:-ap-southeast-2}"
DB_NAME=gather
ADMIN_SECRET=gather/production/mysql-admin
APP_SECRET=gather/production/database
CA_FILE=/etc/gather/mysql-ca.pem
TLS_DIR=/etc/mysql-tls
CA_KEY_DIR=/root/gather-mysql-ca
RELEASE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

step() { printf '\n== %s\n' "$*"; }
fail() { printf 'PROVISION_FAILED: %s\n' "$*" >&2; exit 1; }

secret_field() {
  aws secretsmanager get-secret-value --region "$REGION" --secret-id "$1" --query SecretString --output text |
    node -e 'const s=require("fs").readFileSync(0,"utf8").trim();let v;try{v=JSON.parse(s)[process.argv[1]]}catch{v=process.argv[1]==="password"?s:undefined}process.stdout.write(v==null?"":String(v))' "$2"
}

# Writes a 0600 MySQL client option file so passwords never appear in process arguments or the environment.
client_cnf() { # file user password [extra lines...]
  local file="$1" user="$2" password="$3"; shift 3
  password="${password//\\/\\\\}"
  { printf '[client]\nuser=%s\npassword="%s"\n' "$user" "${password//\"/\\\"}"; printf '%s\n' "$@"; } > "$file"
  chmod 600 "$file"
}

step "Pre-flight checks"
[[ $EUID -eq 0 ]] || fail "run as root (sudo)"
[[ "$RELEASE_DIR" == /opt/gather/releases/* ]] || fail "extract the release under /opt/gather/releases/<id> first (found $RELEASE_DIR)"
[[ -f "$RELEASE_DIR/db/schema.sql" && -f "$RELEASE_DIR/package-lock.json" ]] || fail "release is missing db/schema.sql or package-lock.json"
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 20 ? 0 : 1)' || fail "Node.js 20+ required"
command -v aws >/dev/null || fail "AWS CLI not found"
systemctl is-active --quiet mysqld || fail "mysqld is not running"
aws sts get-caller-identity --region "$REGION" --query Arn --output text | grep -q 'gather-production-ec2-role' || fail "instance role not available"

step "Linux service account"
id gather &>/dev/null || useradd --system --home-dir /opt/gather --no-create-home --shell /sbin/nologin gather
echo "user gather: $(id gather)"

step "Move the earlier hand-extracted release out of /opt/gather (kept, not deleted)"
if [[ -f /opt/gather/server.js ]]; then
  legacy="/opt/gather/legacy-$(date -u +%Y%m%dT%H%MZ)"; mkdir -p "$legacy"
  find /opt/gather -mindepth 1 -maxdepth 1 ! -name releases ! -name bin ! -name current ! -name 'legacy-*' -exec mv -t "$legacy" {} +
  # The hand-extracted copy was world-writable; keep it for reference but make it root-only.
  chown -R root:root "$legacy"; chmod -R go-rwx "$legacy"
  echo "moved to $legacy (root-only)"
else echo "nothing to move"; fi

step "Install production dependencies (no install scripts)"
cd "$RELEASE_DIR"
npm ci --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error
npm audit --omit=dev --audit-level=high || fail "npm audit reported high/critical vulnerabilities"
chown -R root:gather "$RELEASE_DIR"
chmod -R u=rwX,g=rX,o= "$RELEASE_DIR"
install -d -o root -g gather -m 0750 /opt/gather /opt/gather/bin /opt/gather/releases
install -o root -g gather -m 0750 "$RELEASE_DIR/deploy/bin/gather-start" /opt/gather/bin/gather-start

step "MySQL administrator access (temporary IAM permission must be granted)"
ADMIN_PASSWORD="$(secret_field "$ADMIN_SECRET" password 2>/dev/null)" ||
  fail "cannot read $ADMIN_SECRET; run 'deploy/aws/cloudshell.sh grant-admin' in CloudShell first"
ADMIN_USER="$(secret_field "$ADMIN_SECRET" username)"
client_cnf "$WORK/admin.cnf" "${ADMIN_USER:-root}" "$ADMIN_PASSWORD"
unset ADMIN_PASSWORD
admin() { mysql --defaults-extra-file="$WORK/admin.cnf" --batch --skip-column-names "$@"; }
admin -e 'SELECT 1' >/dev/null || fail "administrator login failed"

step "MySQL TLS certificate valid for 127.0.0.1 / localhost"
# Reuse whatever certificate MySQL is serving if it already verifies for 127.0.0.1 (the backup job pins its CA).
datadir="$(admin -e 'SELECT @@datadir')"
abs() { [[ "$1" == /* ]] && echo "$1" || echo "$datadir$1"; }
live_cert="$(abs "$(admin -e 'SELECT @@ssl_cert')")"; live_ca="$(abs "$(admin -e 'SELECT @@ssl_ca')")"
if openssl verify -CAfile "$live_ca" -verify_ip 127.0.0.1 "$live_cert" >/dev/null 2>&1 \
   && openssl x509 -in "$live_cert" -noout -checkend 2592000 >/dev/null; then
  echo "MySQL already serves $live_cert, valid for 127.0.0.1 for 30+ days; reusing CA $live_ca"
  install -d -o root -g root -m 0755 /etc/gather
  install -o root -g gather -m 0640 "$live_ca" "$CA_FILE"
else
  install -d -m 0700 "$CA_KEY_DIR"
  if [[ ! -f "$CA_KEY_DIR/ca-key.pem" ]]; then
    openssl req -x509 -newkey rsa:3072 -nodes -days 3650 -subj "/CN=Gather MySQL local CA" \
      -keyout "$CA_KEY_DIR/ca-key.pem" -out "$CA_KEY_DIR/ca.pem" 2>/dev/null
  fi
  install -d -o root -g mysql -m 0750 "$TLS_DIR"
  openssl req -newkey rsa:3072 -nodes -subj "/CN=localhost" -keyout "$WORK/server-key.pem" -out "$WORK/server.csr" 2>/dev/null
  printf 'subjectAltName=IP:127.0.0.1,DNS:localhost\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n' > "$WORK/ext.cnf"
  openssl x509 -req -in "$WORK/server.csr" -CA "$CA_KEY_DIR/ca.pem" -CAkey "$CA_KEY_DIR/ca-key.pem" -CAcreateserial \
    -days 825 -extfile "$WORK/ext.cnf" -out "$WORK/server-cert.pem" 2>/dev/null
  install -o root -g mysql -m 0640 "$CA_KEY_DIR/ca.pem" "$TLS_DIR/ca.pem"
  install -o root -g mysql -m 0644 "$WORK/server-cert.pem" "$TLS_DIR/server-cert.pem"
  install -o mysql -g mysql -m 0400 "$WORK/server-key.pem" "$TLS_DIR/server-key.pem"
  admin -e "SET PERSIST ssl_ca='$TLS_DIR/ca.pem'; SET PERSIST ssl_cert='$TLS_DIR/server-cert.pem'; SET PERSIST ssl_key='$TLS_DIR/server-key.pem'; ALTER INSTANCE RELOAD TLS;"
  echo "issued new server certificate and reloaded MySQL TLS"
  # /etc/gather stays 0755: MySQL may keep its own TLS files in a subdirectory here. Files inside are individually restricted.
  install -d -o root -g root -m 0755 /etc/gather
  install -o root -g gather -m 0640 "$TLS_DIR/ca.pem" "$CA_FILE"
fi

step "Database schema"
admin -e "CREATE DATABASE IF NOT EXISTS \`$DB_NAME\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci"
existing="$(admin -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='$DB_NAME'")"
if [[ "$existing" == 0 ]]; then
  admin "$DB_NAME" < "$RELEASE_DIR/db/schema.sql"
  echo "imported db/schema.sql (structure only)"
else echo "schema already present ($existing tables/views); not re-importing"; fi
# db/schema.sql already contains migrations 001-007; record them so the app's startup check passes.
admin "$DB_NAME" -e "INSERT IGNORE INTO schema_migration (migration_name) VALUES
  ('001_add_user_profile_details.sql'),('002_count_pending_bookings_in_budget.sql'),('003_share_host_contact_with_invitees.sql'),
  ('004_add_invitation_reminders.sql'),('005_account_security_lifecycle.sql'),('006_login_protection.sql'),('007_invitation_quota.sql')"
admin -e "SELECT CONCAT(SUM(table_type='BASE TABLE'),' tables, ',SUM(table_type='VIEW'),' views') FROM information_schema.tables WHERE table_schema='$DB_NAME';
  SELECT CONCAT(COUNT(*),' procedures') FROM information_schema.routines WHERE routine_schema='$DB_NAME';
  SELECT CONCAT(COUNT(*),' triggers') FROM information_schema.triggers WHERE trigger_schema='$DB_NAME';"
rm -f "$WORK/admin.cnf"

step "Verify the app account: verified TLS to 127.0.0.1, sees the schema, cannot change structure"
APP_PASSWORD="$(secret_field "$APP_SECRET" password)"
APP_USER="$(secret_field "$APP_SECRET" username)"; APP_USER="${APP_USER:-gather_app}"
client_cnf "$WORK/app.cnf" "$APP_USER" "$APP_PASSWORD" "host=127.0.0.1" "ssl-mode=VERIFY_IDENTITY" "ssl-ca=$CA_FILE"
mysql --defaults-extra-file="$WORK/app.cnf" --batch --skip-column-names "$DB_NAME" \
  -e "SHOW STATUS LIKE 'Ssl_version'; SELECT COUNT(*) FROM v_event_budget_summary; SELECT COUNT(*) FROM v_invitee_event;" || fail "app account check failed"
if mysql --defaults-extra-file="$WORK/app.cnf" "$DB_NAME" -e "CREATE TABLE __gather_privilege_probe (id INT)" 2>/dev/null; then
  mysql --defaults-extra-file="$WORK/app.cnf" "$DB_NAME" -e "DROP TABLE __gather_privilege_probe" 2>/dev/null || true
  fail "$APP_USER can create tables; it should have DML + EXECUTE only"
fi
echo "$APP_USER cannot create tables (expected)"
runuser -u gather -- env -i PATH=/usr/bin:/bin DB_HOST=127.0.0.1 DB_PORT=3306 DB_NAME="$DB_NAME" DB_USER="$APP_USER" DB_PASSWORD="$APP_PASSWORD" \
  DB_SSL=true DB_SSL_REJECT_UNAUTHORIZED=true DB_SSL_CA_FILE="$CA_FILE" node "$RELEASE_DIR/scripts/check-security-schema.js" || fail "security schema check failed"
unset APP_PASSWORD
rm -f "$WORK/app.cnf"

step "Runtime configuration (/etc/gather/gather.env; non-secret)"
if [[ ! -f /etc/gather/gather.env ]]; then
  cat > /etc/gather/gather.env <<'EOF'
# Non-secret deployment values. deploy/launch.sh fills in the domain values.
AWS_REGION=ap-southeast-2
DB_HOST=127.0.0.1
DB_PORT=3306
DB_NAME=gather
ACCOUNT_SECURITY_SCHEMA_VERSION=7
CLIENT_ORIGIN=https://domain-not-configured.invalid
APP_BASE_URL=https://domain-not-configured.invalid
INVITATION_FROM_EMAIL=
EOF
  echo "created"
else echo "kept existing file"; fi
chown root:gather /etc/gather/gather.env; chmod 0640 /etc/gather/gather.env

step "systemd service (installed, NOT enabled or started)"
install -o root -g root -m 0644 "$RELEASE_DIR/deploy/systemd/gather.service" /etc/systemd/system/gather.service
for unit in gather-certbot-renew.service gather-certbot-renew.timer; do
  install -o root -g root -m 0644 "$RELEASE_DIR/deploy/systemd/$unit" "/etc/systemd/system/$unit"
done
systemctl daemon-reload
systemd-analyze verify /etc/systemd/system/gather.service 2>&1 | grep -v 'gather.env' || true

step "Nginx: default-deny only (left in its current enabled/started state)"
install -o root -g root -m 0644 "$RELEASE_DIR/deploy/nginx/00-default-deny.conf" /etc/nginx/conf.d/00-default-deny.conf
install -d -o root -g root -m 0755 /var/www/letsencrypt
nginx -t

step "Activate release"
ln -sfn "$RELEASE_DIR" /opt/gather/current.new && mv -T /opt/gather/current.new /opt/gather/current
echo "/opt/gather/current -> $(readlink /opt/gather/current)"

step "Backup job compatibility with the new MySQL certificate"
for timer in $(systemctl list-unit-files --type=timer --no-legend | awk '{print $1}' | grep -i backup || true); do
  service="${timer%.timer}.service"
  echo "found $timer; run 'systemctl start $service && journalctl -u $service -n 20' to confirm it still connects"
  exec_path="$(systemctl show -p ExecStart --value "$service" | sed -n 's/.*path=\([^ ;]*\).*/\1/p')"
  [[ -n "$exec_path" && -f "$exec_path" ]] && grep -qE 'ssl-ca|ssl_ca' "$exec_path" &&
    echo "WARNING: $exec_path pins a MySQL CA; point it at $CA_FILE"
done

printf '\nPROVISION_OK. Next: revoke the temporary admin permission (cloudshell.sh revoke-admin).\n'
printf 'The app is NOT running and nothing new is public. Run deploy/launch.sh after DNS and email are ready.\n'
