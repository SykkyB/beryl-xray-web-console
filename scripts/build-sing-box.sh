#!/usr/bin/env bash
#
# Cross-compile a static, musl-friendly sing-box binary for OpenWrt aarch64
# (GL.iNet MT3000 / Beryl, target mediatek/mt7981).
#
# Why not the official release: its linux-arm64-musl build does run on OpenWrt,
# but it bundles everything (naive/cronet, tailscale, cloudflared, openvpn, ...)
# and weighs 87 MB. Beryl AX has a 140 MB overlay, and the binary travels in
# every backup and in the sysupgrade keep-list. Built with only the features
# this setup uses (TUN/gVisor + VLESS/Reality via uTLS + clash API) it is a
# pure-Go static binary of roughly a third of that.
#
# The source is pinned to the commit of the upstream release tag, so a moved
# tag can't slip different code in.
#
# Requirements: Go on the build host (the toolchain sing-box's go.mod asks for
# is fetched automatically).
#
# Output: build/sing-box-build/sing-box-<version>-<os>-<arch>
#         (+ .sha256), then install with deploy/update-sing-box.sh

set -euo pipefail

VERSION="${SING_BOX_VERSION:-v1.14.9}"
# Commit the tag pointed at when it was vetted (= "Revision" printed by the
# official 1.14.9 binary). Override together with SING_BOX_VERSION.
COMMIT="${SING_BOX_COMMIT:-45705f2fd5aaece9b64ee55802b5ec04e658c6a0}"
TARGET_OS="${TARGET_OS:-linux}"
TARGET_ARCH="${TARGET_ARCH:-arm64}"
TAGS="${SING_BOX_TAGS:-with_quic,with_grpc,with_dhcp,with_wireguard,with_utls,with_clash_api,with_gvisor}"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BUILD_DIR="$ROOT/build/sing-box-build"
SRC="$BUILD_DIR/src-$VERSION"
OUT="$BUILD_DIR/sing-box-${VERSION#v}-$TARGET_OS-$TARGET_ARCH"

mkdir -p "$BUILD_DIR"
cd "$BUILD_DIR"

if [ ! -d "$SRC" ]; then
    echo ">>> cloning sing-box $VERSION"
    git clone -q --depth 1 --branch "$VERSION" https://github.com/SagerNet/sing-box.git "$SRC"
fi

cd "$SRC"
HEAD_COMMIT="$(git rev-parse HEAD)"
if [ "$HEAD_COMMIT" != "$COMMIT" ]; then
    echo "source is at $HEAD_COMMIT, expected $COMMIT — refusing to build" >&2
    exit 1
fi
if [ -n "$(git status --porcelain)" ]; then
    echo "source tree $SRC has local changes — refusing to build" >&2
    exit 1
fi

# Same linker flags as upstream's own release build (runtime GODEBUG defaults
# such as multipathtcp=0), so behaviour differs only by the feature set.
UPSTREAM_LDFLAGS=""
[ ! -f release/LDFLAGS ] || UPSTREAM_LDFLAGS="$(cat release/LDFLAGS)"

echo ">>> building $TARGET_OS/$TARGET_ARCH (CGO disabled, tags: $TAGS)"
CGO_ENABLED=0 GOOS="$TARGET_OS" GOARCH="$TARGET_ARCH" \
    go build -trimpath \
        -ldflags "-s -w -X github.com/sagernet/sing-box/constant.Version=${VERSION#v} $UPSTREAM_LDFLAGS" \
        -tags "$TAGS" \
        -o "$OUT" \
        ./cmd/sing-box

(cd "$BUILD_DIR" && shasum -a 256 "$(basename "$OUT")" > "$(basename "$OUT").sha256")
echo ">>> done: $OUT"
ls -la "$OUT"
file "$OUT" 2>/dev/null || true
cat "$OUT.sha256"
