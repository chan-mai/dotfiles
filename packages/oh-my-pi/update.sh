#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

repo="can1357/oh-my-pi"
asset="omp-darwin-arm64"

tag=$(curl -sSfL "https://api.github.com/repos/$repo/releases/latest" | sed -n -E 's/.*"tag_name": *"v([^"]+)".*/\1/p')

if [ -z "$tag" ]; then
	echo "error: failed to detect latest version" >&2
	exit 1
fi

echo "latest version: $tag"

current=$(sed -n -E 's/.*version = "([^"]+)".*/\1/p' default.nix)

if [ "$tag" = "$current" ]; then
	echo "already up to date"
	exit 0
fi

echo "updating: $current -> $tag"

url="https://github.com/$repo/releases/download/v$tag/$asset"
hash=$(nix store prefetch-file --json --hash-type sha256 "$url" | sed -n -E 's/.*"hash":"([^"]+)".*/\1/p')

sed -i '' "s/version = \"$current\"/version = \"$tag\"/" default.nix
sed -i '' "s|hash = \"sha256-[^\"]*\"|hash = \"$hash\"|" default.nix

echo "updated default.nix"
