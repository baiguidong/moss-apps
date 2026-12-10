set -euo pipefail
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cd "$work"
apt-get update
apt-get install -y ca-certificates curl openssl
case "$(dpkg --print-architecture)" in
  amd64) arch=amd64; digest="$amd64_digest" ;;
  arm64) arch=arm64; digest="$arm64_digest" ;;
  *) echo '请选择 amd64 或 arm64 的 Ubuntu/Debian 服务器。'; exit 1 ;;
esac
pkg="frp_${version}_linux_${arch}"
curl --proto '=https' --fail --show-error --silent --location --retry 3 \
  "https://github.com/fatedier/frp/releases/download/v${version}/${pkg}.tar.gz" -o frp.tar.gz
printf '%s  frp.tar.gz\n' "$digest" | sha256sum -c -
tar -xzf frp.tar.gz "$pkg/frps"
mkdir -p "bin/$(uname -m)"
mv "$pkg/frps" "bin/$(uname -m)/frps"
