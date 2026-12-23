//! What the web API and the MCP server have in common. Both ask for things by number, so nothing
//! has to be stored between calls.

use rmcp::schemars::{self, JsonSchema};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use truebore::{Barrel, Bullet, Comparison, Gun, Recipe, RecipeError, COLUMN_UM, GUNS};

/// Names a barrel.
#[derive(Clone, Debug, PartialEq, Deserialize, JsonSchema)]
pub struct BarrelRequest {
    /// Seed of the set. The same seed always gives the same barrels.
    pub seed: u64,
    /// Number of the barrel in the set, from 1. Barrels 1 to 5 share a tool, then 6 to 10, and so on.
    pub barrel: u64,
    /// Short name of the gun, such as colt-1911. The Beretta 92 is the only one fitted to real scans.
    #[serde(default = "fitted_gun")]
    pub gun: String,
    /// Settings to change by name. The rest come from a recipe fitted to a real barrel.
    #[serde(default)]
    pub settings: BTreeMap<String, f64>,
}

fn fitted_gun() -> String {
    GUNS[0].id.into()
}

/// Names a bullet.
#[derive(Clone, Debug, Deserialize, JsonSchema)]
pub struct BulletRequest {
    #[serde(flatten)]
    pub barrel: BarrelRequest,
    /// Number of the shot from that barrel, from 1.
    pub shot: u64,
}

/// Why a request was turned down, in words for the person who made it.
#[derive(Debug)]
pub struct Refused(pub String);

impl From<RecipeError> for Refused {
    fn from(error: RecipeError) -> Self {
        Refused(error.to_string())
    }
}

/// A listed gun by its short name.
pub fn gun(id: &str) -> Result<&'static Gun, Refused> {
    let known = || GUNS.iter().map(|g| g.id).collect::<Vec<_>>().join(", ");
    Gun::find(id).ok_or_else(|| Refused(format!("there is no gun called {id}. Try one of {}", known())))
}

/// People count from 1 and the library counts from 0.
fn index(number: u64) -> Result<u64, Refused> {
    number.checked_sub(1).ok_or_else(|| Refused("barrels and shots are numbered from 1".into()))
}

/// Names two bullets.
#[derive(Clone, Debug, Deserialize, JsonSchema)]
pub struct CompareRequest {
    /// The first bullet.
    pub first: BulletRequest,
    /// The second bullet.
    pub second: BulletRequest,
}

/// A barrel in numbers.
#[derive(Debug, Serialize)]
pub struct BarrelReport {
    simulated: bool,
    gun: Gun,
    seed: u64,
    barrel: u64,
    land_widths_um: Vec<f64>,
    recipe: Recipe,
}

/// A bullet in numbers.
#[derive(Debug, Serialize)]
pub struct BulletReport {
    simulated: bool,
    gun: Gun,
    seed: u64,
    barrel: u64,
    shot: u64,
    lands: Vec<LandReport>,
}

#[derive(Debug, Serialize)]
struct LandReport {
    land: usize,
    /// The land of the barrel that pressed it. Both count from 1.
    barrel_land: usize,
    width_um: f64,
    radius_mm: f64,
    /// Share of the points between the grooves that were measured.
    measured: f64,
}

/// A comparison next to the true answer.
#[derive(Debug, Serialize)]
pub struct ComparisonReport {
    /// Whether the rifling is the same. When it is not, there is nothing to compare.
    same_class: bool,
    #[serde(flatten)]
    comparison: Option<Comparison>,
    same_barrel: bool,
    /// The rotation that lines the lands up, when one barrel fired both.
    true_rotation: Option<usize>,
    note: &'static str,
}

impl BarrelRequest {
    pub fn make(&self) -> Result<Barrel, Refused> {
        let index = index(self.barrel)?;
        let recipe = Recipe::of_barrel(self.seed, index).with(&self.settings)?;
        Ok(Barrel::with_recipe(gun(&self.gun)?, self.seed, index, recipe))
    }

    pub fn report(&self) -> Result<BarrelReport, Refused> {
        let barrel = self.make()?;
        Ok(BarrelReport {
            simulated: true,
            gun: *barrel.gun(),
            seed: self.seed,
            barrel: self.barrel,
            land_widths_um: (0..barrel.gun().lands).map(|l| barrel.land_width(l)).collect(),
            recipe: barrel.recipe().clone(),
        })
    }
}

impl BulletRequest {
    pub fn fire(&self) -> Result<Bullet, Refused> {
        Ok(self.barrel.make()?.fire(index(self.shot)?))
    }
}

impl CompareRequest {
    pub fn report(&self) -> Result<ComparisonReport, Refused> {
        let (first, second) = (self.first.fire()?, self.second.fire()?);
        // Changed settings make another barrel, even under the same number.
        let same_barrel = self.first.barrel == self.second.barrel;
        Ok(ComparisonReport {
            same_class: first.gun.same_class(&second.gun),
            comparison: first.signature().compare(&second.signature()),
            same_barrel,
            true_rotation: same_barrel.then(|| first.true_rotation(&second)),
            note: "A plain correlation of simulated scans. It is not forensic evidence.",
        })
    }
}

impl BulletReport {
    pub fn of(bullet: &Bullet) -> BulletReport {
        let lands = bullet.lands.iter().enumerate().map(|(i, land)| {
            let (left, right) = land.edges;
            let points = (0..land.heights.rows).flat_map(|r| &land.heights.row(r)[left..right]);
            let measured = points.filter(|v| v.is_finite()).count();
            LandReport {
                land: i + 1,
                barrel_land: land.barrel_land + 1,
                width_um: (right - left) as f64 * COLUMN_UM,
                radius_mm: land.radius(),
                measured: measured as f64 / (land.heights.rows * (right - left)) as f64,
            }
        });
        BulletReport {
            simulated: true,
            gun: bullet.gun,
            seed: bullet.seed,
            barrel: bullet.barrel + 1,
            shot: bullet.shot + 1,
            lands: lands.collect(),
        }
    }
}
