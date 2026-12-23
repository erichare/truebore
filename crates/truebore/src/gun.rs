//! The guns Truebore can make.
//!
//! Only the Beretta 92 was fitted to scans. For the others, the number of lands, the direction and
//! the land width come from the FBI's General Rifling Characteristics tables. The bore, the groove
//! and the length of a turn are the SAAMI figures for the cartridge. Their marks are borrowed from
//! the Beretta and have not been checked against real bullets.
//!
//! The FBI tables are copied at <https://mrsklattscience.weebly.com/firearms-and-toolmarks.html>.
//! They give a range for each land width, and the middle of it is used here. The cartridge figures
//! are in SAAMI Z299.3 at <https://saami.org/wp-content/uploads/2018/01/205.pdf>, except .45 Auto,
//! which was read from <https://en.wikipedia.org/wiki/.45_ACP>.

use crate::random::mix;
use crate::{COLS, COLUMN_UM};
use serde::Serialize;

/// Which way the rifling turns, seen from behind the gun.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Twist {
    /// Clockwise.
    Right,
    /// Counterclockwise. The land is the mirror image of a right one.
    Left,
}

/// The size and rifling of one model of gun.
///
/// To make one that is not listed, start from a listed gun and change its fields.
///
/// ```
/// use truebore::{Barrel, Gun, GUNS};
///
/// let gun = Gun { name: "Eight lands", lands: 8, land_um: 1500.0, ..GUNS[0] };
/// assert_eq!(Barrel::of(&gun, 2026, 0).fire(0).lands.len(), 8);
/// ```
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Gun {
    /// Short name for commands and addresses.
    pub id: &'static str,
    /// Make and model.
    pub name: &'static str,
    /// Pistol or revolver.
    pub kind: &'static str,
    /// The cartridge it fires.
    pub cartridge: &'static str,
    /// Number of lands, and so of grooves.
    pub lands: usize,
    /// Which way the rifling turns.
    pub twist: Twist,
    /// Width of the mark a land leaves on a bullet, in micrometers.
    pub land_um: f64,
    /// Diameter across the lands in millimeters.
    pub bore_mm: f64,
    /// Diameter across the grooves in millimeters.
    pub groove_mm: f64,
    /// Length of barrel in which the rifling turns once, in millimeters. No scan depends on it.
    pub turn_mm: f64,
    /// Whether the marks were fitted to scans of this gun.
    pub fitted: bool,
}

/// Every listed gun. The first is the one the simulator was fitted to.
pub static GUNS: &[Gun] = &[
    Gun {
        id: "beretta-92",
        name: "Beretta 92",
        kind: "pistol",
        cartridge: "9 mm Luger",
        lands: 6,
        twist: Twist::Right,
        land_um: 1908.5,
        bore_mm: 8.79,
        groove_mm: 9.02,
        turn_mm: 250.0,
        fitted: true,
    },
    listed("sw-5904", "Smith & Wesson 5904", "pistol", LUGER, 5, Twist::Right, 0.098),
    listed("hi-point-c", "Hi-Point C", "pistol", LUGER, 9, Twist::Left, 0.0515),
    listed("hi-point-cf380", "Hi-Point CF380", "pistol", AUTO_380, 9, Twist::Left, 0.050),
    listed("sw-37", "Smith & Wesson 37", "revolver", SPECIAL_38, 5, Twist::Right, 0.110),
    listed("colt-detective", "Colt Detective Special", "revolver", SPECIAL_38, 6, Twist::Left, 0.060),
    listed("colt-python", "Colt Python", "revolver", MAGNUM_357, 6, Twist::Left, 0.060),
    listed("sig-p229", "SIG P229", "pistol", SW_40, 6, Twist::Right, 0.064),
    listed("colt-1911", "Colt 1911A", "pistol", AUTO_45, 6, Twist::Left, 0.0715),
    listed("sig-p220", "SIG P220", "pistol", AUTO_45, 6, Twist::Left, 0.103),
];

/// Name, bore, groove and length of one turn, in millimeters.
type Cartridge = (&'static str, f64, f64, f64);
const LUGER: Cartridge = ("9 mm Luger", 8.79, 9.02, 254.0);
const AUTO_380: Cartridge = (".380 Auto", 8.84, 9.02, 406.4);
const SPECIAL_38: Cartridge = (".38 Special", 8.79, 9.02, 476.3);
const MAGNUM_357: Cartridge = (".357 Magnum", 8.79, 9.02, 476.3);
const SW_40: Cartridge = (".40 S&W", 9.91, 10.17, 406.4);
const AUTO_45: Cartridge = (".45 Auto", 11.23, 11.43, 406.4);

/// A gun from the published tables, which give land widths in inches.
const fn listed(
    id: &'static str,
    name: &'static str,
    kind: &'static str,
    (cartridge, bore_mm, groove_mm, turn_mm): Cartridge,
    lands: usize,
    twist: Twist,
    land_inches: f64,
) -> Gun {
    let land_um = land_inches * 25_400.0;
    Gun { id, name, kind, cartridge, lands, twist, land_um, bore_mm, groove_mm, turn_mm, fitted: false }
}

impl Gun {
    /// The listed gun with this short name.
    pub fn find(id: &str) -> Option<&'static Gun> {
        GUNS.iter().find(|gun| gun.id == id)
    }

    /// Whether the rifling of two guns is the same. When it is not, an examiner can rule out a match
    /// without a microscope, so [`Signature::compare`](crate::Signature::compare) gives no answer.
    pub fn same_class(&self, other: &Gun) -> bool {
        let class = |g: &Gun| (g.lands, g.twist, g.land_um, g.groove_mm);
        class(self) == class(other)
    }

    /// How much wider the land is than the one the framing of the scans was measured on.
    pub(crate) fn extra_um(&self) -> f64 {
        self.land_um - GUNS[0].land_um
    }

    /// Columns in a scan of this gun's lands. Wide lands need more.
    pub(crate) fn columns(&self) -> usize {
        (COLS as f64 + self.extra_um() / COLUMN_UM).round() as usize
    }

    /// A seed of its own for each listed gun, so two models never get the same marks.
    pub(crate) fn seed(&self, seed: u64) -> u64 {
        if self.fitted {
            return seed;
        }
        self.id.bytes().fold(seed, |state, byte| mix(state ^ u64::from(byte)))
    }
}
