//! The shape of a land, measured on real scans instead of chosen in a recipe.
//!
//! The outer parts of a land curve up into the walls of the grooves. How tall and how sharp those
//! shoulders are varies from gun to gun, land to land and shot to shot, and the numbers here say by
//! how much.

use crate::random::normal;
use rand::Rng;
use serde::{Deserialize, Serialize};
use std::sync::LazyLock;

/// One measured feature of a land, with how much it varies at each level.
#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub(crate) struct Spread {
    middle: f64,
    gun: f64,
    land: f64,
    shot: f64,
    /// The four numbers above are natural logarithms.
    log: bool,
}

impl Spread {
    /// A value for each land of one gun.
    pub fn lands(&self, count: usize, rng: &mut impl Rng) -> Vec<f64> {
        let gun = self.middle + self.gun * normal(rng);
        (0..count).map(|_| gun + self.land * normal(rng)).collect()
    }

    /// That land's value on one shot.
    pub fn fire(&self, land: f64, rng: &mut impl Rng) -> f64 {
        self.value(land + self.shot * normal(rng))
    }

    fn value(&self, v: f64) -> f64 {
        if self.log {
            v.exp()
        } else {
            v
        }
    }
}

/// One value of each feature. Holds spreads, a gun's lands, or the values on one shot.
#[derive(Clone, Debug, Deserialize)]
pub(crate) struct Traits<T> {
    pub right_height: T,
    pub right_rise: T,
    pub left_height: T,
    pub left_rise: T,
    pub width: T,
    pub radius: T,
    pub lean: T,
}

impl<T> Traits<T> {
    /// Combines each feature with the same feature of another set.
    pub fn with<A, B>(&self, other: &Traits<A>, mut f: impl FnMut(&T, &A) -> B) -> Traits<B> {
        Traits {
            right_height: f(&self.right_height, &other.right_height),
            right_rise: f(&self.right_rise, &other.right_rise),
            left_height: f(&self.left_height, &other.left_height),
            left_rise: f(&self.left_rise, &other.left_rise),
            width: f(&self.width, &other.width),
            radius: f(&self.radius, &other.radius),
            lean: f(&self.lean, &other.lean),
        }
    }
}

/// How one scan was framed. All distances are in micrometers.
#[derive(Clone, Copy, Debug, Deserialize)]
pub(crate) struct Layout {
    /// Empty strip before the first measured point.
    pub blank: f64,
    /// Scanned width to the left of the land.
    pub left_room: f64,
    /// Scanned width to the right of the land.
    pub right_room: f64,
    /// Full width of the scan.
    pub width: f64,
}

/// The left shoulder keeps climbing past its top when more of it is scanned.
#[derive(Debug, Deserialize)]
pub(crate) struct Left {
    pub start: f64,
    pub slope: f64,
    pub per_room: f64,
    pub usual_room: f64,
}

/// The wide shape of a land by distance from the right groove.
#[derive(Debug, Deserialize)]
pub(crate) struct Foot {
    pub x: Vec<f64>,
    mean: Vec<f64>,
    gun: Vec<Vec<f64>>,
    lands: Vec<Vec<f64>>,
    shot: Vec<Vec<f64>>,
    low: Vec<f64>,
    high: Vec<f64>,
}

impl Foot {
    /// The wide shape of each land of one gun.
    pub fn lands(&self, count: usize, rng: &mut impl Rng) -> Vec<Vec<f64>> {
        let gun = mixture(&self.gun, rng);
        let shape = |_| {
            let land = &self.lands[rng.random_range(0..self.lands.len())];
            let height = |i: usize| self.mean[i] + (gun[i] + land[i]).clamp(self.low[i], self.high[i]);
            (0..self.x.len()).map(height).collect()
        };
        (0..count).map(shape).collect()
    }

    /// That shape with one shot's change added.
    pub fn fire(&self, land: &[f64], rng: &mut impl Rng) -> Vec<f64> {
        mixture(&self.shot, rng).iter().zip(land).map(|(a, b)| a + b).collect()
    }
}

/// A random blend of measured patterns.
fn mixture(patterns: &[Vec<f64>], rng: &mut impl Rng) -> Vec<f64> {
    let mut out = vec![0.0; patterns[0].len()];
    for pattern in patterns {
        let amount = normal(rng);
        out.iter_mut().zip(pattern).for_each(|(o, p)| *o += amount * p);
    }
    out
}

/// A measured curve.
#[derive(Debug, Deserialize)]
pub(crate) struct Curve {
    pub x: Vec<f64>,
    pub z: Vec<f64>,
}

/// A measured curve for each row of the scan.
#[derive(Debug, Deserialize)]
pub(crate) struct Flare {
    pub x: Vec<f64>,
    pub z: Vec<Vec<f64>>,
}

#[derive(Debug, Deserialize)]
pub(crate) struct Shape {
    pub traits: Traits<Spread>,
    pub left: Left,
    pub foot: Foot,
    /// The rounded foot of the left shoulder.
    pub toe: Curve,
    /// How the land narrows toward the base.
    pub flare: Flare,
    /// Scan framings by gun, bullet and land.
    pub layouts: Vec<Vec<Vec<Layout>>>,
}

pub(crate) static SHAPE: LazyLock<Shape> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../data/shape.json")).expect("shape.json is part of the crate")
});

/// A measured feature of the land shape, for the documentation.
#[derive(Clone, Debug, Serialize)]
pub struct ShapeTrait {
    /// Name of the feature.
    pub name: &'static str,
    /// What it is.
    pub about: &'static str,
    /// Unit of the values.
    pub unit: &'static str,
    /// The middle value.
    pub middle: f64,
    /// Two-thirds of guns fall between these.
    pub guns: [f64; 2],
}

/// The seven measured features of a land's shape.
pub fn shape_traits() -> Vec<ShapeTrait> {
    let t = &SHAPE.traits;
    let row = |name, unit, about, s: &Spread| ShapeTrait {
        name,
        about,
        unit,
        middle: s.value(s.middle),
        guns: [s.value(s.middle - s.gun), s.value(s.middle + s.gun)],
    };
    vec![
        row("width", "µm", "Width of the land between the grooves.", &t.width),
        row("radius", "mm", "Radius of the curve across the land.", &t.radius),
        row("lean", "µm per µm", "Tilt of the land from left to right under the scanner.", &t.lean),
        row("left_height", "µm", "Height of the left shoulder above the land.", &t.left_height),
        row("left_rise", "µm", "Distance over which the left shoulder gets halfway up.", &t.left_rise),
        row("right_height", "µm", "Height of the right shoulder above the land.", &t.right_height),
        row("right_rise", "µm", "Distance over which the right shoulder gets halfway up.", &t.right_rise),
    ]
}
