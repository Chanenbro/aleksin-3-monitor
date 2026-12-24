#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
umask 077
[[ $(uname -m) == x86_64 ]] || { echo "Требуется Linux x86-64"; exit 1; }
docker info >/dev/null
docker compose version
sha256sum -c SHA256SUMS
docker load -i aleksin-3-monitor.tar
if [[ ! -f .env || ${1:-} == --configure ]]; then
 echo "PostgreSQL 192.168.1.10:5432 / bms · пользователь bms · SSL disable"
 IFS= read -rsp "Пароль БД " pass
 echo
 [[ -n "$pass" ]] || { echo "Пароль не может быть пустым"; exit 1; }
 emit(){
  local value="$2"
  value=${value//\\/\\\\}
  value=${value//\"/\\\"}
  value=${value//\$/\$\$}
  printf '%s="%s"\n' "$1" "$value"
 }
 tmp=$(mktemp .env.XXXXXX)
 trap 'rm -f -- "$tmp"' EXIT
 {
  emit ENCAPS_PG_HOST 192.168.1.10
  emit ENCAPS_PG_PORT 5432
  emit ENCAPS_PG_DATABASE bms
  emit ENCAPS_PG_USER bms
  emit ENCAPS_PG_PASSWORD "$pass"
  emit ENCAPS_PG_SSL disable
 } > "$tmp"
 unset pass
 mv -- "$tmp" .env
fi
docker compose config -q
docker compose up -d --no-build --pull never
for i in {1..30}; do
 if (exec 3<>/dev/tcp/127.0.0.1/8187 || exit 1; printf 'GET /api/state HTTP/1.1\r\nHost: 127.0.0.1:8187\r\nConnection: close\r\n\r\n' >&3; read -r -t 3 line <&3; [[ "$line" == *"200 OK"* ]]) 2>/dev/null; then
  echo "Откройте http://127.0.0.1:8187/preview.html#admin"
  echo "Первые коды: docker compose exec monitor cat /var/lib/encaps/initial-admin.txt /var/lib/encaps/operator.txt"
  echo "В разделе Диагностика проверьте время поступления данных."
  exit 0
 fi
 sleep 1
done
docker compose logs --tail=30 monitor
exit 1
