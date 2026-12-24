#!/bin/sh
# Installs codemap from a GitHub release: downloads the archive for this
# platform, checks it against the release's SHA256SUMS, and links `codemap`
# onto the PATH. Nothing is installed if the checksum does not match.
#
#   ./install.sh                          latest release, into ~/.local
#   ./install.sh --version v0.2.0         a specific release
#   ./install.sh --prefix /usr/local      a different install root
#
# Needs Node.js 20 or newer on the PATH, and curl. Set CODEMAP_RELEASE_BASE to
# point at a mirror or a local directory served over HTTP.
set -eu

REPO=blue-max-xio/CodeMap
BASE=${CODEMAP_RELEASE_BASE:-https://github.com/$REPO/releases/download}
VERSION=
PREFIX=${PREFIX:-$HOME/.local}

usage() {
  cat <<'USAGE'
usage: install.sh [--version <vX.Y.Z>] [--prefix <dir>]

  --version <tag>   release to install (v0.2.0 or 0.2.0); default: latest
  --prefix <dir>    install root (default: $HOME/.local); the binary lands in
                    <dir>/bin/codemap, the payload in <dir>/lib/codemap
USAGE
}

die() {
  printf 'install.sh: %s\n' "$1" >&2
  exit 1
}

while [ $# -gt 0 ]; do
  case $1 in
    --version)
      [ $# -ge 2 ] || die "--version needs a value"
      VERSION=$2
      shift 2
      ;;
    --prefix)
      [ $# -ge 2 ] || die "--prefix needs a value"
      PREFIX=$2
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      die "unknown argument: $1"
      ;;
  esac
done

command -v curl >/dev/null 2>&1 || die "curl is required"
command -v tar >/dev/null 2>&1 || die "tar is required"
command -v node >/dev/null 2>&1 || die "Node.js 20 or newer is required: https://nodejs.org"

node_major=$(node -p 'process.versions.node.split(".")[0]')
[ "$node_major" -ge 20 ] || die "Node.js 20 or newer is required, found $(node -v)"

case $(uname -s) in
  Linux) PLATFORM=linux ;;
  Darwin) PLATFORM=darwin ;;
  *) die "no release archive for $(uname -s); on Windows use install.ps1, or run: npx @blue-max-xio/codemap" ;;
esac

if [ -z "$VERSION" ]; then
  if effective=$(curl -fsSL -o /dev/null -w '%{url_effective}' "https://github.com/$REPO/releases/latest" 2>/dev/null); then
    VERSION=${effective##*/}
  fi
  case $VERSION in
    '' | latest)
      die "no published release found: $REPO has none yet, or github.com is unreachable. Pass --version vX.Y.Z once a release exists."
      ;;
  esac
fi
case $VERSION in
  v*) ;;
  *) VERSION=v$VERSION ;;
esac
NUMBER=${VERSION#v}

ASSET=codemap-$NUMBER-$PLATFORM.tar.gz
URL=$BASE/$VERSION

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | cut -d' ' -f1
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | cut -d' ' -f1
  else
    die "need sha256sum or shasum to verify the download"
  fi
}

WORK=$(mktemp -d)
cleanup() { rm -rf "$WORK"; }
trap cleanup EXIT INT TERM

printf 'downloading %s\n' "$ASSET"
curl -fsSL --retry 3 -o "$WORK/$ASSET" "$URL/$ASSET" || die "could not download $URL/$ASSET"
curl -fsSL --retry 3 -o "$WORK/SHA256SUMS" "$URL/SHA256SUMS" || die "could not download $URL/SHA256SUMS"

expected=$(awk -v name="$ASSET" '$2 == name { print $1 }' "$WORK/SHA256SUMS")
[ -n "$expected" ] || die "SHA256SUMS has no line for $ASSET; refusing to install"
actual=$(sha256 "$WORK/$ASSET")
[ "$expected" = "$actual" ] || die "$ASSET does not match SHA256SUMS
  expected $expected
  got      $actual"

mkdir -p "$WORK/unpack"
tar -xzf "$WORK/$ASSET" -C "$WORK/unpack" || die "could not unpack $ASSET"
PAYLOAD=$WORK/unpack/codemap-$NUMBER
[ -x "$PAYLOAD/codemap" ] || die "the archive does not contain codemap-$NUMBER/codemap"

mkdir -p "$PREFIX/lib" "$PREFIX/bin"
rm -rf "$PREFIX/lib/codemap"
mv "$PAYLOAD" "$PREFIX/lib/codemap"
rm -f "$PREFIX/bin/codemap"
ln -s "$PREFIX/lib/codemap/codemap" "$PREFIX/bin/codemap"

installed=$("$PREFIX/bin/codemap" --version) || die "codemap was installed but does not run"
[ "$installed" = "$NUMBER" ] || die "installed $NUMBER but codemap reports $installed"

printf 'installed codemap %s in %s\n' "$installed" "$PREFIX/lib/codemap"
case :${PATH:-}: in
  *:"$PREFIX/bin":*) ;;
  *)
    printf '\n%s is not on your PATH. Add it with:\n  export PATH="%s/bin:$PATH"\n' "$PREFIX/bin" "$PREFIX"
    ;;
esac
printf 'try: codemap scan ../my-platform\n'
