//! Reading scans of real bullets: one land in each file, or a ribbon with every land in one file.
//!
//! Scanners differ in spacing, framing and the way up. A scan is put on the same kind of grid as a
//! simulated land, with its lines running up the rows, so both can be shown and compared alike.

use crate::bullet::{blur_measured, fit_parabola, median, Land};
use crate::compare::Signature;
use crate::grid::Grid;
use crate::ribbon::{self, Piece};
use crate::{COLUMN_UM, ROW_UM};
use ndarray::{Array2, Axis};
use std::ops::RangeInclusive;
use thiserror::Error;
use verity_x3p::{read_x3p_bytes, X3pError};

/// The widest scan taken for a single land, in micrometers. The widest land of any listed gun is 2.8 mm.
/// A longer scan is a ribbon.
const WIDEST_UM: f64 = 6000.0;
/// The largest spacing of points that can be in meters. It is 0.1 mm.
const MOST_SPACING: f64 = 1e-4;
/// Fewest and most rows of a scan. Comparison needs 32.
const ROW_RANGE: (f64, f64) = (32.0, 400.0);
/// A groove begins where the surface has climbed this far above the land, in micrometers. On simulated
/// scans, where the edge is known, the shoulder is about half its height there.
const SHOULDER_UM: f64 = 12.0;
/// The strongest curve a land can have, in micrometers of height for each square millimeter across. It is
/// that of a bullet 7.8 mm wide, the smallest pistol caliber.
const MOST_CURVE: f64 = -1000.0 / 7.8;
/// Steepest slant of the lines that is straightened, in micrometers across for each one along. It is
/// an angle of 8 degrees.
const MOST_SLANT: f64 = 0.14;

/// Radii of common pistol and revolver bullets in millimeters.
const RADII: RangeInclusive<f64> = 3.0..=6.5;
/// The narrowest land that can be compared, in columns. It is 0.8 mm.
pub(crate) const NARROWEST: usize = 200;
/// How much wider the comparison grid is than the land, in columns. It gives a real land the grid that a
/// simulated one of its size has, however much of the grooves was scanned.
const MAP_ROOM: usize = 35;

/// A land scan that came from a file.
#[derive(Clone, Debug)]
pub struct Scan {
    /// The scan on a grid of 4 µm columns. The barrel land is not known, so it is always 0.
    pub land: Land,
    /// Distance between rows in micrometers.
    pub row_um: f64,
    /// Radius of the bullet in millimeters: from the curve of the land, or from the length of a ribbon.
    pub radius: f64,
    /// Whether the file says that a simulator made it.
    pub simulated: bool,
}

