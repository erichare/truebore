<p align="center"><img src="site/icon.svg" alt="Truebore icon" width="96" height="96"></p>

<div align="center">

# Truebore

**Make a virtual gun barrel, fire it, and get 3-D bullet scans with known answers.**

[![CI](https://github.com/erichare/truebore/actions/workflows/ci.yml/badge.svg)](https://github.com/erichare/truebore/actions/workflows/ci.yml)
[![Site](https://github.com/erichare/truebore/actions/workflows/pages.yml/badge.svg)](https://erichare.me/truebore/)
[![Rust 1.89+](https://img.shields.io/badge/rust-1.89%2B-a9803e.svg)](https://www.rust-lang.org)
[![License: MIT/Apache-2.0](https://img.shields.io/badge/license-MIT%20%2F%20Apache--2.0-0e2a47.svg)](#license)

[**Open the tool**](https://erichare.me/truebore/) · [**Docs**](https://erichare.me/truebore/docs.html) · [Rust reference](https://erichare.me/truebore/api/truebore/) · [Verity](https://verity.codes)

<a href="https://erichare.me/truebore/"><img src="docs/assets/tool.jpg" alt="The Truebore tool, showing a simulated bullet beside a comparison microscope with two matching lands" width="840"></a>

[Quickstart](#quickstart) · [The tool](#the-tool) · [Guns](#guns) · [Settings](#settings) · [Rust library](#rust-library) · [Web API](#web-api) · [MCP server](#mcp-server) · [What to trust](#what-to-trust) · [Repo map](#repo-map)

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

[**erichare.me/truebore**](https://erichare.me/truebore/) needs nothing installed. Watch a barrel being cut, open it up, fly down the bore, and fire it. Then put any two bullets under a comparison microscope.

Everything is made live on your computer, and there is no limit on barrels or shots. Pick a gun, or make hundreds of bullets at once. The Data tab lists every barrel and bullet with its measurements. From there you can save one land as X3P, one bullet, or the whole set as a zip with the true answers.

### Comparison microscope

Two bullets sit nose up on one axis, one above the hairline and one below, as in a real comparison microscope. Drag a bullet to turn it or to slide it along. Lines that meet across the hairline light up, and a score says how well the two lands agree as they lie. **Line them up** finds the best place for you.

- **Your own bullets.** Open or drop X3P files: one for each land, or one ribbon scan of the whole bullet, which is cut into its lands. The files stay on your computer, and your scans can be compared with simulated bullets.
- **Practice.** The true answer for two simulated bullets stays hidden until you ask for it.
- **Match with bulletAnalyzR.** This sends both bullets to the bulletAnalyzR server, where a trained model scores them. Nothing is sent before you press the button. The model learned from real bullets, and simulated ones can fool it.

The [docs page](https://erichare.me/truebore/docs.html#microscope) explains the controls and the scans it can read.

## Guns

```bash
truebore guns
truebore fire --out colts --gun colt-1911 --barrels 5
```

| Gun | Name in commands | Cartridge | Lands | Land width |
|---|---|---|---|---|
| **Beretta 92** | `beretta-92` | 9 mm Luger | 6 right | 1.91 mm |
| Smith & Wesson 5904 | `sw-5904` | 9 mm Luger | 5 right | 2.49 mm |
| Hi-Point C | `hi-point-c` | 9 mm Luger | 9 left | 1.31 mm |
| Hi-Point CF380 | `hi-point-cf380` | .380 Auto | 9 left | 1.27 mm |
| Smith & Wesson 37 | `sw-37` | .38 Special | 5 right | 2.79 mm |
| Colt Detective Special | `colt-detective` | .38 Special | 6 left | 1.52 mm |
| Colt Python | `colt-python` | .357 Magnum | 6 left | 1.52 mm |
| SIG P229 | `sig-p229` | .40 S&W | 6 right | 1.63 mm |
| Colt 1911A | `colt-1911` | .45 Auto | 6 left | 1.82 mm |
| SIG P220 | `sig-p220` | .45 Auto | 6 left | 2.62 mm |

Only the Beretta 92 was fitted to real scans, and it is the default. The others have the published size and rifling of the real gun, and their marks are borrowed from the Beretta. Real Colts and Hi-Points are rifled in other ways, so their real marks may look different. The [docs page](https://erichare.me/truebore/docs.html#guns) lists the sources. In Rust, any other size can be made by changing the fields of a `Gun`.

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

The [docs page](https://erichare.me/truebore/docs.html) walks through every one, with live pictures at its lowest and highest values and a slider between them.

## Rust library

```bash
cargo add truebore --git https://github.com/erichare/truebore
```

```rust
use truebore::Barrel;

let barrel = Barrel::new(2026, 0);
let first = barrel.fire(0);
let second = barrel.fire(1);

if let Some(result) = first.signature().compare(&second.signature()) {
    println!("{:.2} at rotation {}", result.similarity, result.rotation);
}

std::fs::write("land.x3p", first.lands[0].to_x3p("My first land.")?)?;
```

`Barrel::new` makes a Beretta 92, and `Barrel::of` makes any other gun. A barrel is named by a seed and a number, and a bullet by its shot. Everything follows from those, so nothing has to be stored. `compare` gives `None` when the rifling of the two guns differs, because one barrel cannot have fired both.

`Scan::read` reads the X3P scans of a real bullet, and `Signature::of_scans` makes them ready for the same comparison:

```rust
use truebore::{Barrel, Scan, Signature};

let bullet = Barrel::new(2026, 0).fire(0);
let mut scans = Vec::new();
for land in &bullet.lands {
    scans.extend(Scan::read(&land.to_x3p("One land in each file.")?)?);
}
let result = Signature::of_scans(&scans).compare(&bullet.signature());
```

## Web API

```bash
truebore serve
curl 'http://127.0.0.1:8392/v1/bullets/2026/1/1?gun=colt-1911&mark_height=2'
```

The server runs on your own computer. The numbers in an address are the seed, the barrel and the shot. Barrels and shots count from 1, as in the file names. The Rust library counts them from 0.

| Address | What it returns |
|---|---|
| `GET /v1/guns` | Every gun with its cartridge, rifling and sizes |
| `GET /v1/parameters` | Every setting with its range, unit and effect |
| `GET /v1/barrels/{seed}/{barrel}` | The recipe and land widths of a barrel |
| `GET /v1/bullets/{seed}/{barrel}/{shot}` | Measurements of every land |
| `GET /v1/bullets/{seed}/{barrel}/{shot}/image.png` | A picture of every land |
| `GET /v1/bullets/{seed}/{barrel}/{shot}/lands/{land}` | Heights of one land in micrometers |
| `GET /v1/bullets/{seed}/{barrel}/{shot}/lands/{land}/scan.x3p` | The same land as an X3P file |
| `POST /v1/compare` | Similarity of two bullets, with the true answer |

## MCP server

```bash
claude mcp add truebore -- truebore mcp
```

MCP is the protocol that lets an assistant use outside tools. Once added, you can ask Claude for a .45 barrel with deep marks, see the bullet it fires, and ask how alike two bullets are. The six tools are `list_guns`, `list_settings`, `make_barrel`, `fire_bullet`, `compare_bullets` and `save_scans`. Other assistants can run the same `truebore mcp` command.

## What to trust

- The settings were fitted to scans of test fires from 247 Beretta 92 barrels. The scans come from the [Center for Statistics and Applications in Forensic Evidence](https://forensicstats.org) (CSAFE). Other ammunition and scanners may look different.
- The marks of every other gun are borrowed from the Beretta and have not been checked against real bullets. Polygonal rifling, as in most Glocks, is not modeled.
- The simulator passed every realism check on the barrels it was fitted to. On barrels it had never seen, it missed two. Virtual bullets were somewhat harder to match than real ones, and different virtual guns looked less alike than different real ones.
- The similarity score is a plain correlation, meant for exploring the simulator. It is not a likelihood ratio and has no error rate behind it.
- Do not use Truebore to estimate error rates for casework.

## Repo map

| Path | What is there |
|---|---|
| [`crates/truebore`](crates/truebore) | The simulator. Start with [`barrel.rs`](crates/truebore/src/barrel.rs), [`gun.rs`](crates/truebore/src/gun.rs) and [`recipe.rs`](crates/truebore/src/recipe.rs) |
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

## Credits

The Beretta 92 scans behind every recipe come from the [Center for Statistics and Applications in Forensic Evidence](https://forensicstats.org) (CSAFE).

## License

Truebore is available under either the [MIT license](LICENSE-MIT) or the [Apache License 2.0](LICENSE-APACHE), at your option. To cite it, use [CITATION.cff](CITATION.cff).
