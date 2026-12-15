#!/bin/bash
# Runs on the machine that owns the workspace, before Node is guaranteed to exist.
set -eu
cd "$HOME"
umask 077
base="$HOME/.local/share/dsh-review"
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
nvm_dir="${NVM_DIR:-$HOME/.nvm}/versions/node"
# Non-interactive SSH does not normally source nvm. Prefer the highest installed
# version in this fallback, keeping an explicit dsh on PATH first.
while read -r version; do
  [ -n "$version" ] && PATH="$PATH:$nvm_dir/$version/bin"
done < <(for dir in "$nvm_dir"/v*; do if [ -d "$dir/bin" ]; then basename "$dir"; fi; done | sort -t. -k1.2,1nr -k2,2nr -k3,3nr)
PATH="$PATH:$HOME/.local/node/bin:$base/node/bin"
cli="$(command -v dsh || true)"
if [ -n "$cli" ]; then PATH="$(dirname "$cli"):$PATH"; fi
runtime=""
IFS=: read -r -a dirs <<< "$PATH"
for dir in "${dirs[@]}"; do
  bin="$dir/node"
  if [ -x "$bin" ] && "$bin" -e 'const [a,b,c]=process.versions.node.split(".").map(Number); process.exit(a>26||a===26&&(b>13||b===13&&c>=1)||a===24&&(b>22||b===22&&c>=3)?0:1)' 2>/dev/null; then
    runtime="$bin"
    break
  fi
done
if [ -z "$runtime" ]; then
  if [ "$1" != install ]; then
    printf 'DSH_REVIEW {"kind":"node"}\n'
    exit 0
  fi
  echo 'DSH_REVIEW {"kind":"progress","title":"正在下载 Node.js"}'
  case "$(uname -s)-$(uname -m)" in
    Darwin-arm64) target=darwin-arm64; sum=a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14 ;;
    Darwin-x86_64) target=darwin-x64; sum=584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272 ;;
    Linux-aarch64|Linux-arm64) target=linux-arm64; sum=b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8 ;;
    Linux-x86_64) target=linux-x64; sum=dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937 ;;
    *) echo "Please install Node.js 24.22.3+ (24.x) or 26.13.1+ on this machine" >&2; exit 1 ;;
  esac
  mkdir -p "$base"
  tmp="$(mktemp -d "$base/download.XXXXXXXX")"
  curl -fsSL --max-time 180 "https://nodejs.org/dist/v24.24.0/node-v24.24.0-$target.tar.gz" -o "$tmp/node.tgz"
  if command -v sha256sum >/dev/null; then
    actual="$(sha256sum "$tmp/node.tgz" | awk '{print $1}')"
  else
    actual="$(shasum -a 256 "$tmp/node.tgz" | awk '{print $1}')"
  fi
  [ "$actual" = "$sum" ] || { echo "Node checksum mismatch" >&2; exit 1; }
  tar -xzf "$tmp/node.tgz" -C "$tmp"
  [ ! -e "$base/node" ] || { echo "Existing private Node installation requires repair" >&2; exit 1; }
  mv "$tmp/node-v24.24.0-$target" "$base/node"
  rm "$tmp/node.tgz"
  rmdir "$tmp"
  runtime="$base/node/bin/node"
fi
export PATH="$(dirname "$runtime"):$PATH"
export DSH_REVIEW_CLI="$cli"
exec "$runtime" -e "$2"
