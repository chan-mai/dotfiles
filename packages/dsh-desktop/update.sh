#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

# 最新版のdmg URLからバージョンを取得
latest_url="https://download.deepseek.com/desktop/dsh-latest-macos-arm64.dmg"
headers=$(curl -sI "$latest_url")
version=""
if [[ $headers =~ filename=\"deepseek-harness-([^\"]+)-mac-arm64\.dmg\" ]]; then
  version=${BASH_REMATCH[1]}
fi

if [ -z "$version" ]; then
  echo "error: failed to detect latest version" >&2
  exit 1
fi

echo "latest version: $version"

# 現在のバージョンを取得
current=$(sed -n -E 's/.*version = "([^"]+)".*/\1/p' default.nix)

if [ "$version" = "$current" ]; then
  echo "already up to date"
  exit 0
fi

echo "updating: $current -> $version"

# hashを取得
hash=$(nix store prefetch-file --hash-type sha256 "$latest_url" 2>&1 | sed -n -E "s/.*hash '([^']+)'.*/\1/p")

# default.nixを更新
sed -i '' "s/version = \"$current\"/version = \"$version\"/" default.nix
sed -i '' "s|hash = \"sha256-[^\"]*\"|hash = \"$hash\"|" default.nix

echo "updated default.nix"
