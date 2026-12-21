#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ $EUID -eq 0 ]]; then echo "Запустите от обычного пользователя с правом sudo"; exit 1; fi
command -v dotnet >/dev/null || { echo "Установите .NET SDK 10"; exit 1; }
dotnet_bin=$(readlink -f "$(command -v dotnet)")
if [[ "$dotnet_bin" != /usr/* && "$dotnet_bin" != /opt/* ]]; then echo "Нужен системный .NET SDK в /usr или /opt"; exit 1; fi
build=$(mktemp -d)
trap 'rm -rf -- "$build"' EXIT
dotnet publish Monitor.csproj -c Release -o "$build" --no-self-contained
sudo -v
if ! id -u encaps-monitor >/dev/null 2>&1; then
 sudo useradd --system --user-group --home-dir /var/lib/encaps-monitor --shell /usr/sbin/nologin encaps-monitor
fi
sudo install -d -m 700 -o encaps-monitor -g encaps-monitor /var/lib/encaps-monitor
if ! sudo test -f /etc/encaps-monitor.env || [[ ${1:-} == --configure ]]; then
 read -rp "Сервер PostgreSQL [ads40.ru] " host
 read -rp "Порт [5432] " port
 read -rp "База [bms_test] " db
 read -rp "Пользователь БД " login
 read -rsp "Пароль БД " pass; echo
 read -rp "SSL [require], verifyfull или disable для локальной БД " ssl
 [[ -n "$login" && -n "$pass" ]] || { echo "Укажите пользователя и пароль"; exit 1; }
 env_entry(){
  local val="$2"
  val=${val//\\/\\\\}
  val=${val//\"/\\\"}
  printf '%s="%s"\n' "$1" "$val"
 }
 umask 077
 {
  env_entry ENCAPS_PG_HOST "${host:-ads40.ru}"
  env_entry ENCAPS_PG_PORT "${port:-5432}"
  env_entry ENCAPS_PG_DATABASE "${db:-bms_test}"
  env_entry ENCAPS_PG_USER "$login"
  env_entry ENCAPS_PG_PASSWORD "$pass"
  env_entry ENCAPS_PG_SSL "${ssl:-require}"
 } > "$build/.install.env"
 sudo install -m 600 "$build/.install.env" /etc/encaps-monitor.env
 rm -f -- "$build/.install.env"
 unset pass
fi
sudo install -d -m 755 /opt/encaps-monitor
if sudo systemctl is-active --quiet encaps-monitor.service; then sudo systemctl stop encaps-monitor.service; fi
sudo cp -R "$build/"* /opt/encaps-monitor/
sudo chmod -R a+rX /opt/encaps-monitor
sudo tee /etc/systemd/system/encaps-monitor.service >/dev/null <<UNIT
[Unit]
Description=Encaps Monitor
After=network-online.target
Wants=network-online.target

[Service]
User=encaps-monitor
Group=encaps-monitor
WorkingDirectory=/opt/encaps-monitor
Environment=ENCAPS_DATA_DIR=/var/lib/encaps-monitor
Environment=HOME=/var/lib/encaps-monitor
EnvironmentFile=/etc/encaps-monitor.env
ExecStart=$dotnet_bin /opt/encaps-monitor/Monitor.dll
Restart=on-failure
RestartSec=5
UMask=0077
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ReadWritePaths=/var/lib/encaps-monitor

[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload
sudo systemctl enable encaps-monitor.service
sudo systemctl restart encaps-monitor.service
for i in {1..20}; do
 if curl -fs http://127.0.0.1:8187/api/state >/dev/null; then
  echo "http://127.0.0.1:8187/preview.html"
  echo "Первые коды: sudo cat /var/lib/encaps-monitor/{initial-admin,operator}.txt"
  exit 0
 fi
 sleep 1
done
sudo journalctl -u encaps-monitor -n 25 --no-pager
exit 1
