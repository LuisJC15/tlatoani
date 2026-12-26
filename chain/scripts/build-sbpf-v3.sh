#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

# Evita que la CLI de Agave seleccione el compilador v0 o cambie rustup.
version=v1.57
tools="${SBF_TOOLS_DIR:-$HOME/.cache/solana/$version/platform-tools}"
if [[ ! -x "$tools/rust/bin/cargo" ]]; then
  case "$(uname -s)-$(uname -m)" in
    Linux-x86_64) host=linux-x86_64; digest=b0f7af104adf726fff2a6a09ea2eb2f2d2965c92295f4d7388c08d140e0c2b00 ;;
    Darwin-arm64) host=osx-aarch64; digest=48c32c2ec3ac3729b5caf1fdd6c4145496125edf043b2662b0586bfbc932b34a ;;
    *) echo "Instala platform-tools $version y define SBF_TOOLS_DIR" >&2; exit 1 ;;
  esac
  mkdir -p "$(dirname "$tools")"
  tmp=$(mktemp -d "$(dirname "$tools")/install.XXXXXX")
  curl -fL --retry 3 -o "$tmp/tools.tar.bz2" \
    "https://github.com/anza-xyz/platform-tools/releases/download/$version/platform-tools-$host.tar.bz2"
  echo "$digest  $tmp/tools.tar.bz2" | shasum -a 256 -c -
  mkdir "$tmp/tools"
  tar -xjf "$tmp/tools.tar.bz2" -C "$tmp/tools" --strip-components=1
  test -x "$tmp/tools/rust/bin/cargo"
  test ! -e "$tools"
  mv "$tmp/tools" "$tools"
  rm "$tmp/tools.tar.bz2"
  rmdir "$tmp"
fi

grep -q '^ae660768afd467d131776918a1627e18920b230c ' "$tools/version.md" || {
  echo "Se requiere platform-tools $version" >&2
  exit 1
}
export PATH="$tools/rust/bin:$PATH"
export CARGO_TARGET_SBPFV3_SOLANA_SOLANA_RUSTFLAGS="-Zremap-cwd-prefix="
export CARGO_TARGET_DIR="$PWD/target"
cargo build --target sbpfv3-solana-solana --release --locked
mkdir -p target/deploy
out=target/deploy/tlatoani_arena.so
"$tools/llvm/bin/llvm-objcopy" --strip-all \
  target/sbpfv3-solana-solana/release/tlatoani_arena.so "$out.tmp"
python3 - "$out.tmp" <<'PY'
import sys
with open(sys.argv[1], "rb") as f:
    header = f.read(64)
if (header[:6] != b"\x7fELF\x02\x01" or header[18:20] != b"\xf7\x00"
        or int.from_bytes(header[48:52], "little") != 3):
    sys.exit("El ejecutable no es sBPF v3")
PY
mv "$out.tmp" "$out"
shasum -a 256 "$out"
