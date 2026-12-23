#!/usr/bin/env bash
# Builds the browser version into site/pkg and the Rust reference into site/api. Needs the wasm32-unknown-unknown target and
# wasm-bindgen-cli 0.2.130.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.cargo/bin:$PATH"
RUSTFLAGS="-C target-feature=+simd128" \
  cargo build --release --locked --target wasm32-unknown-unknown -p truebore-wasm
wasm-bindgen --target web --no-typescript --out-dir site/pkg \
  target/wasm32-unknown-unknown/release/truebore_wasm.wasm
cargo doc --release --locked --no-deps -p truebore
rm -rf site/api
cp -R target/doc site/api
