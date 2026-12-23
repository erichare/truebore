//! The `truebore` command. It writes simulated scans, serves the web API, and runs the MCP server.

mod files;
mod mcp;
mod service;
mod web;

use clap::{Parser, Subcommand};
use std::{collections::BTreeMap, net::SocketAddr, path::PathBuf};
use truebore::{Barrel, Recipe, PARAMETERS};

/// Virtual barrels, the bullets they fire, and the scans of those bullets.
#[derive(Parser)]
#[command(version, about)]
struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    /// Make barrels, fire them, and write the scans as X3P files
    Fire {
        /// Folder to write to. It must be new or empty
        #[arg(short, long)]
        out: PathBuf,
        /// The same seed always gives the same bullets
        #[arg(short, long, default_value_t = 2026)]
        seed: u64,
        /// How many barrels to make
        #[arg(short, long, default_value_t = 2)]
        barrels: u64,
        /// How many bullets to fire from each
        #[arg(short = 'n', long, default_value_t = 2)]
        shots: u64,
        /// Change a setting for every barrel, for example --set mark_height=2
        #[arg(long = "set", value_name = "NAME=VALUE", value_parser = setting)]
        settings: Vec<(String, f64)>,
    },
    /// List every setting a barrel can have
    Parameters {
        /// Print JSON instead of a table
        #[arg(long)]
        json: bool,
    },
    /// Serve the web API
    Serve {
        /// Address to listen on
        #[arg(long, default_value = "127.0.0.1:8787")]
        addr: SocketAddr,
    },
    /// Run the MCP server on standard input and output, for Claude and other assistants
    Mcp,
}

fn setting(text: &str) -> Result<(String, f64), String> {
    let (name, value) = text.split_once('=').ok_or("write it as NAME=VALUE")?;
    Ok((name.trim().into(), value.trim().parse().map_err(|_| format!("{value} is not a number"))?))
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    match Cli::parse().command {
        Command::Fire { out, seed, barrels, shots, settings } => {
            fire(out, seed, barrels, shots, settings.into_iter().collect())
        }
        Command::Parameters { json: true } => {
            println!("{}", serde_json::to_string_pretty(PARAMETERS)?);
            Ok(())
        }
        Command::Parameters { json: false } => {
            for p in PARAMETERS {
                println!("{:<20} {:>7} to {:<6} {:<17} {}", p.name, p.low, p.high, p.unit, p.about);
            }
            Ok(())
        }
        Command::Serve { addr } => web::serve(addr).await,
        Command::Mcp => mcp::serve().await,
    }
}

fn fire(out: PathBuf, seed: u64, barrels: u64, shots: u64, settings: BTreeMap<String, f64>) -> anyhow::Result<()> {
    let recipes =
        (0..barrels).map(|index| Recipe::of_barrel(seed, index).with(&settings)).collect::<Result<Vec<_>, _>>()?;
    let mut set = files::Folder::create(&out)?;
    for (index, recipe) in recipes.into_iter().enumerate() {
        let barrel = Barrel::with_recipe(seed, index as u64, recipe);
        for shot in 0..shots {
            set.add(&barrel.fire(shot))?;
        }
    }
    println!("Wrote {} simulated scans to {}. The true answers are in lands.csv.", 6 * barrels * shots, out.display());
    Ok(())
}
