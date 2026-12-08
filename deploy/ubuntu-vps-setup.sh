#!/usr/bin/env bash
# =============================================================================
# SakuraPay — Ubuntu 24.04 LTS Production VPS Preparation Script
# Run as root or sudo user on a fresh Ubuntu VPS.
# =============================================================================
set -euo pipefail

APP_USER="sakurapay"
APP_DIR="/opt/sakurapay"

echo "[1/7] Updating system packages and installing base dependencies..."
apt-get update -y
apt-get install -y curl gnupg2 ca-certificates lsb-release ufw fail2ban nginx certbot python3-certbot-nginx postgresql postgresql-contrib redis-server

echo "[2/7] Configuring UFW firewall (SSH, HTTP, HTTPS only)..."
ufw default deny incoming
ufw default allow outgoing
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

echo "[3/7] Installing Node.js 22 LTS and PM2..."
if ! command -v node >/dev/null 2>&1; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
npm install -g pm2

echo "[4/7] Hardening Redis (localhost bind + AOF persistence)..."
sed -i 's/^# *bind .*/bind 127.0.0.1 ::1/' /etc/redis/redis.conf
sed -i 's/^appendonly .*/appendonly yes/' /etc/redis/redis.conf
systemctl enable redis-server
systemctl restart redis-server

echo "[5/7] Enabling PostgreSQL..."
systemctl enable postgresql
systemctl start postgresql

echo "[6/7] Creating unprivileged application user and directories..."
if ! id "${APP_USER}" >/dev/null 2>&1; then
  useradd --system --create-home --shell /bin/bash "${APP_USER}"
fi
mkdir -p "${APP_DIR}" /var/backups/sakurapay /var/log/sakurapay
chown -R "${APP_USER}:${APP_USER}" "${APP_DIR}" /var/backups/sakurapay /var/log/sakurapay
chmod 700 /var/backups/sakurapay

echo "[7/7] Enabling Fail2Ban & Nginx..."
systemctl enable fail2ban
systemctl restart fail2ban
systemctl enable nginx

echo "Ubuntu VPS baseline prepared. Next steps: configure PostgreSQL credentials, .env (chmod 600), Nginx vhosts, and Certbot SSL."
