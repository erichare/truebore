//! A plain way to say how alike two bullets are.

use crate::grid::Grid;
use crate::gun::Gun;
use serde::Serialize;

/// Farthest two lands are slid past each other, in columns of 4 µm.
const MAX_SHIFT: usize = 60;

/// Map columns left out at each side, 320 µm. The shoulders look alike on every gun of a model, so
/// with them included even bullets from different barrels seem to agree.
const SHOULDER: usize = 80;

/// The average line pattern of each land of a bullet.
#[derive(Clone, Debug)]
pub struct Signature {
    gun: Gun,
    lines: Vec<Vec<f32>>,
}

/// How two bullets compare.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Comparison {
    /// Mean correlation of the land pairs at the best rotation. 1 would be identical.
    pub similarity: f64,
    /// Land `i` of the first bullet is paired with land `i + rotation` of the second.
    pub rotation: usize,
    /// Correlation of each land pair at that rotation.
    pub lands: Vec<f64>,
}

impl Signature {
    pub(crate) fn new(gun: Gun, maps: impl Iterator<Item = Grid>) -> Signature {
        Signature { gun, lines: maps.map(|map| unit_line(&map)).collect() }
    }

    /// Compares two bullets at every rotation and keeps the best. Gives `None` when the rifling of the
    /// two guns differs, because then one barrel cannot have fired both.
    ///
    /// This is a correlation for exploring the simulator. It is not evidence, and it gives no
    /// likelihood ratio.
    pub fn compare(&self, other: &Signature) -> Option<Comparison> {
        if !self.gun.same_class(&other.gun) {
            return None;
        }
        let count = self.lines.len();
        let table: Vec<Vec<f64>> =
            self.lines.iter().map(|a| other.lines.iter().map(|b| best_correlation(a, b)).collect()).collect();
        (0..count)
            .map(|rotation| {
                let lands: Vec<f64> = (0..count).map(|i| table[i][(i + rotation) % count]).collect();
                Comparison { similarity: lands.iter().sum::<f64>() / count as f64, rotation, lands }
            })
            .max_by(|a, b| a.similarity.total_cmp(&b.similarity))
    }
}

/// The average row of a map between its shoulders, with mean 0 and length 1.
fn unit_line(map: &Grid) -> Vec<f32> {
    let mut line: Vec<f64> = (SHOULDER..map.cols - SHOULDER)
        .map(|c| (0..map.rows).map(|r| map[(r, c)]).sum::<f64>() / map.rows as f64)
        .collect();
    let mean = line.iter().sum::<f64>() / line.len() as f64;
    line.iter_mut().for_each(|v| *v -= mean);
    let length = line.iter().map(|v| v * v).sum::<f64>().sqrt() + 1e-9;
    line.iter().map(|v| (v / length) as f32).collect()
}

/// The highest correlation as one line slides past the other.
fn best_correlation(a: &[f32], b: &[f32]) -> f64 {
    (0..=MAX_SHIFT).map(|s| dot(&a[s..], b).max(dot(a, &b[s..]))).fold(f32::NEG_INFINITY, f32::max).into()
}

/// Sum of products over the shorter length. Eight running sums let the compiler use vector
/// instructions, which matters because a large set has very many pairs.
fn dot(a: &[f32], b: &[f32]) -> f32 {
    let length = a.len().min(b.len());
    let ((a, a_rest), (b, b_rest)) = (a[..length].as_chunks::<8>(), b[..length].as_chunks::<8>());
    let rest: f32 = a_rest.iter().zip(b_rest).map(|(x, y)| x * y).sum();
    let mut sums = [0.0f32; 8];
    for (x, y) in a.iter().zip(b) {
        for i in 0..8 {
            sums[i] += x[i] * y[i];
        }
    }
    rest + sums.iter().sum::<f32>()
}
