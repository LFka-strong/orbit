#!/bin/sh
# Установка сайта Orbit на VPS с Ubuntu или Debian. Запуск из папки с файлами сайта: sudo sh install.sh
set -eu
PORT="${PORT:-8765}"
HOST="${HOST:-127.0.0.1}"  # только для nginx на этом же сервере; 0.0.0.0 откроет порт наружу
command -v python3 >/dev/null || { apt-get update && apt-get install -y python3; }
python3 -c 'import sys; sys.exit(sys.version_info < (3, 9))' || { echo "Нужен Python 3.9 или новее"; exit 1; }
id fantikprop >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin fantikprop
install -d -m 755 /opt/fantikprop
install -m 644 orbit_site.py terminal.html /opt/fantikprop/
cat > /etc/systemd/system/fantikprop.service <<UNIT
[Unit]
Description=Orbit site
After=network-online.target
Wants=network-online.target

[Service]
User=fantikprop
WorkingDirectory=/opt/fantikprop
Environment=HOST=$HOST PORT=$PORT PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
ExecStart=/usr/bin/python3 orbit_site.py
Restart=always
RestartSec=3
MemoryMax=400M
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable fantikprop
systemctl restart fantikprop
sleep 3
systemctl --no-pager --lines=5 status fantikprop