/// Why a file cannot be used as a land scan.
#[derive(Debug, Error)]
pub enum ScanError {
    /// It is not a readable X3P file.
    #[error("this is not a readable X3P file")]
    File(#[from] X3pError),
    /// It covers more of the bullet than one land, and its lands cannot be told apart.
    #[error("this scan is {0:.1} mm long, but its lands cannot be told apart. Use one file for each land")]
    Wide(f64),
    /// There is too little to compare.
    #[error("this scan has too few measured points to show a land")]
    Empty,
}

impl Scan {
    /// Reads the bytes of an X3P file. It holds one land, or a ribbon with every land of the bullet, which
    /// gives one scan for each land in order around the bullet.
    pub fn read(file: &[u8]) -> Result<Vec<Scan>, ScanError> {
        let surface = read_x3p_bytes(file, &Default::default())?;
        let said = format!("{} {}", surface.general.creator, surface.general.comment);
        let simulated = said.contains("SIMULATED");
        // The standard asks for meters, but some scanners write micrometers.
        let um = if surface.increment_x() > MOST_SPACING { 1.0 } else { 1e6 };
        let mut spacing = (surface.increment_x() * um, surface.increment_y() * um);
        // Files count from the top of the picture, and rows here from the base.
        let mut heights = surface.data.mapv_into(|v| v * um);
        heights.invert_axis(Axis(0));
        if !(spacing.0 > 0.0 && spacing.1 > 0.0) || heights.len() < 1000 {
            return Err(ScanError::Empty);
        }
        let size = |z: &Array2<f64>, (dx, dy): (f64, f64)| (z.ncols() as f64 * dx, z.nrows() as f64 * dy);
        let (across, along) = size(&heights, spacing);
        let longest = across.max(along);
        // A ribbon is much longer around the bullet than along it.
        let sideways = if longest > WIDEST_UM { along > across } else { lines_run_sideways(&heights, spacing) };
        if sideways {
            // A quarter turn. A plain swap of rows and columns would mirror the bullet.
            heights = heights.reversed_axes();
            heights.invert_axis(Axis(1));
            spacing = (spacing.1, spacing.0);
        }
        let length = size(&heights, spacing).1;
        let rows = (length / ROW_UM).round().clamp(ROW_RANGE.0, ROW_RANGE.1);
        let row_um = length / rows;
        let grid = resample(&heights, spacing, (rows as usize, row_um));
        drop(heights);
        if longest <= WIDEST_UM {
            let grid = straighten(&grid, row_um, false);
            return Ok(vec![Scan::of_land(grid, None, row_um, None, simulated)?]);
        }
        let lands = ribbon::cut(&grid, row_um).ok_or(ScanError::Wide(longest / 1000.0))?;
        let radius = lands.unrolled.then_some(longest / 1000.0 / std::f64::consts::TAU);
        let scan = |piece: Piece| Scan::of_land(piece.heights, piece.edges, row_um, radius, simulated);
        lands.pieces.into_iter().map(scan).collect()
    }

    /// A land with its lines straight up. `expected` says about where its grooves begin.
    fn of_land(
        grid: Grid,
        expected: Option<(usize, usize)>,
        row_um: f64,
        radius: Option<f64>,
        simulated: bool,
    ) -> Result<Scan, ScanError> {
        let found = grooves(&grid).ok_or(ScanError::Empty)?;
        // Some scanners flatten the shoulders away, and then only the lines tell where the land ends.
        let near = |found: usize, expected: usize| if found.abs_diff(expected) > 40 { expected } else { found };
        let edges = expected.map_or(found, |e| (near(found.0, e.0), near(found.1, e.1)));
        let land = Land { barrel_land: 0, columns: grid.cols, heights: grid, edges };
        // Some files have the curve taken out already.
        let radius = radius.unwrap_or_else(|| land.radius());
        let radius = if RADII.contains(&radius) { radius } else { 4.5 };
        Ok(Scan { land, row_um, radius, simulated })
    }

