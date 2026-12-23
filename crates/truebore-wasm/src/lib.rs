//! Truebore for web pages. The hosted tool and the live documentation both run on this.

mod archive;

use serde_json::json;
use truebore::{shape_traits, Grid, Image, Recipe, COLUMN_UM, GUNS, PARAMETERS, TABLE_HEADER};
use wasm_bindgen::prelude::*;

/// Every gun, every setting with its range and meaning, the middle fitted recipe, and the measured
/// land shape, as JSON.
#[wasm_bindgen]
pub fn parameters() -> String {
    json!({ "guns": GUNS, "settings": PARAMETERS, "typical": Recipe::typical(), "shape": shape_traits() }).to_string()
}

/// A virtual barrel.
#[wasm_bindgen]
pub struct Barrel(truebore::Barrel);

#[wasm_bindgen]
impl Barrel {
    /// Makes barrel number `index` of a set, counting from 0. `recipe` is a full recipe as JSON, or
    /// empty to use the one that belongs to this barrel.
    #[wasm_bindgen(constructor)]
    pub fn new(gun: &str, seed: u32, index: u32, recipe: &str) -> Result<Barrel, JsError> {
        let gun = truebore::Gun::find(gun).ok_or_else(|| JsError::new("there is no such gun"))?;
        let (seed, index) = (seed.into(), index.into());
        if recipe.is_empty() {
            return Ok(Barrel(truebore::Barrel::of(gun, seed, index)));
        }
        // Setting each value by name checks its range.
        let changes = serde_json::from_str(recipe)?;
        Ok(Barrel(truebore::Barrel::with_recipe(gun, seed, index, Recipe::typical().with(&changes)?)))
    }

    /// Width of each land in micrometers.
    pub fn widths(&self) -> Vec<f64> {
        (0..self.0.gun().lands).map(|l| self.0.land_width(l)).collect()
    }

    /// The marks on the lands, one land after another, in micrometers.
    pub fn marks(&self) -> Vec<f32> {
        floats((0..self.0.gun().lands).map(|l| self.0.land_marks(l)))
    }

    /// A picture of the marks on one land.
    pub fn picture(&self, land: usize) -> Picture {
        let marks = self.0.land_marks(land);
        let (middle, half) = (marks.cols / 2, (self.0.land_width(land) / COLUMN_UM / 2.0) as usize);
        Picture(Image::of(&marks, middle - half..middle + half))
    }

    /// Fires the barrel and scans the bullet. Shots count from 0.
    pub fn fire(&self, shot: u32) -> Bullet {
        Bullet(self.0.fire(shot.into()))
    }
}

/// A fired bullet.
#[wasm_bindgen]
pub struct Bullet(truebore::Bullet);

#[wasm_bindgen]
impl Bullet {
    /// The barrel land that pressed the bullet's first land, counting from 0.
    #[wasm_bindgen(getter)]
    pub fn roll(&self) -> usize {
        self.0.roll
    }

    /// A picture of the scan pressed by one land of the barrel.
    pub fn picture(&self, barrel_land: usize) -> Picture {
        let count = self.0.lands.len();
        Picture(self.0.lands[(barrel_land + count - self.0.roll) % count].image())
    }

    /// Heights of the lands, one after another, with each land's curve taken out.
    pub fn heights(&self) -> Vec<f32> {
        floats(self.0.lands.iter().map(|land| land.flattened()))
    }

    /// Columns of the left and right groove of each land.
    pub fn edges(&self) -> Vec<u32> {
        self.0.lands.iter().flat_map(|l| [l.edges.0 as u32, l.edges.1 as u32]).collect()
    }

    /// Radius of each land's curve in millimeters.
    pub fn radii(&self) -> Vec<f64> {
        self.0.lands.iter().map(|l| l.radius()).collect()
    }

    /// What is needed to compare this bullet with others. It takes far less memory than the bullet.
    pub fn signature(&self) -> Signature {
        Signature(self.0.signature())
    }

    /// The true answers for each land, as lines of `lands.csv`.
    pub fn rows(&self) -> String {
        self.0.rows()
    }

