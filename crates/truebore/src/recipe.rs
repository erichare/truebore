//! The settings a barrel is made from, and what each one does.
//!
//! The table at the bottom is the only place a setting is described. The struct, the range checks,
//! the documentation page, the web API and the MCP server all read from it.

use crate::random::{stream, Part};
use rand::Rng;
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, sync::LazyLock};

/// The part of the story a setting belongs to.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Group {
    /// The steel of the barrel and the tool that cut it.
    Bore,
    /// What changes from one shot to the next.
    Shot,
    /// How far up the bullet the barrel touched.
    Contact,
    /// The ragged strip at the base of the bullet.
    Base,
    /// The scanner and the dirt it sees.
    Scan,
}

/// How values are spread over a range.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Scale {
    /// Evenly.
    Linear,
    /// Evenly by ratio, so 1 to 2 is as wide as 10 to 20.
    Log,
}

/// One setting of a [`Recipe`].
#[derive(Clone, Copy, Debug, Serialize)]
pub struct Parameter {
    /// Name of the field in [`Recipe`].
    pub name: &'static str,
    /// Which part of the story it belongs to.
    pub group: Group,
    /// Lowest allowed value.
    pub low: f64,
    /// Highest allowed value.
    pub high: f64,
    /// How values are spread between the two.
    pub scale: Scale,
    /// Unit of the value.
    pub unit: &'static str,
    /// What it is.
    pub about: &'static str,
    /// What a larger value does.
    pub effect: &'static str,
}

impl Parameter {
    /// Looks a setting up by name.
    pub fn named(name: &str) -> Option<&'static Parameter> {
        PARAMETERS.iter().find(|p| p.name == name)
    }

    /// The value a share of the way through the range, from 0 for the lowest to 1 for the highest.
    pub fn at(&self, share: f64) -> f64 {
        match self.scale {
            Scale::Linear => self.low + (self.high - self.low) * share,
            Scale::Log => self.low * (self.high / self.low).powf(share),
        }
    }
}

/// Why a setting was refused.
#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum RecipeError {
    /// There is no setting with this name.
    #[error("there is no setting called {0}")]
    Unknown(String),
    /// The value is outside the allowed range.
    #[error("{name} must be between {low} and {high}, not {value}")]
    OutOfRange {
        /// Name of the setting.
        name: &'static str,
        /// Lowest allowed value.
        low: f64,
        /// Highest allowed value.
        high: f64,
        /// The value that was refused.
        value: f64,
    },
}

/// Recipes fitted to real barrels, three for each of 247.
static FITTED: LazyLock<Vec<Recipe>> = LazyLock::new(|| {
    let mut lines = include_str!("../data/recipes.csv").lines();
    let names: Vec<_> = lines.next().unwrap_or_default().split(',').collect();
    assert!(names.iter().eq(PARAMETERS.iter().map(|p| &p.name)), "recipes.csv has other columns");
    lines
        .map(|line| {
            let mut values = line.split(',').map(|v| v.parse().expect("recipes.csv holds numbers"));
            Recipe::from_fn(|_| values.next().expect("recipes.csv rows are complete"))
        })
        .collect()
});

impl Recipe {
    /// Every recipe fitted to a real barrel, three per barrel in order.
    pub fn fitted() -> &'static [Recipe] {
        &FITTED
    }

    /// The recipe [`Barrel::new`](crate::Barrel::new) uses for barrel number `index` of a set.
    pub fn of_barrel(seed: u64, index: u64) -> Recipe {
        Recipe::draw(&mut stream(seed, Part::Recipe, &[index]))
    }

    /// Picks one of the fitted recipes.
    pub(crate) fn draw(rng: &mut impl Rng) -> Recipe {
        FITTED[rng.random_range(0..FITTED.len())].clone()
    }

    /// The middle value of each setting over all fitted recipes.
    pub fn typical() -> Recipe {
        Recipe::from_fn(|p| {
            let mut values: Vec<f64> = FITTED.iter().filter_map(|r| r.get(p.name)).collect();
            values.sort_by(f64::total_cmp);
            values[values.len() / 2]
        })
    }

    /// Changes some settings by name and leaves the rest.
    pub fn with(mut self, changes: &BTreeMap<String, f64>) -> Result<Recipe, RecipeError> {
        for (name, &value) in changes {
            self.set(name, value)?;
        }
        Ok(self)
    }
}

