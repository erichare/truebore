//! A fired bullet and its scans.

use crate::compare::Signature;
use crate::grid::{interpolate, Edge, Grid};
use crate::gun::Gun;
use crate::COLUMN_UM;

/// Rows of the map a land is reduced to before comparison.
const MAP_ROWS: usize = 32;
/// Columns of a scan that the map leaves out, half at each side.
const MAP_MARGIN: usize = 128;

/// A bullet fired from a known barrel.
#[derive(Clone, Debug)]
pub struct Bullet {
    /// The gun that fired it.
    pub gun: Gun,
    /// Seed of the set.
    pub seed: u64,
    /// Which barrel of the set fired it.
    pub barrel: u64,
    /// Which shot of that barrel it was.
    pub shot: u64,
    /// The bullet's first land was pressed by this land of the barrel.
    pub roll: usize,
    /// The land scans, in order around the bullet.
    pub lands: Vec<Land>,
}

impl Bullet {
    /// The average line pattern of each land, ready to compare with another bullet.
    pub fn signature(&self) -> Signature {
        Signature::new(Some(self.gun), self.lands.iter().map(Land::map))
    }

    /// How far to turn `other` so its lands line up with this bullet's, if one barrel fired both.
    pub fn true_rotation(&self, other: &Bullet) -> usize {
        (self.roll + self.gun.lands - other.roll) % self.gun.lands
    }
}

/// The scan of one land.
#[derive(Clone, Debug)]
pub struct Land {
    /// The land of the barrel that pressed it.
    pub barrel_land: usize,
    /// Heights in micrometers. Row 0 is nearest the base, and lost points are `NaN`.
    pub heights: Grid,
    /// Columns the scan covers. Everything past them is empty.
    pub columns: usize,
    /// Columns where the left and right groove begin.
    pub edges: (usize, usize),
}

impl Land {
    /// The same scan seen in a mirror, which is what turning the rifling the other way does.
    pub(crate) fn mirrored(self) -> Land {
        let Land { barrel_land, heights: z, columns, edges: (left, right) } = self;
        let heights =
            Grid::from_fn(z.rows, z.cols, |r, c| if c < columns { z[(r, columns - 1 - c)] } else { f64::NAN });
        Land { barrel_land, heights, columns, edges: (columns - right, columns - left) }
    }

    /// Heights with the curve of the bullet taken out.
    pub fn flattened(&self) -> Grid {
        let [a, b, c] = self.curve();
        let z = &self.heights;
        Grid::from_fn(z.rows, z.cols, |r, col| {
            let x = col as f64 * COLUMN_UM / 1000.0;
            z[(r, col)] - (a + b * x + c * x * x)
        })
    }

    /// Radius in millimeters of the curve across the land, as the scan shows it.
    pub fn radius(&self) -> f64 {
        // Heights are in micrometers and distances in millimeters.
        -1000.0 / (2.0 * self.curve()[2])
    }

    /// Fits height = a + bx + cx² between the grooves, with x in millimeters.
    fn curve(&self) -> [f64; 3] {
        let z = &self.heights;
        let points = (self.edges.0 + 41..self.edges.1.saturating_sub(40)).filter_map(|col| {
            let height = median((0..z.rows).map(|r| z[(r, col)]))?;
            Some((col as f64 * COLUMN_UM / 1000.0, height))
        });
        fit_parabola(points)
    }

    /// The land between its grooves on a standard grid, with the curve and the finest noise removed.
    pub fn map(&self) -> Grid {
        self.map_onto(self.heights.cols - MAP_MARGIN)
    }

    /// The same on a grid of any width, with the land in the middle.
    pub(crate) fn map_onto(&self, map_cols: usize) -> Grid {
        let (left, right) = self.edges;
        let per_row = self.heights.rows / MAP_ROWS;
        let rows = Grid::from_fn(MAP_ROWS, right - left, |r, c| {
            median((0..per_row).map(|k| self.heights[(r * per_row + k, left + c)])).unwrap_or(f64::NAN)
        });
        let (fine, broad) = (blur_measured(&rows, 6.0 / COLUMN_UM), blur_measured(&rows, 110.0 / COLUMN_UM));
        let marks = Grid::from_fn(rows.rows, rows.cols, |r, c| {
            let v = fine[(r, c)] - broad[(r, c)];
            if v.is_finite() {
                v
            } else {
                0.0
            }
        });
        let columns: Vec<f64> = (0..marks.cols).map(|c| c as f64).collect();
        let shift = (marks.cols as f64 - map_cols as f64) / 2.0;
        Grid::from_fn(MAP_ROWS, map_cols, |r, c| {
            let x = c as f64 + shift;
            let on_land = (0.0..=marks.cols as f64 - 1.0).contains(&x);
            if on_land {
                interpolate(x, &columns, marks.row(r)).clamp(-6.0, 6.0)
            } else {
                0.0
            }
        })
    }
}

/// Blur along rows that skips lost points.
pub(crate) fn blur_measured(grid: &Grid, width: f64) -> Grid {
    let filled = Grid::from_fn(grid.rows, grid.cols, |r, c| if grid[(r, c)].is_finite() { grid[(r, c)] } else { 0.0 });
    let measured = Grid::from_fn(grid.rows, grid.cols, |r, c| f64::from(u8::from(grid[(r, c)].is_finite())));
    let (sum, weight) = (filled.blur_cols(width, Edge::Nearest), measured.blur_cols(width, Edge::Nearest));
    Grid::from_fn(grid.rows, grid.cols, |r, c| {
        let w = weight[(r, c)];
        if w > 0.05 {
            sum[(r, c)] / w
        } else {
            f64::NAN
        }
    })
}

/// The middle of the measured values, if there are any.
pub(crate) fn median(values: impl Iterator<Item = f64>) -> Option<f64> {
    let mut v: Vec<f64> = values.filter(|v| v.is_finite()).collect();
    v.sort_by(f64::total_cmp);
    let n = v.len();
    (n > 0).then(|| (v[(n - 1) / 2] + v[n / 2]) / 2.0)
}

/// Least squares fit of y = a + bx + cx².
pub(crate) fn fit_parabola(points: impl Iterator<Item = (f64, f64)>) -> [f64; 3] {
    let mut m = [[0.0; 4]; 3];
    for (x, y) in points {
        let powers = [1.0, x, x * x];
        for (row, p) in m.iter_mut().zip(powers) {
            for (value, q) in row.iter_mut().zip([1.0, x, x * x, y]) {
                *value += p * q;
            }
        }
    }
    // Gauss-Jordan elimination. The matrix is positive definite, so no row swaps are needed.
    for i in 0..3 {
        let pivot = m[i];
        for (j, row) in m.iter_mut().enumerate() {
            if j != i {
                let factor = row[i] / pivot[i];
                row.iter_mut().zip(pivot).for_each(|(v, p)| *v -= factor * p);
            }
        }
    }
    [m[0][3] / m[0][0], m[1][3] / m[1][1], m[2][3] / m[2][2]]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parabola_fit_recovers_its_input() {
        let fit = fit_parabola((0..50).map(|i| i as f64 / 20.0).map(|x| (x, 3.0 - 2.0 * x + 0.5 * x * x)));
        for (got, want) in fit.iter().zip([3.0, -2.0, 0.5]) {
            assert!((got - want).abs() < 1e-9, "{fit:?}");
        }
    }
}
