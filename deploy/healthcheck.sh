#!/usr/bin/env bash
set -eu
exec 3<>/dev/tcp/127.0.0.1/8187
printf 'GET /api/state HTTP/1.1\r\nHost: 127.0.0.1:8187\r\nConnection: close\r\n\r\n' >&3
IFS= read -r -t 3 status <&3
[[ "$status" == HTTP/*" 200 "* ]]