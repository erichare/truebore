//! A plain way to say how alike two bullets are.

use crate::grid::Grid;
use crate::LANDS;
use serde::Serialize;

/// Farthest two lands are slid past each other, in columns of 4 µm.
const MAX_SHIFT: usize = 60;

/// Map columns left out at each side, 320 µm. The shoulders look alike on every gun of a model, so
/// with them included even bullets from different barrels seem to agree.
const SHOULDER: usize = 80;

/// The average line pattern of each land of a bullet.
#[derive(Clone, Debug)]
pub struct Signature(Vec<Vec<f64>>);

/// How two bullets compare.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Comparison {
    /// Mean correlation of the six land pairs at the best rotation. 1 would be identical.
    pub similarity: f64,
    /// Land `i` of the first bullet is paired with land `i + rotation` of the second.
    pub rotation: usize,
    /// Correlation of each land pair at that rotation.
    pub lands: [f64; LANDS],
}

impl Signature {
    pub(crate) fn new(maps: impl Iterator<Item = Grid>) -> Signature {
        Signature(maps.map(|map| unit_line(&map)).collect())
    }

    /// Compares two bullets at every rotation and keeps the best.
    ///
    /// This is a correlation for exploring the simulator. It is not evidence, and it gives no
    /// likelihood ratio.
    pub fn compare(&self, other: &Signature) -> Comparison {
        let table: Vec<Vec<f64>> =
            self.0.iter().map(|a| other.0.iter().map(|b| best_correlation(a, b)).collect()).collect();
        (0..LANDS)
            .map(|rotation| {
                let lands: [f64; LANDS] = std::array::from_fn(|i| table[i][(i + rotation) % LANDS]);
                Comparison { similarity: lands.iter().sum::<f64>() / LANDS as f64, rotation, lands }
            })
            .max_by(|a, b| a.similarity.total_cmp(&b.similarity))
            .expect("there is at least one rotation")
    }
}

/// The average row of a map between its shoulders, with mean 0 and length 1.
fn unit_line(map: &Grid) -> Vec<f64> {
    let mut line: Vec<f64> = (SHOULDER..map.cols - SHOULDER)
        .map(|c| (0..map.rows).map(|r| map[(r, c)]).sum::<f64>() / map.rows as f64)
        .collect();
    let mean = line.iter().sum::<f64>() / line.len() as f64;
    line.iter_mut().for_each(|v| *v -= mean);
    let length = line.iter().map(|v| v * v).sum::<f64>().sqrt() + 1e-9;
    line.iter_mut().for_each(|v| *v /= length);
    line
}

/// The highest correlation as one line slides past the other.
fn best_correlation(a: &[f64], b: &[f64]) -> f64 {
    let dot = |a: &[f64], b: &[f64]| a.iter().zip(b).map(|(x, y)| x * y).sum::<f64>();
    (0..=MAX_SHIFT).map(|s| dot(&a[s..], b).max(dot(a, &b[s..]))).fold(f64::NEG_INFINITY, f64::max)
}