macro_rules! recipe {
    ($($group:ident { $($name:ident $low:literal to $high:literal $scale:ident $unit:literal
        $about:literal $effect:literal)* })*) => {
        /// Everything that is chosen when a barrel is made.
        #[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
        #[serde(deny_unknown_fields)]
        pub struct Recipe {
            $($(
                #[doc = concat!($about, " ", $effect)]
                #[doc = concat!("\n\nRange ", $low, " to ", $high, " (", $unit, ").")]
                pub $name: f64,
            )*)*
        }

        /// Every setting, in the order the documentation walks through them.
        pub const PARAMETERS: &[Parameter] = &[$($(Parameter {
            name: stringify!($name),
            group: Group::$group,
            low: $low,
            high: $high,
            scale: Scale::$scale,
            unit: $unit,
            about: $about,
            effect: $effect,
        },)*)*];

        impl Recipe {
            fn from_fn(mut value: impl FnMut(&'static Parameter) -> f64) -> Recipe {
                let mut parameters = PARAMETERS.iter();
                Recipe { $($($name: value(parameters.next().expect("one parameter per field")),)*)* }
            }

            /// Reads a setting by name.
            pub fn get(&self, name: &str) -> Option<f64> {
                match name {
                    $($(stringify!($name) => Some(self.$name),)*)*
                    _ => None,
                }
            }

            /// Changes a setting by name. Values outside its range are refused.
            pub fn set(&mut self, name: &str, value: f64) -> Result<(), RecipeError> {
                let p = Parameter::named(name).ok_or_else(|| RecipeError::Unknown(name.into()))?;
                if !(p.low..=p.high).contains(&value) {
                    return Err(RecipeError::OutOfRange { name: p.name, low: p.low, high: p.high, value });
                }
                match name {
                    $($(stringify!($name) => self.$name = value,)*)*
                    _ => unreachable!("every parameter is a field"),
                }
                Ok(())
            }
        }
    };
}

recipe! {
    Bore {
        mark_height 0.3 to 3.0 Log "µm"
            "How tall the marks are on the bullet."
            "Larger values give deeper lines all over the land."
        finest_width 4.0 to 30.0 Log "µm"
            "Width of the finest lines the tool leaves."
            "Larger values remove the thin scratches and leave broader lines."
        widest_width 60.0 to 400.0 Log "µm"
            "Width of the broadest marks that are kept."
            "Larger values let slow waves run across the land under the fine lines."
        spectrum_slope 0.3 to 2.2 Linear "none"
            "Balance between broad and fine marks."
            "Larger values put more of the height into broad marks."
        standouts 0.0 to 1.2 Linear "none"
            "How much a few marks stand out from the rest."
            "At 0 the lines are all of a kind. Larger values give a few tall ridges and deep scratches."
        pitting 0.05 to 1.0 Log "ratio"
            "Short pits and tears in the steel, compared with the long lines."
            "Larger values break up the long lines with local damage."
        pit_length 1.0 to 12.0 Log "0.2 mm steps"
            "Length of those pits along the bore."
            "Larger values stretch each pit so it marks the bullet more like a line."
        reaming 0.0 to 0.4 Linear "ratio"
            "Rings around the bore left by the reamer before rifling."
            "Larger values lift or lower a whole land as it passes each ring."
        turnover 4.0 to 200.0 Log "rows"
            "Distance up the bullet over which half of the marks give way to other marks."
            "Small values change the pattern within one scan. Large values keep the same lines from base to top. The change repeats from shot to shot because it belongs to the barrel."
        land_unevenness 0.0 to 0.5 Linear "ratio"
            "How unevenly the six lands are marked."
            "Larger values leave some lands much fainter than others."
        wash_out 0.0002 to 0.005 Log "per 0.2 mm step"
            "How fast early marks are worn away as the bullet travels toward the muzzle."
            "Larger values mean only the last part of the bore leaves marks."
        shared_tooling 0.0 to 0.35 Linear "ratio"
            "Share of the marks that come from the tool and so appear in the next barrels it cuts."
            "Larger values make barrels from one tool look more alike. Five barrels in a row share a tool."
    }
    Shot {
        shot_variation 0.1 to 3.0 Log "ratio"
            "Marks that belong to one shot only, from fouling, slip and the grain of the copper."
            "Larger values bury the repeatable marks, which makes bullets from one barrel harder to match."
        variation_length 2.0 to 60.0 Log "rows"
            "Distance along the bullet that those one-shot marks persist."
            "Larger values turn blotches into lines that look like real barrel marks."
        shot_spread 0.0 to 2.0 Linear "none"
            "How much worse some shots of one barrel are than others."
            "At 0 every shot is alike. Larger values give the occasional poor bullet."
        land_fickleness 0.0 to 2.0 Linear "none"
            "How much some lands of a barrel mark less repeatably than others on every shot."
            "Larger values leave a barrel with one or two lands that rarely agree."
        patchiness 0.0 to 1.0 Linear "share"
            "How much of the shot spread is decided land by land instead of for the whole bullet."
            "At 0 a poor shot is poor all round. At 1 each land has its own luck."
        pressure_unevenness 0.05 to 0.6 Linear "ratio"
            "Uneven pressure between the bullet and the land."
            "Larger values make the same lines fade in and out along the land."
        edge_grip 0.0 to 3.0 Linear "ratio"
            "How much taller the marks are beside the grooves than in the middle of the land."
            "At 1 the marks at the edge are twice as tall as in the middle."
        dead_patches 0.0 to 0.35 Linear "chance"
            "Chance that a band of the land is hardly marked at all."
            "Larger values make those faint bands more common."
        edge_fray 0.5 to 20.0 Log "µm"
            "How ragged the edge of each groove is along the bullet."
            "Larger values make the shoulders wander from row to row."
    }
    Contact {
        contact_reach 0.05 to 1.6 Linear "scan heights"
            "How far up the scan the barrel touched the bullet."
            "At 1 the marks end at the top of the scan. Larger values run past it."
        contact_fade 1.0 to 25.0 Log "rows"
            "How gradually the marks end there."
            "Small values give a sharp line. Large values fade out over most of the scan."
        edge_reach 0.0 to 1.2 Linear "scan heights"
            "How much farther up the marks last beside the grooves than in the middle."
            "Larger values give the marked area two tall sides and a low middle."
        skin_roughness 0.1 to 2.5 Log "µm"
            "The bullet's own unevenness where the barrel did not touch it."
            "Larger values make the untouched area lumpy."
        residual_marks 0.05 to 0.4 Log "share"
            "What is left of the marks beyond the contact line."
            "Larger values let faint lines carry on into the untouched area."
    }
    Base {
        base_depth 0.1 to 8.0 Log "rows"
            "Depth of the ragged strip at the base of the bullet."
            "Larger values lose more of the bottom of the scan."
        base_slant 0.0 to 8.0 Linear "rows"
            "How far that strip leans from one side of the land to the other."
            "Larger values tilt it, as when a bullet sits crooked under the scanner."
        base_drop 0.0 to 3.0 Linear "µm per row"
            "How fast the surface falls away past the base edge."
            "Larger values give a steep drop."
        base_missing 0.3 to 1.0 Linear "share"
            "Share of points the scanner loses in that strip."
            "At 1 the strip is empty."
        base_roughness 0.05 to 2.5 Log "µm"
            "Roughness of what is left of the strip."
            "Larger values fill it with rubble."
    }
    Scan {
        scan_stretch 0.0 to 0.012 Linear "ratio"
            "Difference in scale from one scan to the next."
            "Larger values slide the same marks out of line toward the edges of the land."
        axial_drift 0.0 to 40.0 Linear "µm"
            "How far the marks drift sideways from the bottom to the top of the scan."
            "Larger values lean the lines, as when a bullet is not quite level."
        debris 1.0 to 40.0 Log "per land"
            "Small specks of dirt on each land."
            "Larger values add more bright dots."
        smears 0.3 to 12.0 Log "per land"
            "Wide smears and streaks on each land."
            "Larger values add more soft bumps and dents."
        missing_points 0.0 to 0.02 Linear "share"
            "Share of points the scanner loses across the land."
            "Larger values leave more scattered holes."
        noise_grain 0.4 to 5.0 Log "columns"
            "Width of the scanner's noise."
            "Larger values make the noise look more like fine marks."
        noise_height 0.02 to 0.6 Log "µm"
            "Height of the scanner's noise."
            "Larger values hide the finest lines."
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fitted_recipes_stay_in_range() {
        assert_eq!(Recipe::fitted().len(), 3 * 247);
        for recipe in Recipe::fitted() {
            for p in PARAMETERS {
                let value = recipe.get(p.name).unwrap();
                assert!((p.low..=p.high).contains(&value), "{} is {value}", p.name);
            }
        }
    }

    #[test]
    fn bad_settings_are_refused() {
        let change = |name: &str, value| Recipe::typical().with(&BTreeMap::from([(name.into(), value)]));
        assert_eq!(change("mark_height", 2.0).unwrap().mark_height, 2.0);
        assert!(matches!(change("mark_height", 9.0), Err(RecipeError::OutOfRange { .. })));
        assert!(matches!(change("mark_height", f64::NAN), Err(RecipeError::OutOfRange { .. })));
        assert!(matches!(change("caliber", 9.0), Err(RecipeError::Unknown(_))));
    }
}
