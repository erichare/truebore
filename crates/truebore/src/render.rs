//! Pictures of a surface, lit from the left so slopes show.

use crate::bullet::{Bullet, Land};
use crate::grid::Grid;
use crate::{COLUMN_UM, ROW_UM};
use std::ops::Range;

/// An RGB picture, three bytes per pixel, top row first.
#[derive(Clone, Debug)]
pub struct Image {
    /// Width in pixels.
    pub width: usize,
    /// Height in pixels.
    pub height: usize,
    /// Red, green and blue for each pixel.
    pub rgb: Vec<u8>,
}

/// Verity's navy and bone, with brass between them.
const DARK: [f64; 3] = [14.0, 32.0, 54.0];
const MIDDLE: [f64; 3] = [169.0, 128.0, 62.0];
const LIGHT: [f64; 3] = [246.0, 239.0, 224.0];
const EMPTY: [u8; 3] = [12, 20, 32];

impl Image {
    /// Pictures the given columns of a surface at true proportions, base at the bottom.
    pub fn of(surface: &Grid, columns: Range<usize>) -> Image {
        let stretch = ROW_UM / COLUMN_UM;
        let (width, height) = (columns.len(), (surface.rows as f64 * stretch) as usize);
        let mut rgb = Vec::with_capacity(3 * width * height);
        for y in 0..height {
            let row = surface.rows - 1 - ((y as f64 / stretch) as usize).min(surface.rows - 1);
            let line = surface.row(row);
            for c in columns.clone() {
                let slope = match (c.checked_sub(1).and_then(|c| line.get(c)), line.get(c + 1)) {
                    (Some(a), Some(b)) => b - a,
                    _ => f64::NAN,
                };
                rgb.extend(if slope.is_finite() { tint(0.5 + 0.24 * slope) } else { EMPTY });
            }
        }
        Image { width, height, rgb }
    }

    /// Lays pictures out in rows of `across`, with a thin border.
    pub fn sheet(images: &[Image], across: usize) -> Image {
        const BORDER: usize = 12;
        let cell = |f: fn(&Image) -> usize| images.iter().map(f).max().unwrap_or(0) + BORDER;
        let (cell_width, cell_height) = (cell(|i| i.width), cell(|i| i.height));
        let width = across * cell_width + BORDER;
        let height = images.len().div_ceil(across) * cell_height + BORDER;
        let mut rgb = EMPTY.repeat(width * height);
        for (i, image) in images.iter().enumerate() {
            let (left, top) = (BORDER + i % across * cell_width, BORDER + i / across * cell_height);
            for y in 0..image.height {
                let line = &image.rgb[3 * y * image.width..][..3 * image.width];
                rgb[3 * ((top + y) * width + left)..][..line.len()].copy_from_slice(line);
            }
        }
        Image { width, height, rgb }
    }
}

impl Land {
    /// A picture of the land between its grooves, with a little of each shoulder.
    pub fn image(&self) -> Image {
        let (left, right) = self.edges;
        Image::of(&self.flattened(), left.saturating_sub(8)..(right + 8).min(self.columns))
    }
}

impl Bullet {
    /// All lands in one picture, in two rows.
    pub fn image(&self) -> Image {
        Image::sheet(&self.lands.iter().map(Land::image).collect::<Vec<_>>(), self.lands.len().div_ceil(2))
    }
}

/// Dark to light through brass, for brightness 0 to 1.
fn tint(brightness: f64) -> [u8; 3] {
    let b = brightness.clamp(0.0, 1.0) * 2.0;
    let (from, to, share) = if b < 1.0 { (DARK, MIDDLE, b) } else { (MIDDLE, LIGHT, b - 1.0) };
    std::array::from_fn(|i| (from[i] + (to[i] - from[i]) * share) as u8)
}
