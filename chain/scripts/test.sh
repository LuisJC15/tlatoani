#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
./scripts/build-sbpf-v3.sh
for manifest in Cargo.toml simulator/Cargo.toml; do
  cargo fmt --manifest-path "$manifest" --all -- --check
  cargo clippy --manifest-path "$manifest" --workspace --all-targets --locked -- -D warnings
  cargo test --manifest-path "$manifest" --workspace --locked
done
