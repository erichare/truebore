//! Truebore makes virtual rifled barrels, fires bullets through them, and scans the bullets.
//!
//! A [`Barrel`] is drawn from a [`Recipe`], which holds 38 settings for how the steel was cut and
//! how it marks copper. Firing it gives a [`Bullet`] with six [`Land`] scans in micrometers, with
//! the curve, shoulders, ragged base, lost points and noise that real scans have. Every barrel is
//! known, so every comparison has a true answer.
//!
//! ```
//! use truebore::Barrel;
//!
//! let barrel = Barrel::new(2026, 0);
//! let first = barrel.fire(0);
//! let second = barrel.fire(1);
//!
//! let result = first.signature().compare(&second.signature());
//! assert_eq!(result.rotation, first.true_rotation(&second));
//! ```
//!
//! The same seed gives the same barrel and the same bullets. Shots do not depend on each other, so
//! `barrel.fire(7)` can be made without making the seven before it.
//!
//! # What it models
//!
//! One gun model so far, a conventional 9 mm barrel with six lands in the style of the Beretta 92.
//! The recipes and land shapes were fitted to scans of test fires from 247 real barrels.
//!
//! # What it is not
//!
//! The similarity score is a plain correlation for exploring the simulator. It is not a forensic
//! conclusion about real evidence. Every exported scan says SIMULATED in its metadata.

mod barrel;
mod bullet;
mod compare;
mod grid;
mod random;
mod recipe;
mod render;
mod shape;
mod x3p;

pub use barrel::Barrel;
pub use bullet::{Bullet, Land};
pub use compare::{Comparison, Signature};
pub use grid::Grid;
pub use recipe::{Group, Parameter, Recipe, RecipeError, Scale, PARAMETERS};
pub use render::Image;
pub use shape::{shape_traits, ShapeTrait};
pub use verity_x3p::X3pError;

/// Lands in the barrel, and so on each bullet.
pub const LANDS: usize = 6;
/// Rows in a land scan. Row 0 is nearest the base of the bullet.
pub const ROWS: usize = 64;
/// Columns in a land scan, running across the land.
pub const COLS: usize = 640;
/// Distance between columns in micrometers.
pub const COLUMN_UM: f64 = 4.0;
/// Distance between rows in micrometers.
pub const ROW_UM: f64 = 10.3;
