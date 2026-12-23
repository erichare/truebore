//! The MCP server, so an assistant can make barrels, fire them and look at the bullets.

use crate::files::Folder;
use crate::service::{BarrelRequest, BulletReport, BulletRequest, CompareRequest, Refused};
use base64::{prelude::BASE64_STANDARD, Engine};
use rmcp::handler::server::wrapper::Parameters;
use rmcp::model::{CallToolResult, ContentBlock};
use rmcp::schemars::{self, JsonSchema};
use rmcp::transport::stdio;
use rmcp::{tool, tool_handler, tool_router, ErrorData, ServerHandler, ServiceExt};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::path::PathBuf;
use truebore::{shape_traits, GUNS, PARAMETERS};

pub async fn serve() -> anyhow::Result<()> {
    Truebore.serve(stdio()).await?.waiting().await?;
    Ok(())
}

struct Truebore;

/// A bullet and where to write it.
#[derive(Debug, Deserialize, JsonSchema)]
struct SaveRequest {
    /// The bullet to write.
    bullet: BulletRequest,
    /// Folder for the X3P scans, a picture and lands.csv. It must be new or empty.
    folder: PathBuf,
}

#[tool_router]
impl Truebore {
    #[tool(
        description = "List the guns that can be simulated, with cartridge, number of lands, twist and sizes. Only the Beretta 92 was fitted to real scans. The others have published sizes and borrowed marks.",
        annotations(read_only_hint = true)
    )]
    async fn list_guns(&self) -> Result<CallToolResult, ErrorData> {
        answer(&json!({ "guns": GUNS }))
    }

    #[tool(
        description = "List the 38 settings a barrel can have, with ranges, units and what each one does.",
        annotations(read_only_hint = true)
    )]
    async fn list_settings(&self) -> Result<CallToolResult, ErrorData> {
        answer(&json!({ "settings": PARAMETERS, "measured_shape": shape_traits() }))
    }

    #[tool(
        description = "Make a simulated barrel and return its full recipe and land widths.",
        annotations(read_only_hint = true)
    )]
    async fn make_barrel(&self, Parameters(barrel): Parameters<BarrelRequest>) -> Result<CallToolResult, ErrorData> {
        answer(&barrel.report().map_err(refused)?)
    }

    #[tool(
        description = "Fire a simulated barrel once. Returns a picture of the land scans and their measurements.",
        annotations(read_only_hint = true)
    )]
    async fn fire_bullet(&self, Parameters(bullet): Parameters<BulletRequest>) -> Result<CallToolResult, ErrorData> {
        let bullet = bullet.fire().map_err(refused)?;
        let mut result = answer(&BulletReport::of(&bullet))?;
        let picture = BASE64_STANDARD.encode(bullet.image().to_png());
        result.content.push(ContentBlock::image(picture, "image/png"));
        Ok(result)
    }

    #[tool(
        description = "Compare two simulated bullets land by land and give the true answer beside the similarity. Bullets from guns with different rifling get no similarity. For exploring the simulator, not for real evidence.",
        annotations(read_only_hint = true)
    )]
    async fn compare_bullets(&self, Parameters(pair): Parameters<CompareRequest>) -> Result<CallToolResult, ErrorData> {
        answer(&pair.report().map_err(refused)?)
    }

    #[tool(
        description = "Write a simulated bullet to a new folder as one X3P scan per land, with a picture and the true answers.",
        annotations(destructive_hint = false)
    )]
    async fn save_scans(
        &self,
        Parameters(SaveRequest { bullet, folder }): Parameters<SaveRequest>,
    ) -> Result<CallToolResult, ErrorData> {
        let bullet = bullet.fire().map_err(refused)?;
        Folder::create(&folder)
            .and_then(|mut f| f.add(&bullet))
            .map_err(|e| ErrorData::invalid_params(format!("{e:#}"), None))?;
        answer(&json!({ "simulated": true, "folder": folder }))
    }
}

#[tool_handler(
    name = "truebore",
    instructions = "Truebore simulates rifled handgun barrels, the bullets they fire and the 3-D scans of those bullets. Everything is named by gun, seed, barrel and shot, and the same numbers always give the same result. Everything it returns is simulated. Never present it as real evidence."
)]
impl ServerHandler for Truebore {}

fn answer(value: &impl Serialize) -> Result<CallToolResult, ErrorData> {
    serde_json::to_value(value).map(CallToolResult::structured).map_err(failed)
}

fn refused(Refused(message): Refused) -> ErrorData {
    ErrorData::invalid_params(message, None)
}

fn failed(error: impl std::fmt::Display) -> ErrorData {
    ErrorData::internal_error(error.to_string(), None)
}