    /// The scan turned end for end. A file does not say which end is the base, so two bullets can be the
    /// opposite way up.
    pub fn turned(mut self) -> Scan {
        let last = self.land.heights.cols;
        self.land.heights.data.reverse();
        self.land.edges = (last - 1 - self.land.edges.1, last - 1 - self.land.edges.0);
        self
    }
}

impl Signature {
    /// The line patterns of a bullet whose lands came from files, in order around the bullet.
    pub fn of_scans(scans: &[Scan]) -> Signature {
        let map = |Scan { land, .. }: &Scan| land.map_onto(land.edges.1 - land.edges.0 + MAP_ROOM);
        Signature::new(None, scans.iter().map(map))
    }
}

/// Whether heights change more along the rows than across them. The lines of a land run along the
/// bullet, so the surface is rough across it and smooth along it.
fn lines_run_sideways(z: &Array2<f64>, spacing: (f64, f64)) -> bool {
    let change = |down: usize, right: usize| {
        let (rows, cols) = (z.nrows().saturating_sub(down), z.ncols().saturating_sub(right));
        let every = (rows * cols / 20_000).max(1);
        median((0..rows * cols).step_by(every).map(|i| {
            let (r, c) = (i / cols, i % cols);
            (z[(r + down, c + right)] - z[(r, c)]).abs()
        }))
    };
    let steps = |um: f64| (20.0 / um).round().max(1.0) as usize;
    match (change(steps(spacing.1), 0), change(0, steps(spacing.0))) {
        (Some(along), Some(across)) => along > across,
        _ => false,
    }
}

/// Averages the measured points nearest to each place on the grid.
fn resample(z: &Array2<f64>, (dx, dy): (f64, f64), (rows, row_um): (usize, f64)) -> Grid {
    let cols = ((z.ncols() - 1) as f64 * dx / COLUMN_UM) as usize + 1;
    // At least one point, for a scan with fewer points than the grid.
    let range = |from: f64, to: f64, n: usize| {
        let from = (from.ceil().max(0.0) as usize).min(n - 1);
        from..(to.ceil() as usize).clamp(from + 1, n)
    };
    let (down, right) = (row_um / dy, COLUMN_UM / dx);
    Grid::from_fn(rows, cols, |r, c| {
        let (r, c) = (r as f64, c as f64);
        let (mut sum, mut count) = (0.0, 0.0);
        for y in range(r * down, (r + 1.0) * down, z.nrows()) {
            for x in range((c - 0.5) * right, (c + 0.5) * right, z.ncols()) {
                let v = z[(y, x)];
                if v.is_finite() {
                    sum += v;
                    count += 1.0;
                }
            }
        }
        sum / count
    })
}

/// Slants the scan back so its lines run straight up. The best slant is the one where the average of
/// all rows keeps the most relief, because lines that drift sideways average away. A ring goes on at its
/// other end.
pub(crate) fn straighten(z: &Grid, row_um: f64, ring: bool) -> Grid {
    let (fine, broad) = (blur_measured(z, 6.0 / COLUMN_UM), blur_measured(z, 60.0 / COLUMN_UM));
    let marks = Grid::from_fn(z.rows, z.cols, |r, c| (fine[(r, c)] - broad[(r, c)]).clamp(-4.0, 4.0));
    let wrapped = |c: isize| {
        if ring {
            Some(c.rem_euclid(z.cols as isize) as usize)
        } else {
            usize::try_from(c).ok().filter(|&c| c < z.cols)
        }
    };
    let place = |slant: f64, r: usize| slant * (r as f64 - z.rows as f64 / 2.0) * row_um / COLUMN_UM;
    let relief = |slant: f64| -> f64 {
        let mut sums = vec![(0.0, 0.0); z.cols];
        for r in 0..z.rows {
            let shift = place(slant, r).round() as isize;
            for (c, (sum, count)) in sums.iter_mut().enumerate() {
                if let Some(v) = wrapped(c as isize + shift).map(|c| marks[(r, c)]) {
                    if v.is_finite() {
                        *sum += v;
                        *count += 1.0;
                    }
                }
            }
        }
        let means = sums.iter().filter(|s| s.1 > z.rows as f64 / 2.0).map(|s| (s.0 / s.1).powi(2));
        let (total, n) = means.fold((0.0, 0.0), |(t, n), v| (t + v, n + 1.0));
        total / f64::max(n, 1.0)
    };
    let best_of = |slants: &mut dyn Iterator<Item = f64>| {
        slants.map(|s| (s, relief(s))).max_by(|a, b| a.1.total_cmp(&b.1)).map_or(0.0, |s| s.0)
    };
    // First in coarse steps, then in steps that move the end of a long scan by one column.
    let step = MOST_SLANT / 28.0;
    let near = best_of(&mut (-28..=28).map(|i| i as f64 * step));
    let finer = (step * z.rows as f64 * row_um / COLUMN_UM / 2.0).ceil().clamp(1.0, 12.0);
    let best = best_of(&mut (-(finer as i32) + 1..finer as i32).map(|i| near + f64::from(i) / finer * step));
    if best == 0.0 {
        return z.clone();
    }
    Grid::from_fn(z.rows, z.cols, |r, c| {
        let x = c as f64 + place(best, r);
        let (left, share) = (x.floor(), x - x.floor());
        let at = |c: f64| wrapped(c as isize).map_or(f64::NAN, |c| z[(r, c)]);
        match (at(left), at(left + 1.0)) {
            (a, b) if a.is_finite() && b.is_finite() => a + share * (b - a),
            (a, b) => {
                if share < 0.5 {
                    a
                } else {
                    b
                }
            }
        }
    })
}

/// The parabola through a land. One that curves more than any bullet does is made to curve less.
fn curve_of(points: impl Iterator<Item = (f64, f64)> + Clone) -> [f64; 3] {
    let curve = fit_parabola(points.clone());
    if curve[2] >= MOST_CURVE {
        return curve;
    }
    // The best line through what is left.
    let (mut n, mut sx, mut sy, mut sxx, mut sxy) = (0.0, 0.0, 0.0, 0.0, 0.0);
    for (x, v) in points {
        let y = v - MOST_CURVE * x * x;
        n += 1.0;
        sx += x;
        sy += y;
        sxx += x * x;
        sxy += x * y;
    }
    let slope = (n * sxy - sx * sy) / (n * sxx - sx * sx);
    [(sy - slope * sx) / n, slope, MOST_CURVE]
}

/// Columns where the left and right groove begin. Where a scan stops before the groove, its last
/// measured column is used.
fn grooves(z: &Grid) -> Option<(usize, usize)> {
    let line: Vec<Option<f64>> = (0..z.cols)
        .map(|c| {
            let column = || (0..z.rows).map(|r| z[(r, c)]);
            (column().filter(|v| v.is_finite()).count() * 3 > z.rows).then(|| median(column())).flatten()
        })
        .collect();
    let (first, last) = (line.iter().position(Option::is_some)?, line.iter().rposition(Option::is_some)?);
    if last - first < NARROWEST {
        return None;
    }
    // The land curves like the bullet and its shoulders stand above it. Past them a scan can fall back to
    // the height of the land, so the search goes out from the middle and stops at the first shoulder.
    let points: Vec<(usize, (f64, f64))> =
        line.iter().enumerate().filter_map(|(c, v)| v.map(|v| (c, (c as f64 * COLUMN_UM / 1000.0, v)))).collect();
    let above = |curve: &[f64; 3], (x, v): (f64, f64)| v - (curve[0] + curve[1] * x + curve[2] * x * x);
    let (middle, quarter) = ((first + last) / 2, (last - first) / 4);
    let mut edges = (middle - quarter, middle + quarter);
    for _ in 0..12 {
        let land = || points.iter().filter(|p| (edges.0..=edges.1).contains(&p.0)).map(|p| p.1);
        let mut curve = curve_of(land());
        for _ in 0..6 {
            let size = median(land().map(|p| above(&curve, p).abs()))?.max(0.5);
            curve = curve_of(land().filter(|&p| above(&curve, p).abs() < 3.0 * size));
        }
        let high = |c: usize| line[c].is_none_or(|v| above(&curve, (c as f64 * COLUMN_UM / 1000.0, v)) > SHOULDER_UM);
        // The first place, going out from the middle, that stays high.
        let stays = |c: usize, step: isize| {
            let next = (0..15).filter_map(|i| c.checked_add_signed(i * step));
            next.take_while(|&c| (first..=last).contains(&c)).all(high)
        };
        let left = (first..=middle).rev().find(|&c| stays(c, -1)).unwrap_or(first);
        let right = (middle..=last).find(|&c| stays(c, 1)).unwrap_or(last);
        // A little farther each time, because a curve says little about places far outside its points.
        let next = (left.max(edges.0.saturating_sub(quarter / 3)), right.min(edges.1 + quarter / 3));
        if next == edges {
            break;
        }
        edges = next;
    }
    let (left, right) = edges;
    (right - left >= NARROWEST).then_some((left, right))
}
