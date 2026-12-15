#!/bin/bash
# Go-live, run as root after provision.sh, once the domain's DNS A record points at this instance's Elastic IP
# and the Resend sender is verified:
#   sudo bash /opt/gather/current/deploy/launch.sh <domain> <from-email> [letsencrypt-contact-email]
# Issues a Let's Encrypt certificate, enables HTTPS in Nginx and starts the app.
set -euo pipefail
umask 077

DOMAIN="${1:-}"; FROM_EMAIL="${2:-}"; CONTACT="${3:-}"
REGION="${AWS_REGION:-ap-southeast-2}"
PREFIX=/gather/production
DEPLOY="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

step() { printf '\n== %s\n' "$*"; }
fail() { printf 'LAUNCH_FAILED: %s\n' "$*" >&2; exit 1; }
parameter() { aws ssm get-parameter --region "$REGION" --name "$PREFIX/$1" --with-decryption --query Parameter.Value --output text; }

step "Pre-flight checks"
[[ $EUID -eq 0 ]] || fail "run as root (sudo)"
[[ "$DOMAIN" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$ ]] || fail "usage: launch.sh <domain> <from-email> [contact-email]"
[[ "$FROM_EMAIL" =~ ^[^@[:space:]]+@[^@[:space:]]+$ ]] || fail "invalid sender email"
[[ -L /opt/gather/current && -f /etc/gather/gather.env ]] || fail "run provision.sh first"
email_secret=resend-api-key; grep -q '^SMTP_HOST=.' /etc/gather/gather.env && email_secret=smtp-password
for name in jwt-secret healthcheck-token "$email_secret"; do
  parameter "$name" >/dev/null 2>&1 || fail "SSM parameter $PREFIX/$name missing or unreadable; run cloudshell.sh params"
done
TOKEN="$(curl -fsS -X PUT -H 'X-aws-ec2-metadata-token-ttl-seconds: 60' http://169.254.169.254/latest/api/token)"
PUBLIC_IP="$(curl -fsS -H "X-aws-ec2-metadata-token: $TOKEN" http://169.254.169.254/latest/meta-data/public-ipv4)"
RESOLVED="$(getent ahostsv4 "$DOMAIN" | awk 'NR==1{print $1}')"
[[ "$RESOLVED" == "$PUBLIC_IP" ]] || fail "$DOMAIN resolves to '${RESOLVED:-nothing}', expected $PUBLIC_IP; fix the DNS A record and wait for it to propagate"

step "Certbot (isolated Python environment)"
if [[ ! -x /opt/certbot/bin/certbot ]]; then
  dnf install -y -q python3 python3-pip >/dev/null
  python3 -m venv /opt/certbot
  /opt/certbot/bin/pip install -q --upgrade pip certbot
fi
/opt/certbot/bin/certbot --version

step "Stage 1: answer ACME challenges on port 80"
if [[ ! -f "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" ]]; then
  sed "s/__DOMAIN__/$DOMAIN/g" "$DEPLOY/nginx/gather-acme.conf.template" > /etc/nginx/conf.d/gather.conf
  chmod 0644 /etc/nginx/conf.d/gather.conf
  nginx -t
  systemctl enable --now nginx
  systemctl reload nginx
  contact_args=(--register-unsafely-without-email); [[ -n "$CONTACT" ]] && contact_args=(--email "$CONTACT")
  /opt/certbot/bin/certbot certonly --non-interactive --agree-tos "${contact_args[@]}" --webroot -w /var/www/letsencrypt -d "$DOMAIN"
else echo "certificate already exists"; fi

step "Stage 2: HTTPS site"
sed "s/__DOMAIN__/$DOMAIN/g" "$DEPLOY/nginx/gather.conf.template" > /etc/nginx/conf.d/gather.conf
chmod 0644 /etc/nginx/conf.d/gather.conf
nginx -t
systemctl enable --now nginx
systemctl reload nginx
systemctl enable --now gather-certbot-renew.timer

step "App runtime configuration"
sed -i -e "s|^CLIENT_ORIGIN=.*|CLIENT_ORIGIN=https://$DOMAIN|" -e "s|^APP_BASE_URL=.*|APP_BASE_URL=https://$DOMAIN|" \
  -e "s|^INVITATION_FROM_EMAIL=.*|INVITATION_FROM_EMAIL=$FROM_EMAIL|" /etc/gather/gather.env
grep -E '^(CLIENT_ORIGIN|APP_BASE_URL|INVITATION_FROM_EMAIL)=' /etc/gather/gather.env

step "Start the app"
systemctl enable gather
systemctl restart gather
for attempt in $(seq 1 30); do
  code="$(curl -s -o /dev/null -w '%{http_code}' -H @<(printf 'Authorization: Bearer %s' "$(parameter healthcheck-token)") http://127.0.0.1:5000/api/health || true)"
  [[ "$code" == 200 ]] && break
  sleep 2
done
[[ "$code" == 200 ]] || { journalctl -u gather -n 40 --no-pager; fail "app health check returned ${code:-no response}"; }
echo "local health check: 200"

step "Public checks"
curl -fsS -o /dev/null -w 'https://%{url.host} -> %{http_code}\n' "https://$DOMAIN/"
echo "http -> $(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' "http://$DOMAIN/")"
echo "health without token -> $(curl -s -o /dev/null -w '%{http_code}' "https://$DOMAIN/api/health") (expect 404)"
echo "api docs -> $(curl -s -o /dev/null -w '%{http_code}' "https://$DOMAIN/api-docs") (expect 404)"
echo "bare IP -> $(curl -s -o /dev/null -w '%{http_code}' "http://$PUBLIC_IP/" || true) (expect 000: connection closed)"

printf '\nLAUNCH_OK: https://%s is live. Work through docs/POST_DEPLOYMENT_CHECKLIST.md "Verify after deployment".\n' "$DOMAIN"
