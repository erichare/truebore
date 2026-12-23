//! The web API. Every address names what it returns by number, so answers can be cached forever.

use crate::service::{
    BarrelReport, BarrelRequest, BulletReport, BulletRequest, CompareRequest, ComparisonReport, Refused,
};
use anyhow::Context;
use axum::extract::{Path, Query};
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde_json::{json, Value};
use std::{collections::BTreeMap, net::SocketAddr};
use tokio::net::TcpListener;
use truebore::{shape_traits, Bullet, COLUMN_UM, GUNS, PARAMETERS, ROW_UM};

/// The gun and the settings to change, given as `?gun=colt-1911&mark_height=2`.
type Options = Query<BTreeMap<String, String>>;

pub async fn serve(addr: SocketAddr) -> anyhow::Result<()> {
    let listener = TcpListener::bind(addr).await.with_context(|| format!("cannot listen on {addr}"))?;
    println!("Truebore is listening on http://{}", listener.local_addr()?);
    Ok(axum::serve(listener, router()).await?)
}

fn router() -> Router {
    Router::new()
        .route("/", get(index))
        .route("/v1/guns", get(guns))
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
        "documentation": "https://erichare.me/truebore/docs.html",
        "try": ["/v1/guns", "/v1/parameters", "/v1/barrels/2026/1", "/v1/bullets/2026/1/1", "/v1/bullets/2026/1/1/image.png?gun=colt-1911"],
    }))
}

async fn guns() -> Json<Value> {
    Json(json!(GUNS))
}

async fn parameters() -> Json<Value> {
    Json(json!({ "settings": PARAMETERS, "measured_shape": shape_traits() }))
}

async fn barrel(
    Path((seed, barrel)): Path<(u64, u64)>,
    Query(options): Options,
) -> Result<Json<BarrelReport>, Problem> {
    work(move || Ok(Json(named_barrel(seed, barrel, options)?.report()?))).await
}

async fn bullet(Path(place): Path<(u64, u64, u64)>, Query(options): Options) -> Result<Json<BulletReport>, Problem> {
    work(move || Ok(Json(BulletReport::of(&named(place, options)?.fire()?)))).await
}

async fn image(Path(place): Path<(u64, u64, u64)>, Query(options): Options) -> Result<Response, Problem> {
    work(move || {
        let picture = named(place, options)?.fire()?.image().to_png();
        Ok(([(header::CONTENT_TYPE, "image/png")], picture).into_response())
    })
    .await
}

/// Heights row by row from the base up, with `null` for lost points.
async fn heights(
    Path((seed, barrel, shot, land)): Path<(u64, u64, u64, usize)>,
    Query(options): Options,
) -> Result<Json<Value>, Problem> {
    work(move || {
        let mut bullet = named((seed, barrel, shot), options)?.fire()?;
        let scan = bullet.lands.swap_remove(land_index(&bullet, land)?);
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
    Query(options): Options,
) -> Result<Response, Problem> {
    work(move || {
        let bullet = named((seed, barrel, shot), options)?.fire()?;
        let file = bullet.x3p(land_index(&bullet, land)?)?;
        let name = format!("attachment; filename=\"{}-land{land}.x3p\"", bullet.name());
        Ok(([(header::CONTENT_TYPE, "application/octet-stream".into()), (header::CONTENT_DISPOSITION, name)], file)
            .into_response())
    })
    .await
}

async fn compare(Json(request): Json<CompareRequest>) -> Result<Json<ComparisonReport>, Problem> {
    work(move || Ok(Json(request.report()?))).await
}

fn named_barrel(seed: u64, barrel: u64, mut options: BTreeMap<String, String>) -> Result<BarrelRequest, Refused> {
    let gun = options.remove("gun").unwrap_or_else(|| GUNS[0].id.into());
    let number = |(name, value): (String, String)| match value.parse() {
        Ok(number) => Ok((name, number)),
        Err(_) => Err(Refused(format!("{name} must be a number, not {value}"))),
    };
    Ok(BarrelRequest { seed, barrel, gun, settings: options.into_iter().map(number).collect::<Result<_, _>>()? })
}

fn named((seed, barrel, shot): (u64, u64, u64), options: BTreeMap<String, String>) -> Result<BulletRequest, Refused> {
    Ok(BulletRequest { barrel: named_barrel(seed, barrel, options)?, shot })
}

/// Where a land is in the bullet. Lands count from 1 in addresses.
fn land_index(bullet: &Bullet, land: usize) -> Result<usize, Problem> {
    land.checked_sub(1).filter(|&i| i < bullet.lands.len()).ok_or(Problem::NoSuchLand(bullet.lands.len()))
}

/// Runs a simulation away from the threads that answer requests.
async fn work<T: Send + 'static>(job: impl FnOnce() -> Result<T, Problem> + Send + 'static) -> Result<T, Problem> {
    tokio::task::spawn_blocking(job).await.map_err(|e| Problem::Internal(e.into()))?
}

enum Problem {
    Refused(Refused),
    NoSuchLand(usize),
    Internal(anyhow::Error),
}

impl From<Refused> for Problem {
    fn from(error: Refused) -> Self {
        Problem::Refused(error)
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
            Problem::Refused(Refused(message)) => (StatusCode::BAD_REQUEST, message),
            Problem::NoSuchLand(count) => (StatusCode::NOT_FOUND, format!("lands are numbered 1 to {count}")),
            Problem::Internal(error) => {
                eprintln!("{error:?}");
                (StatusCode::INTERNAL_SERVER_ERROR, "the simulation failed".into())
            }
        };
        (status, Json(json!({ "error": message }))).into_response()
    }
}
