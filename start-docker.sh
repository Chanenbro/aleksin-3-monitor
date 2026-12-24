#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
umask 077
docker info >/dev/null
docker compose version
if [[ ! -f .env || ${1:-} == --configure ]]; then
 read -rp "Сервер PostgreSQL [localhost] " host
 read -rp "Порт [5432] " port
 read -rp "База [bms_test] " db
 read -rp "Пользователь БД " login
 read -rsp "Пароль БД " pass; echo
 read -rp "SSL [require], verifyfull или disable для локальной БД (включая собственный IP 192.168.1.10) " ssl
 [[ -n "$login" && -n "$pass" ]] || { echo "Укажите пользователя и пароль"; exit 1; }
 case "${ssl:-require}" in
  require|verifyfull) ;;
  disable) [[ ${host:-localhost} =~ ^(localhost|127\.0\.0\.1|::1|192\.168\.1\.10)$ ]] || { echo "Для удалённой БД нужен TLS"; exit 1; } ;;
  *) echo "Неверный режим SSL"; exit 1 ;;
 esac
 [[ ${port:-5432} =~ ^[0-9]{1,5}$ ]] && (( 10#${port:-5432} >= 1 && 10#${port:-5432} <= 65535 )) || { echo "Неверный порт"; exit 1; }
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
  emit ENCAPS_PG_HOST "${host:-localhost}"
  emit ENCAPS_PG_PORT "${port:-5432}"
  emit ENCAPS_PG_DATABASE "${db:-bms_test}"
  emit ENCAPS_PG_USER "$login"
  emit ENCAPS_PG_PASSWORD "$pass"
  emit ENCAPS_PG_SSL "${ssl:-require}"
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
