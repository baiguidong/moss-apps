#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")"
if (( $# > 2 )); then
  echo '用法: install.sh [bindPort [vhostHTTPSPort]]' >&2
  exit 2
fi
for port in "$@"; do
  if ! [[ $port =~ ^[1-9][0-9]{0,4}$ ]] || (( port > 65535 )); then
    echo '端口必须在 1 到 65535 之间' >&2
    exit 2
  fi
done
umask 022
mkdir -p /usr/local/bin /etc/frp
[[ -e /usr/local/bin/frps ]] || cp -n --preserve=mode "bin/$(uname -m)/frps" /usr/local/bin/frps
id -u frps >/dev/null 2>&1 || useradd --system --user-group --no-create-home --shell /usr/sbin/nologin frps
if [[ ! -e /etc/frp/frps.toml ]]; then
  tmp=$(mktemp /etc/frp/.frps.XXXXXX); trap 'rm -f "$tmp"' EXIT
  token=$(openssl rand -hex 32)
  {
    printf 's/{{GENERATE_TOKEN}}/%s/\n' "$token"
    if (( $# >= 1 )); then printf 's/^[#[:blank:]]*bindPort[[:blank:]]*=.*/bindPort = %s/\n' "$1"; fi
    if (( $# == 2 )); then printf 's/^[#[:blank:]]*vhostHTTPSPort[[:blank:]]*=.*/vhostHTTPSPort = %s/\n' "$2"; fi
  } | sed -f - frps.toml > "$tmp"
  chgrp frps "$tmp" && chmod 640 "$tmp"
  ln "$tmp" /etc/frp/frps.toml || test -f /etc/frp/frps.toml
fi
systemctl cat frps.service >/dev/null 2>&1 || cp -n frps.service /etc/systemd/system/frps.service
systemctl daemon-reload
systemctl enable --now frps.service
awk -F'"' '/^auth\.token *=/ {print $2; exit}' /etc/frp/frps.toml
