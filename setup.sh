#!/usr/bin/env bash
# Installs Node 22 and Caddy next to the app, then runs both as systemd services.
# Run from the repository root on an Ubuntu host with sudo, after editing Caddyfile
# (or running scripts/set-domain.py) and creating .env from .env.example.
set -euo pipefail
APP=$(pwd)
NAME=${NAME:-aula}
test -f "$APP/server.mjs" && test -f "$APP/.env"
mkdir -p bin data caddy-data

if [ ! -x node/bin/node ]; then
  V=$(curl -fsSL https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt | grep -o 'node-v22[^ ]*-linux-x64.tar.xz' | head -1)
  curl -fsSLO "https://nodejs.org/dist/latest-v22.x/$V"
  curl -fsSL https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt | grep " $V\$" | sha256sum -c -
  mkdir -p node && tar xJf "$V" -C node --strip-components=1 && rm "$V"
fi
node/bin/node -v

if [ ! -x bin/caddy ]; then
  TAG=$(curl -fsSL https://api.github.com/repos/caddyserver/caddy/releases/latest | grep -o '"tag_name": *"[^"]*"' | cut -d'"' -f4)
  VER=${TAG#v}
  F="caddy_${VER}_linux_amd64.tar.gz"
  curl -fsSLO "https://github.com/caddyserver/caddy/releases/download/$TAG/$F"
  curl -fsSL "https://github.com/caddyserver/caddy/releases/download/$TAG/caddy_${VER}_checksums.txt" | grep " $F\$" | sha512sum -c -
  tar xzf "$F" caddy && mv caddy bin/caddy && rm "$F"
fi
bin/caddy version

sudo tee "/etc/systemd/system/$NAME.service" >/dev/null <<EOF
[Unit]
Description=Aula - votacao ao vivo
After=network-online.target
[Service]
User=$USER
WorkingDirectory=$APP
EnvironmentFile=$APP/.env
ExecStart=$APP/node/bin/node $APP/server.mjs
Restart=always
RestartSec=2
[Install]
WantedBy=multi-user.target
EOF

sudo tee "/etc/systemd/system/$NAME-caddy.service" >/dev/null <<EOF
[Unit]
Description=Aula - Caddy HTTPS
After=network-online.target $NAME.service
[Service]
User=$USER
WorkingDirectory=$APP
Environment=XDG_DATA_HOME=$APP/caddy-data
Environment=XDG_CONFIG_HOME=$APP/caddy-data
AmbientCapabilities=CAP_NET_BIND_SERVICE
ExecStart=$APP/bin/caddy run --config $APP/Caddyfile --adapter caddyfile
ExecReload=$APP/bin/caddy reload --config $APP/Caddyfile --adapter caddyfile
Restart=always
RestartSec=2
[Install]
WantedBy=multi-user.target
EOF

if command -v ufw >/dev/null; then
  sudo ufw allow 80/tcp comment "$NAME"
  sudo ufw allow 443/tcp comment "$NAME"
fi
sudo systemctl daemon-reload
sudo systemctl enable --now "$NAME.service" "$NAME-caddy.service"
sleep 3
systemctl is-active "$NAME" "$NAME-caddy"
curl -fsS http://127.0.0.1:8787/api/health