    /// One land as an X3P file. Its metadata says SIMULATED.
    pub fn x3p(&self, land: usize) -> Result<Vec<u8>, JsError> {
        Ok(self.0.x3p(land)?)
    }
}

/// The line patterns of a bullet.
#[wasm_bindgen]
pub struct Signature(truebore::Signature);

#[wasm_bindgen]
impl Signature {
    /// How alike two bullets are, from the best rotation of the land correlations. Nothing when the
    /// rifling of the two guns differs.
    pub fn similarity(&self, other: &Signature) -> Option<f64> {
        self.0.compare(&other.0).map(|c| c.similarity)
    }

    /// The best comparison of two bullets as JSON, with the fit of every land of this bullet with every
    /// land of the other in `fits`. The comparison is missing when the rifling differs.
    pub fn compare(&self, other: &Signature) -> String {
        json!({ "best": self.0.compare(&other.0), "fits": self.0.fits(&other.0) }).to_string()
    }

    /// The line pattern of one land. The middle value is the middle of the land.
    pub fn line(&self, land: usize) -> Vec<f32> {
        self.0.lines()[land].clone()
    }
}

/// Land scans of one bullet that came from X3P files, in order around the bullet.
#[wasm_bindgen]
#[derive(Default)]
pub struct Scans(Vec<truebore::Scan>);

#[wasm_bindgen]
impl Scans {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Scans {
        Scans::default()
    }

    /// Adds a file. It holds one land, or a ribbon with every land of the bullet.
    pub fn add(&mut self, file: &[u8]) -> Result<(), JsError> {
        self.0.extend(truebore::Scan::read(file)?);
        Ok(())
    }

    /// Turns the bullet end for end. A file does not say which end is the base.
    pub fn turn(&mut self) {
        self.0 = std::mem::take(&mut self.0).into_iter().rev().map(truebore::Scan::turned).collect();
    }

    /// Size, grooves, curve and origin of each land, as JSON.
    pub fn about(&self) -> String {
        let land = |s: &truebore::Scan| {
            json!({ "rows": s.land.heights.rows, "cols": s.land.heights.cols, "edges": s.land.edges,
                "radius": s.radius, "row_um": s.row_um, "simulated": s.simulated })
        };
        json!(self.0.iter().map(land).collect::<Vec<_>>()).to_string()
    }

    /// Heights of the lands, one after another, with each land's curve taken out.
    pub fn heights(&self) -> Vec<f32> {
        floats(self.0.iter().map(|s| s.land.flattened()))
    }

    /// What is needed to compare this bullet with others.
    pub fn signature(&self) -> Signature {
        Signature(truebore::Signature::of_scans(&self.0))
    }
}

/// Bullets as one zip file, with their X3P scans, pictures and `lands.csv`. Join the pieces in order.
#[wasm_bindgen]
pub struct Archive {
    zip: archive::Archive,
    table: String,
}

#[wasm_bindgen]
impl Archive {
    #[wasm_bindgen(constructor)]
    #[allow(clippy::new_without_default)]
    pub fn new() -> Archive {
        Archive { zip: archive::Archive::default(), table: TABLE_HEADER.into() }
    }

    /// The next piece, holding every file of a bullet.
    pub fn add(&mut self, bullet: &Bullet) -> Result<Vec<u8>, JsError> {
        self.table += &bullet.0.rows();
        let mut piece = Vec::new();
        for (name, data) in bullet.0.files()? {
            piece.extend(self.zip.add(&name, &data).ok_or_else(full)?);
        }
        Ok(piece)
    }

    /// The last piece.
    pub fn finish(&mut self) -> Result<Vec<u8>, JsError> {
        let mut piece = self.zip.add("lands.csv", self.table.as_bytes()).ok_or_else(full)?;
        piece.extend(self.zip.finish());
        Ok(piece)
    }
}

fn full() -> JsError {
    JsError::new("One zip file holds 4 GB, about 850 bullets. Use the truebore command for larger sets.")
}

/// The first line of `lands.csv`.
#[wasm_bindgen]
pub fn table_header() -> String {
    TABLE_HEADER.into()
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
