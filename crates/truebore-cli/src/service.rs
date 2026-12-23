//! What the web API and the MCP server have in common. Both ask for things by number, so nothing
//! has to be stored between calls.

use rmcp::schemars::{self, JsonSchema};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use truebore::{Barrel, Bullet, Comparison, Recipe, RecipeError, COLUMN_UM, LANDS};

/// Names a barrel.
#[derive(Clone, Debug, Deserialize, JsonSchema)]
pub struct BarrelRequest {
    /// Seed of the set. The same seed always gives the same barrels.
    pub seed: u64,
    /// Number of the barrel in the set, from 0. Barrels 0 to 4 share a tool, then 5 to 9, and so on.
    pub barrel: u64,
    /// Settings to change by name. The rest come from a recipe fitted to a real barrel.
    #[serde(default)]
    pub settings: BTreeMap<String, f64>,
}

/// Names a bullet.
#[derive(Clone, Debug, Deserialize, JsonSchema)]
pub struct BulletRequest {
    /// Seed of the set. The same seed always gives the same barrels.
    pub seed: u64,
    /// Number of the barrel in the set, from 0. Barrels 0 to 4 share a tool, then 5 to 9, and so on.
    pub barrel: u64,
    /// Number of the shot from that barrel, from 0.
    pub shot: u64,
    /// Settings to change by name. The rest come from a recipe fitted to a real barrel.
    #[serde(default)]
    pub settings: BTreeMap<String, f64>,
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
    seed: u64,
    barrel: u64,
    land_widths_um: [f64; LANDS],
    recipe: Recipe,
}

/// A bullet in numbers.
#[derive(Debug, Serialize)]
pub struct BulletReport {
    simulated: bool,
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
    #[serde(flatten)]
    comparison: Comparison,
    same_barrel: bool,
    /// The rotation that lines the lands up, when one barrel fired both.
    true_rotation: Option<usize>,
    note: &'static str,
}

impl BarrelRequest {
    pub fn make(&self) -> Result<Barrel, RecipeError> {
        let recipe = Recipe::of_barrel(self.seed, self.barrel).with(&self.settings)?;
        Ok(Barrel::with_recipe(self.seed, self.barrel, recipe))
    }

    pub fn report(&self) -> Result<BarrelReport, RecipeError> {
        let barrel = self.make()?;
        Ok(BarrelReport {
            simulated: true,
            seed: self.seed,
            barrel: self.barrel,
            land_widths_um: std::array::from_fn(|l| barrel.land_width(l)),
            recipe: barrel.recipe().clone(),
        })
    }
}

impl BulletRequest {
    pub fn fire(&self) -> Result<Bullet, RecipeError> {
        let BulletRequest { seed, barrel, shot, settings } = self.clone();
        Ok(BarrelRequest { seed, barrel, settings }.make()?.fire(shot))
    }
}

impl CompareRequest {
    pub fn report(&self) -> Result<ComparisonReport, RecipeError> {
        let (first, second) = (self.first.fire()?, self.second.fire()?);
        // Changed settings make another barrel, even under the same number.
        let name = |b: &BulletRequest| (b.seed, b.barrel, b.settings.clone());
        let same_barrel = name(&self.first) == name(&self.second);
        Ok(ComparisonReport {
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
        BulletReport { simulated: true, barrel: bullet.barrel, shot: bullet.shot, lands: lands.collect() }
    }
}
