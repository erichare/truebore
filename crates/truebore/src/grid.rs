//! A plain grid of heights, with the few filters the simulator needs.

use crate::random::normal;
use rand::Rng;
use std::ops::{Index, IndexMut};

/// Heights on a regular grid, stored row by row. Missing points are `NaN`.
#[derive(Clone, Debug, PartialEq)]
pub struct Grid {
    /// Number of rows.
    pub rows: usize,
    /// Number of columns.
    pub cols: usize,
    /// Values, row by row.
    pub data: Vec<f64>,
}

/// How a filter sees past the edge of the data.
#[derive(Clone, Copy)]
pub(crate) enum Edge {
    /// Mirror the data at the edge.
    Reflect,
    /// Repeat the last value.
    Nearest,
}

impl Edge {
    fn index(self, i: isize, n: usize) -> usize {
        let n = n as isize;
        let at = match self {
            Edge::Nearest => i.clamp(0, n - 1),
            Edge::Reflect => match i.rem_euclid(2 * n) {
                i if i < n => i,
                i => 2 * n - 1 - i,
            },
        };
        at as usize
    }
}

impl Index<(usize, usize)> for Grid {
    type Output = f64;
    fn index(&self, (row, col): (usize, usize)) -> &f64 {
        &self.data[row * self.cols + col]
    }
}

impl IndexMut<(usize, usize)> for Grid {
    fn index_mut(&mut self, (row, col): (usize, usize)) -> &mut f64 {
        &mut self.data[row * self.cols + col]
    }
}

impl Grid {
    pub(crate) fn from_fn(rows: usize, cols: usize, mut f: impl FnMut(usize, usize) -> f64) -> Self {
        let data = (0..rows * cols).map(|i| f(i / cols, i % cols)).collect();
        Grid { rows, cols, data }
    }

    /// White noise.
    pub(crate) fn noise(rng: &mut impl Rng, rows: usize, cols: usize) -> Self {
        Grid::from_fn(rows, cols, |_, _| normal(rng))
    }

    /// Smooth noise with mean 0 and standard deviation 1. The widths are in rows and columns.
    pub(crate) fn texture(rng: &mut impl Rng, rows: usize, cols: usize, widths: (f64, f64)) -> Self {
        let mut grid =
            Grid::noise(rng, rows, cols).blur_rows(widths.0, Edge::Reflect).blur_cols(widths.1, Edge::Reflect);
        standardize(&mut grid.data);
        grid
    }

    /// One row of values.
    pub fn row(&self, row: usize) -> &[f64] {
        &self.data[row * self.cols..][..self.cols]
    }

    pub(crate) fn row_mut(&mut self, row: usize) -> &mut [f64] {
        &mut self.data[row * self.cols..][..self.cols]
    }

    /// Gaussian blur down the columns, from row to row.
    pub(crate) fn blur_rows(&self, width: f64, edge: Edge) -> Self {
        let kernel = gaussian(width);
        let reach = (kernel.len() / 2) as isize;
        let mut out = Grid::from_fn(self.rows, self.cols, |_, _| 0.0);
        for row in 0..self.rows {
            for (k, weight) in kernel.iter().enumerate() {
                let from = edge.index(row as isize + k as isize - reach, self.rows);
                for (o, v) in out.row_mut(row).iter_mut().zip(self.row(from)) {
                    *o += weight * v;
                }
            }
        }
        out
    }

    /// Gaussian blur along each row, from column to column.
    pub(crate) fn blur_cols(&self, width: f64, edge: Edge) -> Self {
        let kernel = gaussian(width);
        let data = (0..self.rows).flat_map(|row| convolve(self.row(row), &kernel, edge)).collect();
        Grid { data, ..*self }
    }
}

/// A single smooth random line with mean 0 and standard deviation 1.
pub(crate) fn wave(rng: &mut impl Rng, len: usize, width: f64, edge: Edge) -> Vec<f64> {
    let noise: Vec<f64> = (0..len).map(|_| normal(rng)).collect();
    let mut line = convolve(&noise, &gaussian(width), edge);
    standardize(&mut line);
    line
}

fn convolve(line: &[f64], kernel: &[f64], edge: Edge) -> Vec<f64> {
    let reach = (kernel.len() / 2) as isize;
    let padded: Vec<f64> = (-reach..line.len() as isize + reach).map(|i| line[edge.index(i, line.len())]).collect();
    // One weight at a time over the whole line, which compilers turn into vector instructions.
    let mut out = vec![0.0; line.len()];
    for (k, weight) in kernel.iter().enumerate() {
        out.iter_mut().zip(&padded[k..]).for_each(|(o, v)| *o += weight * v);
    }
    out
}

/// Gaussian weights out to four standard deviations, summing to 1.
fn gaussian(width: f64) -> Vec<f64> {
    let reach = (4.0 * width + 0.5) as i64;
    let raw: Vec<f64> = (-reach..=reach).map(|i| (-0.5 * (i as f64 / width).powi(2)).exp()).collect();
    let total: f64 = raw.iter().sum();
    raw.iter().map(|v| v / total).collect()
}

pub(crate) fn mean_and_sd(values: &[f64]) -> (f64, f64) {
    let n = values.len() as f64;
    let mean = values.iter().sum::<f64>() / n;
    (mean, (values.iter().map(|v| (v - mean).powi(2)).sum::<f64>() / n).sqrt())
}

/// Shifts and scales values to mean 0 and standard deviation 1.
pub(crate) fn standardize(values: &mut [f64]) {
    let (mean, sd) = mean_and_sd(values);
    values.iter_mut().for_each(|v| *v = (*v - mean) / (sd + 1e-9));
}

/// Straight-line interpolation. Past either end it holds the end value. `xs` must be increasing.
pub(crate) fn interpolate(x: f64, xs: &[f64], ys: &[f64]) -> f64 {
    match xs.partition_point(|&v| v <= x) {
        0 => ys[0],
        i if i == xs.len() => ys[i - 1],
        i => ys[i - 1] + (ys[i] - ys[i - 1]) * (x - xs[i - 1]) / (xs[i] - xs[i - 1]),
    }
}

/// The same as [`interpolate`] for values at 0, 1, 2 and so on.
pub(crate) fn sample(line: &[f64], x: f64) -> f64 {
    let x = x.clamp(0.0, (line.len() - 1) as f64);
    let i = (x as usize).min(line.len() - 2);
    line[i] + (line[i + 1] - line[i]) * (x - i as f64)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mirrored_edges_match_scipy() {
        // scipy.ndimage.gaussian_filter1d([1, 2, 4, 8], 1.0)
        let expected = [1.504_13, 2.539_05, 4.524_10, 6.432_72];
        let got = convolve(&[1.0, 2.0, 4.0, 8.0], &gaussian(1.0), Edge::Reflect);
        for (g, e) in got.iter().zip(expected) {
            assert!((g - e).abs() < 1e-3, "{got:?}");
        }
    }

    #[test]
    fn interpolation_holds_the_ends() {
        let (xs, ys) = ([0.0, 1.0, 3.0], [5.0, 7.0, 11.0]);
        assert_eq!([-1.0, 0.5, 2.0, 9.0].map(|x| interpolate(x, &xs, &ys)), [5.0, 6.0, 9.0, 11.0]);
        assert_eq!([-1.0, 0.5, 9.0].map(|x| sample(&ys, x)), [5.0, 6.0, 11.0]);
    }
}
