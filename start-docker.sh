#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
umask 077
docker info >/dev/null
docker compose version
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
docker compose up -d --build --wait --wait-timeout 90 || {
 docker compose logs --tail=30 monitor
 exit 1
}
echo "Панель http://127.0.0.1:8187/preview.html#admin"
echo "Коды первого входа — docker compose exec monitor cat /var/lib/encaps/initial-admin.txt /var/lib/encaps/operator.txt"
echo "Откройте Диагностику и проверьте связь с БД и время показаний."
