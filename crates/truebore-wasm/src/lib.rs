//! Truebore for web pages. The hosted tool and the live documentation both run on this.

use serde_json::json;
use truebore::{shape_traits, Barrel, Bullet, Grid, Image, Recipe, Signature, COLS, COLUMN_UM, LANDS, PARAMETERS};
use wasm_bindgen::prelude::*;

/// Every setting with its range and meaning, the middle fitted recipe, and the measured land shape,
/// as JSON.
#[wasm_bindgen]
pub fn parameters() -> String {
    json!({ "settings": PARAMETERS, "typical": Recipe::typical(), "shape": shape_traits() }).to_string()
}

/// A virtual barrel.
#[wasm_bindgen]
pub struct Gun(Barrel);

#[wasm_bindgen]
impl Gun {
    /// Makes barrel number `index` of a set. `recipe` is a full recipe as JSON, or empty to use the
    /// one that belongs to this barrel.
    #[wasm_bindgen(constructor)]
    pub fn new(seed: u32, index: u32, recipe: &str) -> Result<Gun, JsError> {
        let (seed, index) = (seed.into(), index.into());
        if recipe.is_empty() {
            return Ok(Gun(Barrel::new(seed, index)));
        }
        // Setting each value by name checks its range.
        let changes = serde_json::from_str(recipe)?;
        Ok(Gun(Barrel::with_recipe(seed, index, Recipe::typical().with(&changes)?)))
    }

    /// Width of each land in micrometers.
    pub fn widths(&self) -> Vec<f64> {
        (0..LANDS).map(|l| self.0.land_width(l)).collect()
    }

    /// The marks on the six lands, one after another, in micrometers.
    pub fn marks(&self) -> Vec<f32> {
        floats((0..LANDS).map(|l| self.0.land_marks(l)))
    }

    /// A picture of the marks on one land.
    pub fn picture(&self, land: usize) -> Picture {
        let half = (self.0.land_width(land) / COLUMN_UM / 2.0) as usize;
        Picture(Image::of(&self.0.land_marks(land), COLS / 2 - half..COLS / 2 + half))
    }

    /// Fires the barrel and scans the bullet.
    pub fn fire(&self, shot: u32) -> Shot {
        let bullet = self.0.fire(shot.into());
        Shot { signature: bullet.signature(), bullet }
    }
}

/// A fired bullet.
#[wasm_bindgen]
pub struct Shot {
    bullet: Bullet,
    signature: Signature,
}

#[wasm_bindgen]
impl Shot {
    /// The barrel land that pressed the bullet's first land, counting from 0.
    #[wasm_bindgen(getter)]
    pub fn roll(&self) -> usize {
        self.bullet.roll
    }

    /// A picture of the scan pressed by one land of the barrel.
    pub fn picture(&self, barrel_land: usize) -> Picture {
        Picture(self.bullet.lands[(barrel_land + LANDS - self.bullet.roll) % LANDS].image())
    }

    /// Heights of the six lands, one after another, with each land's curve taken out.
    pub fn heights(&self) -> Vec<f32> {
        floats(self.bullet.lands.iter().map(|land| land.flattened()))
    }

    /// Columns of the left and right groove of each land.
    pub fn edges(&self) -> Vec<u32> {
        self.bullet.lands.iter().flat_map(|l| [l.edges.0 as u32, l.edges.1 as u32]).collect()
    }

    /// Radius of each land's curve in millimeters.
    pub fn radii(&self) -> Vec<f64> {
        self.bullet.lands.iter().map(|l| l.radius()).collect()
    }

    /// How alike two bullets are, from the best rotation of six land correlations.
    pub fn similarity(&self, other: &Shot) -> f64 {
        self.signature.compare(&other.signature).similarity
    }

    /// One land as an X3P file. Its metadata says SIMULATED.
    pub fn x3p(&self, land: usize) -> Result<Vec<u8>, JsError> {
        let scan = self.bullet.lands.get(land).ok_or_else(|| JsError::new("lands are numbered 0 to 5"))?;
        Ok(scan.to_x3p(&format!("Barrel {}, shot {}, land {}.", self.bullet.barrel, self.bullet.shot, land + 1))?)
    }
}

fn floats(grids: impl Iterator<Item = Grid>) -> Vec<f32> {
    grids.flat_map(|g| g.data).map(|v| v as f32).collect()
}

/// A picture ready for a canvas.
#[wasm_bindgen]
pub struct Picture(Image);

#[wasm_bindgen]
impl Picture {
    /// Width in pixels.
    #[wasm_bindgen(getter)]
    pub fn width(&self) -> usize {
        self.0.width
    }

    /// Red, green, blue and opacity for each pixel.
    pub fn rgba(&self) -> Vec<u8> {
        self.0.rgb.as_chunks::<3>().0.iter().flat_map(|&[r, g, b]| [r, g, b, 255]).collect()
    }
}
