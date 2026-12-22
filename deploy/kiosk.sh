#!/usr/bin/env bash
set -euo pipefail
umask 077
script=$(readlink -f "${BASH_SOURCE[0]}")
url=http://127.0.0.1:8187/preview.html
base="$HOME/.local/share/encaps-kiosk"
desktop="${XDG_CONFIG_HOME:-$HOME/.config}/autostart"
if [[ $EUID -eq 0 ]]; then
 echo "Выполните скрипт без sudo от имени пользователя рабочего стола." >&2; exit 1
fi
choose_browser(){
 local name
 for name in chromium chromium-browser google-chrome-stable google-chrome microsoft-edge-stable microsoft-edge firefox firefox-esr; do
  if command -v "$name" >/dev/null; then command -v "$name"; return; fi
 done
 echo "Не найден Chromium, Chrome, Edge или Firefox" >&2; return 1
}
ready(){
 (exec 3<>/dev/tcp/127.0.0.1/8187 || exit 1
 printf 'GET /api/state HTTP/1.1\r\nHost: 127.0.0.1:8187\r\nConnection: close\r\n\r\n' >&3
 read -r -t 3 line <&3 && [[ "$line" == *"200 OK"* ]]) 2>/dev/null
}
if [[ ${1:-} == --run ]]; then
 browser=$(cat "$base/browser")
 [[ -x "$browser" ]] || browser=$(choose_browser)
 if command -v flock >/dev/null; then
  exec 9>"$base/launch.lock"
  flock -n 9 || exit 0
 fi
 until ready; do sleep 2; done
 case "${browser##*/}" in
  firefox*) exec "$browser" --kiosk --private-window "$url" ;;
  *) exec "$browser" --kiosk --no-first-run --no-default-browser-check --disable-session-crashed-bubble --user-data-dir="$HOME/EncapsKioskProfile" "$url" ;;
 esac
fi
if [[ ${1:-} == --restore ]]; then
 file=$(cat "$base/target")
 [[ "$file" == "$desktop/"*.desktop && -f "$base/original" ]] || exit 1
 cp -p "$base/original" "$file"
 echo "Восстановлено: $file"
 exit 0
fi
if [[ ${1:-} != --browser-only ]]; then
 command -v systemctl >/dev/null || { echo "Для Docker нужен автозапуск через систему инициализации"; exit 1; }
 if ! systemctl is-enabled --quiet docker.service || ! systemctl is-active --quiet docker.service; then
  sudo systemctl enable --now docker.service
 fi
 docker info >/dev/null
 cd "$(dirname "$script")"
 if [[ ! -f compose.yaml && -f ../compose.yaml ]]; then cd ..; fi
 if [[ -f .env && -f compose.yaml ]]; then
  docker compose up -d --no-build --pull never
 else
  echo "Сначала выполните bash start-offline.sh в распакованном комплекте"; exit 1
 fi
fi
browser=$(choose_browser)
mkdir -p "$base"
if [[ "$script" != "$base/kiosk.sh" ]]; then install -m 700 "$script" "$base/kiosk.sh"; fi
command_line="Exec=/bin/bash \"$base/kiosk.sh\" --run"
files=()
shopt -s nullglob
for f in "$desktop"/*.desktop; do
 if grep -Fq 'X-Encaps-Kiosk=true' "$f"; then
  echo "Киоск уже настроен: $f"; exit 0
 fi
 if ! grep -Eiq '^(Hidden=true|X-GNOME-Autostart-enabled=false)' "$f" &&
  grep -Eq '^Exec=([^ ]*/)?(chromium(-browser)?|google-chrome(-stable)?|microsoft-edge(-stable)?|firefox(-esr)?)( |$)' "$f"; then
  files+=("$f")
 fi
done
printf '%s\n' "$browser" > "$base/browser"
echo 'Команда запуска вместо прежнего браузера:'
echo "bash \"$base/kiosk.sh\" --run"
if (( ${#files[@]} != 1 )); then
 echo "Найдено записей браузера: ${#files[@]}. Автозагрузка не изменена, чтобы не создавать второе окно."
 printf '%s\n' "${files[@]}"
 exit 2
fi
file=${files[0]}
[[ ! -L "$file" ]] || { echo "Запись является ссылкой, замените команду вручную"; exit 2; }
line=$(grep -m1 '^Exec=' "$file")
echo "$file"
echo "$line"
read -rp 'Заменить эту команду на запуск мнемосхемы? [y/N] ' answer
[[ "$answer" == y || "$answer" == Y || "$answer" == да ]] || exit 2
cmd=${line#Exec=}; cmd=${cmd%% *}
browser=$(command -v "$cmd")
printf '%s\n' "$browser" > "$base/browser"
printf '%s\n' "$file" > "$base/target"
cp -p "$file" "$base/original"
tmp=$(mktemp "$desktop/.encaps.XXXXXX")
trap 'rm -f -- "$tmp"' EXIT
while IFS= read -r row || [[ -n "$row" ]]; do
 if [[ "$row" == "$line" ]]; then
  printf '%s\n' "$command_line" "X-Encaps-Kiosk=true"
  line='__replaced__'
 else printf '%s\n' "$row"; fi
done < "$file" > "$tmp"
chmod --reference="$file" "$tmp"
mv -- "$tmp" "$file"
echo "Киоск настроен. Проверка при следующем входе в рабочий стол."
