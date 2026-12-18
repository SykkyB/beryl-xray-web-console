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
# touched. Previous config (and the previous binary, when the overlay has room
# for both: Beryl AX with its 140 MB overlay doesn't) go to
# /usr/share/sing-box-rollback/. The previous binary is also in every router
# backup taken before the update (scripts/backup.sh).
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

BIN="$DIR/$NAME/sing-box"
BIN_SHA="$(shasum -a 256 "$BIN" | cut -d' ' -f1)"

# Try it from RAM first: nothing on flash changes if it can't run here.
echo ">>> trying the new binary on $TARGET (in /tmp)"
ssh "$TARGET" 'cat > /tmp/sing-box.new && chmod 755 /tmp/sing-box.new' < "$BIN"

ssh "$TARGET" BIN_SHA="$BIN_SHA" /bin/sh <<'REMOTE'
set -eu
trap 'rm -f /tmp/sing-box.new /usr/bin/sing-box.new' EXIT
NEW=/tmp/sing-box.new
CONF=/etc/sing-box/config.json
R=/usr/share/sing-box-rollback
sum() { sha256sum "$1" | cut -d' ' -f1; }

[ "$(sum $NEW)" = "$BIN_SHA" ] || { echo "checksum mismatch after upload" >&2; exit 1; }
$NEW version | head -1
[ ! -f $CONF ] || $NEW check -c $CONF

kb() { du -k "$1" 2>/dev/null | cut -f1; }
free_kb() { df -k /overlay | awk 'NR==2 {print $4}'; }
new_kb=$(kb $NEW)
old_kb=0; [ ! -f /usr/bin/sing-box ] || old_kb=$(kb /usr/bin/sing-box)
# New and old binaries exist side by side until the final rename.
if [ "$(free_kb)" -lt $((new_kb + 4096)) ]; then
	echo "not enough space on /overlay: $(free_kb) KB free, need $((new_kb + 4096))" >&2
	exit 1
fi

mkdir -p $R && chmod 700 $R
[ ! -f $CONF ] || cp -p $CONF $R/config.json
if [ "$old_kb" -gt 0 ]; then
	if [ "$(free_kb)" -gt $((new_kb + old_kb + 20480)) ]; then
		cp -p /usr/bin/sing-box $R/sing-box
	else
		rm -f $R/sing-box
		echo "==> overlay too small to keep the old binary on the router; it is in the pre-update backups"
	fi
fi

cp $NEW /usr/bin/sing-box.new
chmod 755 /usr/bin/sing-box.new
[ "$(sum /usr/bin/sing-box.new)" = "$BIN_SHA" ] || { echo "checksum mismatch on flash" >&2; exit 1; }
mv /usr/bin/sing-box.new /usr/bin/sing-box
sync
# Only restart what was running: the side switch may be OFF on purpose.
if pidof sing-box >/dev/null; then
	/etc/init.d/sing-box restart
	echo "==> restarted"
else
	echo "==> installed (service was not running, left as is)"
fi
df -h /overlay | tail -1
REMOTE
echo ">>> done"
