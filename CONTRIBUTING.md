# Contributing

```bash
cargo fmt --check
cargo clippy --release --workspace --all-targets -- -D warnings
cargo test --release --workspace
```

These three run on every pull request. Use release mode for the tests, because the simulator is slow without it.

## The site

```bash
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.130 --locked
./scripts/build-site.sh
python3 -m http.server -d site 4173
```

The page is plain HTML, CSS and JavaScript with no build step of its own. The script builds the simulator for the browser and the Rust reference. The version of `wasm-bindgen-cli` must match the one in `crates/truebore-wasm/Cargo.toml`.

## Adding or changing a setting

Every setting is one entry in the table in `crates/truebore/src/recipe.rs`, with its range, unit and description. The command, the web API, the MCP server and the docs page all read that table. A new setting also needs a column in `crates/truebore/data/recipes.csv`.

Changing the order of random draws changes every bullet for every seed. Say so in the pull request when that happens.
