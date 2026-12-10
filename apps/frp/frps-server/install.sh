#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")"
umask 022
mkdir -p /usr/local/bin /etc/frp
[[ -e /usr/local/bin/frps ]] || cp -n --preserve=mode "bin/$(uname -m)/frps" /usr/local/bin/frps
id -u frps >/dev/null 2>&1 || useradd --system --user-group --no-create-home --shell /usr/sbin/nologin frps
if [[ ! -e /etc/frp/frps.toml ]]; then
  tmp=$(mktemp /etc/frp/.frps.XXXXXX); trap 'rm -f "$tmp"' EXIT
  token=$(openssl rand -hex 32)
  printf 's/{{GENERATE_TOKEN}}/%s/\n' "$token" | sed -f - frps.toml > "$tmp"
  chgrp frps "$tmp" && chmod 640 "$tmp"
  ln "$tmp" /etc/frp/frps.toml || test -f /etc/frp/frps.toml
fi
systemctl cat frps.service >/dev/null 2>&1 || cp -n frps.service /etc/systemd/system/frps.service
systemctl daemon-reload
systemctl enable --now frps.service
awk -F'"' '/^auth\.token *=/ {print $2; exit}' /etc/frp/frps.toml
