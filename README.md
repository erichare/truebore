<p align="center"><img src="site/icon.svg" alt="Truebore icon" width="96" height="96"></p>

<div align="center">

# Truebore

**Make a virtual gun barrel, fire it, and get 3-D bullet scans with known answers.**

[![CI](https://github.com/erichare/truebore/actions/workflows/ci.yml/badge.svg)](https://github.com/erichare/truebore/actions/workflows/ci.yml)
[![Site](https://github.com/erichare/truebore/actions/workflows/pages.yml/badge.svg)](https://erichare.github.io/truebore/)
[![Rust 1.89+](https://img.shields.io/badge/rust-1.89%2B-a9803e.svg)](https://www.rust-lang.org)
[![License: MIT/Apache-2.0](https://img.shields.io/badge/license-MIT%20%2F%20Apache--2.0-0e2a47.svg)](#license)

[**Open the tool**](https://erichare.github.io/truebore/) · [**Docs**](https://erichare.github.io/truebore/docs.html) · [Rust reference](https://erichare.github.io/truebore/api/truebore/) · [Verity](https://verity.codes)

<a href="https://erichare.github.io/truebore/"><img src="docs/assets/tool.jpg" alt="The Truebore tool, showing a simulated bullet beside a comparison microscope with two matching lands" width="840"></a>

[Quickstart](#quickstart) · [The tool](#the-tool) · [Settings](#settings) · [Rust library](#rust-library) · [Web API](#web-api) · [MCP server](#mcp-server) · [What to trust](#what-to-trust) · [Repo map](#repo-map)

</div>

---

A rifled barrel leaves fine lines on every bullet it fires. Examiners and software compare those lines to ask whether two bullets came from one gun. Real test fires are slow to collect and scan, and the true answer is not always known. Truebore makes as many as you like, and it always knows which barrel made each mark.

It is written in Rust. The same code runs as a library, a command, a web API, an MCP server for AI assistants, and a tool in your browser. It is a companion to [Verity](https://verity.codes), which weighs marks on real scans.

> [!IMPORTANT]
> Everything Truebore makes is simulated, and every exported file says so. It is for teaching, testing software and trying ideas. It is not evidence.

## Quickstart

```bash
cargo install --git https://github.com/erichare/truebore truebore-cli
truebore fire --out bullets --barrels 2 --shots 3
```

This makes two barrels, fires each one three times, and writes 36 land scans as [X3P](https://www.iso.org/standard/62395.html) files, the standard format for surface scans. The file `bullets/lands.csv` says which barrel land made each scan. The same seed always gives the same bullets.

<p align="center"><img src="docs/assets/bullet.png" alt="Six simulated land scans of one bullet, tinted navy, brass and bone" width="840"></p>

These are the six lands of one bullet. Dark and light show slopes, as if lit from the left.

## The tool

[**erichare.github.io/truebore**](https://erichare.github.io/truebore/) needs nothing installed. Watch a barrel being cut, open it up, fly down the bore, and fire it. Then put any two bullets under a comparison microscope and see the true answer. Each set has six barrels and 24 bullets, made live on your computer. Any land can be saved as an X3P file.

## Settings

```bash
truebore parameters
truebore fire --out worn --set mark_height=0.4 --set shot_variation=2
```

A barrel is described by 38 numbers. A new barrel takes all of them together from one of 741 recipes fitted to real scans, and any of them can be changed by name.

| Group | Settings | What they control |
|---|---|---|
| Bore | 12 | The lines, pits and rings in the steel, and how much the next barrel shares |
| Shot | 9 | What changes from one shot to the next |
| Contact | 5 | Where the barrel touched the bullet |
| Base | 5 | The ragged strip at the base |
| Scan | 7 | Noise, dirt, lost points and drift from the scanner |

The [docs page](https://erichare.github.io/truebore/docs.html) walks through every one, with live pictures at its lowest and highest values and a slider between them.

## Rust library

```bash
cargo add truebore --git https://github.com/erichare/truebore
```

```rust
use truebore::Barrel;

let barrel = Barrel::new(2026, 0);
let first = barrel.fire(0);
let second = barrel.fire(1);

let result = first.signature().compare(&second.signature());
println!("{:.2} at rotation {}", result.similarity, result.rotation);

std::fs::write("land.x3p", first.lands[0].to_x3p("My first land.")?)?;
```

A barrel is named by a seed and a number, and a bullet by its shot. Everything follows from those three numbers, so nothing has to be stored.

## Web API

```bash
truebore serve
curl 'http://127.0.0.1:8787/v1/bullets/2026/0/0?mark_height=2'
```

The server runs on your own computer. The numbers in an address are the seed, the barrel and the shot.

| Address | What it returns |
|---|---|
| `GET /v1/parameters` | Every setting with its range, unit and effect |
| `GET /v1/barrels/{seed}/{barrel}` | The recipe and land widths of a barrel |
| `GET /v1/bullets/{seed}/{barrel}/{shot}` | Measurements of the six lands |
| `GET /v1/bullets/{seed}/{barrel}/{shot}/image.png` | A picture of the six lands |
| `GET /v1/bullets/{seed}/{barrel}/{shot}/lands/{land}` | Heights of one land in micrometers |
| `GET /v1/bullets/{seed}/{barrel}/{shot}/lands/{land}/scan.x3p` | The same land as an X3P file |
| `POST /v1/compare` | Similarity of two bullets, with the true answer |

## MCP server

```bash
claude mcp add truebore -- truebore mcp
```

MCP is the protocol that lets an assistant use outside tools. Once added, you can ask Claude for a barrel with deep marks, see the bullet it fires, and ask how alike two bullets are. The five tools are `list_settings`, `make_barrel`, `fire_bullet`, `compare_bullets` and `save_scans`. Other assistants can run the same `truebore mcp` command.

## What to trust

- The settings were fitted to scans of test fires from 247 Beretta 92 barrels. Other guns, ammunition and scanners may look different.
- The simulator passed every realism check on the barrels it was fitted to. On barrels it had never seen, it missed two. Virtual bullets were somewhat harder to match than real ones, and different virtual guns looked less alike than different real ones.
- The similarity score is a plain correlation, meant for exploring the simulator. It is not a likelihood ratio and has no error rate behind it.
- Do not use Truebore to estimate error rates for casework.

## Repo map

| Path | What is there |
|---|---|
| [`crates/truebore`](crates/truebore) | The simulator. Start with [`barrel.rs`](crates/truebore/src/barrel.rs) and [`recipe.rs`](crates/truebore/src/recipe.rs) |
| [`crates/truebore/data`](crates/truebore/data) | The fitted recipes and the measured shape of real lands |
| [`crates/truebore-cli`](crates/truebore-cli) | The command, the web API and the MCP server |
| [`crates/truebore-wasm`](crates/truebore-wasm) | The browser version |
| [`site`](site) | The hosted tool and the docs page |

## Development

```bash
cargo test --release --workspace
./scripts/build-site.sh && python3 -m http.server -d site 4173
```

The second line needs the `wasm32-unknown-unknown` target and `wasm-bindgen-cli` 0.2.130. See [CONTRIBUTING.md](CONTRIBUTING.md) for the details.

## License

Truebore is available under either the [MIT license](LICENSE-MIT) or the [Apache License 2.0](LICENSE-APACHE), at your option. To cite it, use [CITATION.cff](CITATION.cff).
