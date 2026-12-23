//! Export to X3P, the open format for surface scans (ISO 25178-72).

use crate::bullet::Land;
use crate::grid::sample;
use crate::{COLUMN_UM, ROW_UM};
use ndarray::Array2;
use verity_x3p::{write_x3p_to_bytes, DataType, Surface, WriteOptions, X3pError};

/// Column spacing of exported scans in micrometers, the same as the real scans it was fitted to.
/// Some comparison tools count in columns instead of micrometers.
const EXPORT_COLUMN_UM: f64 = 0.645;

impl Land {
    /// The scan as an X3P file. Its metadata says SIMULATED, followed by `note`.
    pub fn to_x3p(&self, note: &str) -> Result<Vec<u8>, X3pError> {
        let per_column = EXPORT_COLUMN_UM / COLUMN_UM;
        let columns = ((self.columns - 1) as f64 / per_column) as usize + 1;
        let rows = self.heights.rows;
        let filled: Vec<Vec<f64>> = (0..rows).map(|r| fill(&self.heights.row(r)[..self.columns])).collect();

        // X3P files start at the top of the picture, and distances are in meters.
        let data = Array2::from_shape_fn((rows, columns), |(y, x)| {
            let (row, place) = (rows - 1 - y, x as f64 * per_column);
            let measured = self.heights[(row, (place.round() as usize).min(self.columns - 1))].is_finite();
            if measured {
                sample(&filled[row], place) * 1e-6
            } else {
                f64::NAN
            }
        });
        let mut surface = Surface::from_data(data);
        surface.cx.increment = EXPORT_COLUMN_UM * 1e-6;
        surface.cy.increment = ROW_UM * 1e-6;
        surface.general.creator = "Truebore (SIMULATED)".into();
        surface.general.instrument.manufacturer = "SIMULATED".into();
        surface.general.instrument.model = format!("Truebore {}", env!("CARGO_PKG_VERSION"));
        surface.general.comment = format!("SIMULATED, not a real bullet. {note}");
        write_x3p_to_bytes(&surface, &WriteOptions { z_type: DataType::F32 })
    }
}

/// Bridges lost points with straight lines.
fn fill(row: &[f64]) -> Vec<f64> {
    let (xs, ys): (Vec<f64>, Vec<f64>) =
        row.iter().enumerate().filter(|(_, v)| v.is_finite()).map(|(i, &v)| (i as f64, v)).unzip();
    if xs.is_empty() {
        return vec![0.0; row.len()];
    }
    (0..row.len()).map(|i| crate::grid::interpolate(i as f64, &xs, &ys)).collect()
}
