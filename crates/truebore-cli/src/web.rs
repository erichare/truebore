//! The web API. Every address names what it returns by number, so answers can be cached forever.

use crate::files::png;
use crate::service::{BarrelReport, BarrelRequest, BulletReport, BulletRequest, CompareRequest, ComparisonReport};
use anyhow::Context;
use axum::extract::{Path, Query};
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde_json::{json, Value};
use std::{collections::BTreeMap, net::SocketAddr};
use tokio::net::TcpListener;
use truebore::{shape_traits, Land, RecipeError, COLUMN_UM, PARAMETERS, ROW_UM};

/// Settings to change, given as `?mark_height=2&pitting=0.1`.
type Settings = Query<BTreeMap<String, f64>>;

pub async fn serve(addr: SocketAddr) -> anyhow::Result<()> {
    let listener = TcpListener::bind(addr).await.with_context(|| format!("cannot listen on {addr}"))?;
    println!("Truebore is listening on http://{}", listener.local_addr()?);
    Ok(axum::serve(listener, router()).await?)
}

fn router() -> Router {
    Router::new()
        .route("/", get(index))
        .route("/v1/parameters", get(parameters))
        .route("/v1/barrels/{seed}/{barrel}", get(barrel))
        .route("/v1/bullets/{seed}/{barrel}/{shot}", get(bullet))
        .route("/v1/bullets/{seed}/{barrel}/{shot}/image.png", get(image))
        .route("/v1/bullets/{seed}/{barrel}/{shot}/lands/{land}", get(heights))
        .route("/v1/bullets/{seed}/{barrel}/{shot}/lands/{land}/scan.x3p", get(scan))
        .route("/v1/compare", post(compare))
}

async fn index() -> Json<Value> {
    Json(json!({
        "name": "Truebore",
        "version": env!("CARGO_PKG_VERSION"),
        "documentation": "https://erichare.github.io/truebore/docs.html",
        "try": ["/v1/parameters", "/v1/barrels/2026/0", "/v1/bullets/2026/0/0", "/v1/bullets/2026/0/0/image.png"],
    }))
}

async fn parameters() -> Json<Value> {
    Json(json!({ "settings": PARAMETERS, "measured_shape": shape_traits() }))
}

async fn barrel(
    Path((seed, barrel)): Path<(u64, u64)>,
    Query(settings): Settings,
) -> Result<Json<BarrelReport>, Problem> {
    work(move || Ok(Json(BarrelRequest { seed, barrel, settings }.report()?))).await
}

async fn bullet(Path(place): Path<(u64, u64, u64)>, Query(settings): Settings) -> Result<Json<BulletReport>, Problem> {
    work(move || Ok(Json(BulletReport::of(&named(place, settings).fire()?)))).await
}

async fn image(Path(place): Path<(u64, u64, u64)>, Query(settings): Settings) -> Result<Response, Problem> {
    work(move || {
        let picture = png(&named(place, settings).fire()?.image())?;
        Ok(([(header::CONTENT_TYPE, "image/png")], picture).into_response())
    })
    .await
}

/// Heights row by row from the base up, with `null` for lost points.
async fn heights(
    Path((seed, barrel, shot, land)): Path<(u64, u64, u64, usize)>,
    Query(settings): Settings,
) -> Result<Json<Value>, Problem> {
    work(move || {
        let scan = one_land(&named((seed, barrel, shot), settings), land)?;
        let rows: Vec<&[f64]> = (0..scan.heights.rows).map(|r| &scan.heights.row(r)[..scan.columns]).collect();
        Ok(Json(json!({
            "simulated": true, "column_um": COLUMN_UM, "row_um": ROW_UM,
            "left_groove": scan.edges.0, "right_groove": scan.edges.1, "heights_um": rows,
        })))
    })
    .await
}

async fn scan(
    Path((seed, barrel, shot, land)): Path<(u64, u64, u64, usize)>,
    Query(settings): Settings,
) -> Result<Response, Problem> {
    work(move || {
        let scan = one_land(&named((seed, barrel, shot), settings), land)?;
        let file = scan.to_x3p(&format!("Seed {seed}, barrel {barrel}, shot {shot}, land {land}."))?;
        let name = format!("attachment; filename=\"SIMULATED-{seed}-{barrel}-{shot}-land{land}.x3p\"");
        Ok(([(header::CONTENT_TYPE, "application/octet-stream".into()), (header::CONTENT_DISPOSITION, name)], file)
            .into_response())
    })
    .await
}

async fn compare(Json(request): Json<CompareRequest>) -> Result<Json<ComparisonReport>, Problem> {
    work(move || Ok(Json(request.report()?))).await
}

fn named((seed, barrel, shot): (u64, u64, u64), settings: BTreeMap<String, f64>) -> BulletRequest {
    BulletRequest { seed, barrel, shot, settings }
}

/// A land by its number, counting from 1.
fn one_land(bullet: &BulletRequest, land: usize) -> Result<Land, Problem> {
    let index = land.checked_sub(1).filter(|&i| i < truebore::LANDS).ok_or(Problem::NoSuchLand)?;
    Ok(bullet.fire()?.lands.swap_remove(index))
}

/// Runs a simulation away from the threads that answer requests.
async fn work<T: Send + 'static>(job: impl FnOnce() -> Result<T, Problem> + Send + 'static) -> Result<T, Problem> {
    tokio::task::spawn_blocking(job).await.map_err(|e| Problem::Internal(e.into()))?
}

enum Problem {
    Setting(RecipeError),
    NoSuchLand,
    Internal(anyhow::Error),
}

impl From<RecipeError> for Problem {
    fn from(error: RecipeError) -> Self {
        Problem::Setting(error)
    }
}

impl From<anyhow::Error> for Problem {
    fn from(error: anyhow::Error) -> Self {
        Problem::Internal(error)
    }
}

impl From<truebore::X3pError> for Problem {
    fn from(error: truebore::X3pError) -> Self {
        Problem::Internal(error.into())
    }
}

impl IntoResponse for Problem {
    fn into_response(self) -> Response {
        let (status, message) = match self {
            Problem::Setting(error) => (StatusCode::BAD_REQUEST, error.to_string()),
            Problem::NoSuchLand => (StatusCode::NOT_FOUND, "lands are numbered 1 to 6".into()),
            Problem::Internal(error) => {
                eprintln!("{error:?}");
                (StatusCode::INTERNAL_SERVER_ERROR, "the simulation failed".into())
            }
        };
        (status, Json(json!({ "error": message }))).into_response()
    }
}
