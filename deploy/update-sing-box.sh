#!/usr/bin/env bash
# Replace /usr/bin/sing-box on a Beryl router with a pinned upstream release.
#
# Usage:   deploy/update-sing-box.sh beryl
#
# Why: Xray >= 26.9.8 on the server side rejects Reality clients that don't
# send an X25519MLKEM768 key share ("reality verification failed" in
# /var/log/sing-box.log); sing-box 1.13.11 doesn't, 1.14.9 does. See
# https://github.com/SagerNet/sing-box/issues/4520
#
# Must be the -musl build: plain linux-arm64 is linked against glibc and
# fails on OpenWrt with a misleading "not found".
#
# The new binary has to run and accept the live config before the old one is
# touched. Previous binary + config: /usr/share/sing-box-rollback/.
set -euo pipefail

VERSION=1.14.9
SHA256=798cc2578d0dc756e7f0326dad9c9ec50dcfe9257cbfcda3c2cb09899e66ed06

[ $# -eq 1 ] || { echo "usage: $0 <ssh-target>" >&2; exit 2; }
TARGET="$1"

CUR="$(ssh "$TARGET" '/usr/bin/sing-box version 2>/dev/null | head -1' || true)"
echo ">>> $TARGET: ${CUR:-no working sing-box}"
if [ "$CUR" = "sing-box version $VERSION" ]; then
	echo ">>> already up to date"
	exit 0
fi

DIR="$(mktemp -d)"
trap 'rm -rf "$DIR"' EXIT
NAME="sing-box-$VERSION-linux-arm64-musl"
curl -fL --progress-bar -o "$DIR/a.tgz" \
	"https://github.com/SagerNet/sing-box/releases/download/v$VERSION/$NAME.tar.gz"
echo "$SHA256  $DIR/a.tgz" | shasum -a 256 -c -
tar -xzf "$DIR/a.tgz" -C "$DIR"

echo ">>> staging"
ssh "$TARGET" 'cat > /usr/bin/sing-box.new && chmod 755 /usr/bin/sing-box.new' < "$DIR/$NAME/sing-box"

ssh "$TARGET" /bin/sh <<'REMOTE'
set -eu
trap 'rm -f /usr/bin/sing-box.new' EXIT
/usr/bin/sing-box.new version | head -1
CONF=/etc/sing-box/config.json
R=/usr/share/sing-box-rollback
mkdir -p $R && chmod 700 $R
if [ -f $CONF ]; then
	/usr/bin/sing-box.new check -c $CONF
	cp -p $CONF $R/config.json
fi
[ ! -f /usr/bin/sing-box ] || cp -p /usr/bin/sing-box $R/sing-box
mv /usr/bin/sing-box.new /usr/bin/sing-box
# Only restart what was running: the side switch may be OFF on purpose.
if pidof sing-box >/dev/null; then
	/etc/init.d/sing-box restart
	echo "==> restarted"
else
	echo "==> installed (service was not running, left as is)"
fi
REMOTE
echo ">>> done"
