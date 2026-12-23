//! Making a barrel and firing it.

use crate::bullet::{Bullet, Land};
use crate::grid::{interpolate, mean_and_sd, sample, standardize, wave, Edge, Grid};
use crate::gun::{Gun, Twist, GUNS};
use crate::random::{normal, stream, Part};
use crate::recipe::Recipe;
use crate::shape::{Layout, Traits, SHAPE};
use crate::{COLUMN_UM, ROWS};
use rand::Rng;
use rand_distr::{Distribution, Exp1, Poisson};
use rand_pcg::Pcg64;
use realfft::RealFftPlanner;

/// Barrels in a row that are cut by the same tool.
const BARRELS_PER_TOOL: u64 = 5;
/// Steps along the bore. Each is 0.2 mm, for a bore of 100 mm.
const BORE_STEPS: usize = 500;

/// A rifled barrel. Make one, then [`fire`](Barrel::fire) it as often as needed.
#[derive(Clone, Debug)]
pub struct Barrel {
    gun: Gun,
    seed: u64,
    index: u64,
    recipe: Recipe,
    /// What each land presses into a bullet, by row and column, with standard deviation 1.
    marks: Vec<Grid>,
    /// How strongly each land marks.
    gain: Vec<f64>,
    /// How poorly each land repeats itself.
    fickle: Vec<f64>,
    traits: Traits<Vec<f64>>,
    foot: Vec<Vec<f64>>,
    layouts: &'static [Vec<Layout>],
}

impl Barrel {
    /// Beretta 92 barrel number `index` of a set, made from a recipe fitted to a real barrel.
    pub fn new(seed: u64, index: u64) -> Barrel {
        Barrel::of(&GUNS[0], seed, index)
    }

    /// The same for any gun.
    pub fn of(gun: &Gun, seed: u64, index: u64) -> Barrel {
        Barrel::with_recipe(gun, seed, index, Recipe::of_barrel(seed, index))
    }

    /// The same barrel with a recipe of your own.
    ///
    /// Two recipes that differ in one setting use the same random numbers, so the difference
    /// between the barrels is what that setting does.
    pub fn with_recipe(gun: &Gun, seed: u64, index: u64, recipe: Recipe) -> Barrel {
        let own = gun.seed(seed);
        let mut rng = stream(own, Part::Gain, &[index]);
        let gain = (0..gun.lands).map(|_| (1.0 - recipe.land_unevenness * rng.random::<f64>()).clamp(0.15, 1.0));
        let gain = gain.collect();
        let fickle = (0..gun.lands).map(|_| (recipe.land_fickleness * normal(&mut rng)).exp()).collect();

        let mut rng = stream(own, Part::Shape, &[index]);
        let mut traits = SHAPE.traits.with(&SHAPE.traits, |spread, _| spread.lands(gun.lands, &mut rng));
        traits.width.iter_mut().for_each(|w| *w *= gun.land_um / GUNS[0].land_um);
        traits.radius.iter_mut().for_each(|r| *r *= gun.bore_mm / GUNS[0].bore_mm);
        Barrel {
            gun: *gun,
            marks: cut(own, index, &recipe, gun),
            traits,
            foot: SHAPE.foot.lands(gun.lands, &mut rng),
            layouts: &SHAPE.layouts[rng.random_range(0..SHAPE.layouts.len())],
            seed,
            index,
            recipe,
            gain,
            fickle,
        }
    }

    /// The settings this barrel was made from.
    pub fn recipe(&self) -> &Recipe {
        &self.recipe
    }

    /// The gun it belongs to.
    pub fn gun(&self) -> &Gun {
        &self.gun
    }

    /// Where this barrel sits in its set.
    pub fn index(&self) -> u64 {
        self.index
    }

    /// Heights in micrometers of the marks one land presses into a bullet, before anything about
    /// the shot is added. The land is centered in the grid.
    pub fn land_marks(&self, land: usize) -> Grid {
        let height = self.recipe.mark_height * self.gain[land];
        let marks = &self.marks[land];
        Grid::from_fn(ROWS, marks.cols, |r, c| match self.gun.twist {
            Twist::Right => height * marks[(r, c)],
            Twist::Left => height * marks[(r, marks.cols - 1 - c)],
        })
    }

    /// Width of one land in micrometers.
    pub fn land_width(&self, land: usize) -> f64 {
        self.traits.width[land]
    }

    /// Fires shot number `shot` and scans the bullet. Shots can be made in any order.
    pub fn fire(&self, shot: u64) -> Bullet {
        let mut rng = stream(self.gun.seed(self.seed), Part::Shot, &[self.index, shot]);
        let roll = rng.random_range(0..self.gun.lands);
        let framing = &self.layouts[rng.random_range(0..self.layouts.len())];
        let luck = (1.0 - self.recipe.patchiness).sqrt() * normal(&mut rng);
        let reach = self.recipe.contact_reach + 0.2 * normal(&mut rng);

        let lands = (0..self.gun.lands).map(|position| {
            let layout = framing[position % framing.len()];
            let layout = Layout { width: layout.width + self.gun.extra_um(), ..layout };
            self.press(shot, position, (position + roll) % self.gun.lands, layout, luck, reach)
        });
        Bullet { gun: self.gun, seed: self.seed, barrel: self.index, shot, roll, lands: lands.collect() }
    }

    /// Presses one land into the bullet and scans the result.
    fn press(&self, shot: u64, position: usize, land: usize, layout: Layout, luck: f64, reach: f64) -> Land {
        let (recipe, cols) = (&self.recipe, self.gun.columns());
        let part = |part| stream(self.gun.seed(self.seed), part, &[self.index, shot, position as u64]);
        let mut rng = part(Part::Land);

        let t = SHAPE.traits.with(&self.traits, |spread, lands| spread.fire(lands[land], &mut rng));
        let foot = SHAPE.foot.fire(&self.foot[land], &mut rng);
        let own_luck = recipe.patchiness.sqrt() * normal(&mut rng);
        let trouble = (self.fickle[land] * (recipe.shot_spread * (luck + own_luck)).exp()).min(30.0);
        let reach = reach - 0.15 * trouble.ln() + 0.12 * normal(&mut rng);

        let mut z = self.marked(land, t.width, trouble, &mut part(Part::Fouling));
        self.end_contact(&mut z, t.width, reach, &mut part(Part::Contact));
        self.add_shoulders(&mut z, &t, &foot, layout, &mut rng);

        // From here on, columns are places in the scan instead of places on the land.
        let half = t.width / 2.0;
        let across = |col: usize| col as f64 * COLUMN_UM - layout.blank - half - layout.left_room;
        let stretch = 1.0 + recipe.scan_stretch * normal(&mut rng);
        let drift = recipe.axial_drift * normal(&mut rng) / COLUMN_UM;
        let mut z = Grid::from_fn(ROWS, cols, |r, c| {
            let place = across(c) / COLUMN_UM * stretch + cols as f64 / 2.0;
            sample(z.row(r), place + drift * (r as f64 / ROWS as f64 - 0.5))
        });
        add_debris(&mut z, recipe, &mut part(Part::Debris));

        let climb = 0.08 * normal(&mut rng);
        for r in 0..ROWS {
            for c in 0..cols {
                let x = across(c);
                z[(r, c)] += t.lean * x - x * x / (2000.0 * t.radius) + climb * r as f64;
            }
        }
        let past_base = self.ragged_base(&mut z, &mut part(Part::Base));
        self.scan(&mut z, &past_base, &mut part(Part::Noise));

        let columns = cols.min((layout.width / COLUMN_UM).round() as usize);
        for r in 0..ROWS {
            for c in 0..cols {
                let measured = c as f64 * COLUMN_UM >= layout.blank && across(c) <= half + layout.right_room;
                if !measured || c >= columns {
                    z[(r, c)] = f64::NAN;
                }
            }
        }
        let left = layout.blank + layout.left_room;
        let column = |x: f64| ((x / COLUMN_UM).round().max(0.0) as usize).min(columns);
        let edges = (column(left), column(left + t.width));
        let scan = Land { barrel_land: land, heights: z, columns, edges };
        match self.gun.twist {
            Twist::Right => scan,
            Twist::Left => scan.mirrored(),
        }
    }

    /// The barrel's marks with this shot's pressure and fouling.
    fn marked(&self, land: usize, width: f64, trouble: f64, rng: &mut Pcg64) -> Grid {
        let (recipe, cols) = (&self.recipe, self.gun.columns());
        let own = Grid::texture(rng, ROWS, cols, (recipe.variation_length, line_blur(recipe)));
        let pressure = Grid::texture(rng, ROWS, cols, (12.0, 50.0));
        let fouling = recipe.shot_variation * trouble * (0.5 + 0.5 * rng.random::<f64>());
        let height = recipe.mark_height * self.gain[land];

        let mut z = Grid::from_fn(ROWS, cols, |r, c| {
            let grip = 1.0 + recipe.edge_grip * toward_edge(c, cols, width).powi(2);
            let press = (1.0 + recipe.pressure_unevenness * pressure[(r, c)]).max(0.05);
            height * grip * (press * self.marks[land][(r, c)] + fouling * own[(r, c)])
        });
        let is_dead = rng.random::<f64>() < recipe.dead_patches;
        let (start, length) = (rng.random_range(0..cols), rng.random_range(40..200));
        if is_dead {
            for r in 0..ROWS {
                z.row_mut(r)[start..cols.min(start + length)].iter_mut().for_each(|v| *v *= 0.15);
            }
        }
        z
    }

    /// Past the contact line the bullet keeps its own skin.
    fn end_contact(&self, z: &mut Grid, width: f64, reach: f64, rng: &mut Pcg64) {
        let (recipe, cols) = (&self.recipe, z.cols);
        let slow = wave(rng, cols, 40.0, Edge::Nearest);
        let quick = wave(rng, cols, 5.0, Edge::Nearest);
        let skin = Grid::texture(rng, ROWS, cols, (8.0, 18.0));
        for c in 0..cols {
            let end =
                reach + recipe.edge_reach * toward_edge(c, cols, width).powi(3) + 0.12 * slow[c] + 0.03 * quick[c];
            for r in 0..ROWS {
                let past = (r as f64 - end * ROWS as f64) / recipe.contact_fade;
                let touched = 1.0 / (1.0 + past.clamp(-30.0, 30.0).exp());
                let kept = recipe.residual_marks + (1.0 - recipe.residual_marks) * touched;
                z[(r, c)] = z[(r, c)] * kept + (1.0 - touched) * recipe.skin_roughness * skin[(r, c)];
            }
        }
    }

    /// The groove walls on both sides, and the wide shape between them.
    fn add_shoulders(&self, z: &mut Grid, t: &Traits<f64>, foot: &[f64], layout: Layout, rng: &mut Pcg64) {
        let cols = z.cols;
        let (half, left) = (t.width / 2.0, &SHAPE.left);
        let left_height = (t.left_height + left.per_room * (layout.left_room - left.usual_room)).max(0.0);
        let rise = |past: f64, half_way: f64| 1.0 - (-(past.max(0.0) * 0.8326 / half_way).powi(2)).exp();
        let mut fray = || -> Vec<f64> {
            let slow = wave(rng, ROWS, 8.0, Edge::Reflect);
            slow.iter().map(|v| self.recipe.edge_fray * (v + 0.15 * normal(rng))).collect()
        };
        let (left_fray, right_fray) = (fray(), fray());
        for c in 0..cols {
            let x = from_center(c, cols);
            let same_for_all_rows = left.slope * (-x - half - left.start).max(0.0)
                + interpolate(x - half, &SHAPE.foot.x, foot)
                + interpolate(x + half, &SHAPE.toe.x, &SHAPE.toe.z);
            for r in 0..ROWS {
                z[(r, c)] += same_for_all_rows
                    + left_height * rise(-x - half + t.left_rise + left_fray[r], t.left_rise)
                    + t.right_height * rise(x - half + right_fray[r], t.right_rise)
                    + interpolate(x - half, &SHAPE.flare.x, &SHAPE.flare.z[r]);
            }
        }
    }

    /// The strip past the base edge falls away and turns to rubble. Returns which points are in it.
    fn ragged_base(&self, z: &mut Grid, rng: &mut Pcg64) -> Vec<bool> {
        let (recipe, cols) = (&self.recipe, z.cols);
        let depth = recipe.base_depth * (0.4 * normal(rng)).exp();
        let slant = recipe.base_slant * normal(rng);
        let slow = wave(rng, cols, 50.0, Edge::Nearest);
        let quick = wave(rng, cols, 4.0, Edge::Nearest);
        let rubble = Grid::texture(rng, ROWS, cols, (0.7, 3.0));
        let mut past_base = vec![false; ROWS * cols];
        for c in 0..cols {
            let edge = depth * (1.0 + 0.6 * slow[c] + 0.3 * quick[c]).max(0.0) + slant * (c as f64 / cols as f64 - 0.5);
            for r in 0..ROWS {
                let below = edge - r as f64;
                if below > 0.0 {
                    past_base[r * cols + c] = true;
                    z[(r, c)] += recipe.base_roughness * rubble[(r, c)] - recipe.base_drop * below;
                }
            }
        }
        past_base
    }

    /// The scanner's blur, noise and lost points.
    fn scan(&self, z: &mut Grid, past_base: &[bool], rng: &mut Pcg64) {
        let recipe = &self.recipe;
        let mut noise = Grid::noise(rng, ROWS, z.cols).blur_cols(recipe.noise_grain, Edge::Reflect);
        standardize(&mut noise.data);
        *z = z.blur_cols(0.4, Edge::Reflect);
        for ((v, noise), &past_base) in z.data.iter_mut().zip(noise.data).zip(past_base) {
            let lost = if past_base { recipe.base_missing } else { recipe.missing_points };
            *v = if rng.random::<f64>() < lost { f64::NAN } else { *v + recipe.noise_height * noise };
        }
    }
}

/// Cuts the rifling and works out what each land would press into a bullet.
///
/// A point on the bullet slides along the whole bore and keeps the deepest cut it met, so the marks
/// are an envelope over the bore instead of a print of any one place in it.
fn cut(seed: u64, index: u64, recipe: &Recipe, gun: &Gun) -> Vec<Grid> {
    let (lands, cols) = (gun.lands, gun.columns());
    // Sets of lines sit at even spacing up the bullet, and each row blends the nearest few.
    let spacing = recipe.turnover / 1.665;
    let sets = (ROWS as f64 / spacing).ceil() as usize + 5;
    let blend = Grid::from_fn(ROWS, sets, |r, k| (-0.5 * (r as f64 / spacing - k as f64 + 2.0).powi(2)).exp());

    let first_of_tool = index - index % BARRELS_PER_TOOL;
    let tool_recipe = Recipe::draw(&mut stream(seed, Part::ToolRecipe, &[first_of_tool]));
    let tool = tool_lines(&mut stream(seed, Part::ToolLines, &[first_of_tool]), &tool_recipe, (lands, cols));
    let mut lines = tool_lines(&mut stream(seed, Part::Lines, &[index]), recipe, (sets * lands, cols));
    let (shared, own) = (recipe.shared_tooling.sqrt(), (1.0 - recipe.shared_tooling).sqrt());
    for r in 0..lines.rows {
        for (v, t) in lines.row_mut(r).iter_mut().zip(tool.row(r % lands)) {
            *v = ((recipe.standouts + 1e-3) * (shared * t + own * *v)).sinh();
        }
    }
    standardize(&mut lines.data);

    let mut rng = stream(seed, Part::Texture, &[index]);
    (0..lands)
        .map(|land| {
            let pits = Grid::texture(&mut rng, BORE_STEPS, cols, (recipe.pit_length, line_blur(recipe)));
            let rings = wave(&mut rng, BORE_STEPS, 1.0, Edge::Reflect);
            let mut deepest = vec![f64::NEG_INFINITY; cols];
            for (step, ring) in rings.iter().enumerate() {
                let worn = recipe.wash_out * (BORE_STEPS - 1 - step) as f64;
                for (d, pit) in deepest.iter_mut().zip(pits.row(step)) {
                    *d = d.max(recipe.pitting * pit + recipe.reaming * ring - worn);
                }
            }
            let mut marks = Grid::from_fn(ROWS, cols, |_, _| 0.0);
            for set in 0..sets {
                let line = lines.row(set * lands + land);
                let mut pressed: Vec<f64> = line.iter().zip(&deepest).map(|(a, b)| a + b).collect();
                standardize(&mut pressed);
                for r in 0..ROWS {
                    let total = blend.row(r).iter().map(|v| v * v).sum::<f64>().sqrt();
                    let weight = blend[(r, set)] / total;
                    marks.row_mut(r).iter_mut().zip(&pressed).for_each(|(m, p)| *m += weight * p);
                }
            }
            let (_, sd) = mean_and_sd(&marks.data);
            marks.data.iter_mut().for_each(|v| *v /= sd);
            marks
        })
        .collect()
}

/// Random lines with the widths a rifling tool leaves, one line in each row.
fn tool_lines(rng: &mut Pcg64, recipe: &Recipe, (rows, cols): (usize, usize)) -> Grid {
    // Twice as long as needed, so the two ends of a land are not joined.
    let length = 2 * cols;
    let mut planner = RealFftPlanner::<f64>::new();
    let (forward, inverse) = (planner.plan_fft_forward(length), planner.plan_fft_inverse(length));
    let mut spectrum = forward.make_output_vec();
    let mut out = Grid::from_fn(rows, cols, |_, _| 0.0);
    for r in 0..out.rows {
        let mut line: Vec<f64> = (0..length).map(|_| normal(rng)).collect();
        forward.process(&mut line, &mut spectrum).expect("lengths match the plan");
        for (k, value) in spectrum.iter_mut().enumerate() {
            let f = k as f64 / (length as f64 * COLUMN_UM);
            let broad = f.max(1.0 / recipe.widest_width).powf(-recipe.spectrum_slope);
            let not_too_fine = (-(f * recipe.finest_width).powi(2)).exp();
            let not_too_broad = 1.0 - (-(f * recipe.widest_width).powi(2)).exp();
            *value *= broad * not_too_fine * not_too_broad;
        }
        inverse.process(&mut spectrum, &mut line).expect("lengths match the plan");
        out.row_mut(r).copy_from_slice(&line[..cols]);
        standardize(out.row_mut(r));
    }
    out
}

/// Dirt and streaks on the bullet.
fn add_debris(z: &mut Grid, recipe: &Recipe, rng: &mut Pcg64) {
    let cols = z.cols;
    let count = |mean: f64, rng: &mut Pcg64| Poisson::new(mean).expect("ranges keep this above 0").sample(rng) as usize;
    let size = |rng: &mut Pcg64, scale: f64| -> f64 { scale * rng.sample::<f64, _>(Exp1) };
    for _ in 0..count(recipe.debris, rng) {
        let (row, col) = (rng.random_range(0..ROWS), rng.random_range(4..cols - 12));
        let (tall, wide, height) = (rng.random_range(1..3), rng.random_range(1..9), size(rng, 1.5));
        for r in row..ROWS.min(row + tall) {
            z.row_mut(r)[col..col + wide].iter_mut().for_each(|v| *v += height);
        }
    }
    for _ in 0..count(recipe.smears, rng) {
        let (row, col) = (rng.random_range(0..ROWS), rng.random_range(20..cols - 80));
        let (tall, wide): (usize, usize) = (rng.random_range(1..5), rng.random_range(8..60));
        let height = size(rng, 4.0) * if rng.random_range(0..3) < 2 { 1.0 } else { -1.0 };
        for r in row..ROWS.min(row + tall) {
            for (i, v) in z.row_mut(r)[col..col + wide].iter_mut().enumerate() {
                let turn = std::f64::consts::TAU * (i + 1) as f64 / (wide + 1) as f64;
                *v += height * (0.5 - 0.5 * turn.cos());
            }
        }
    }
}

/// Distance of a column from the middle of the land, in micrometers.
fn from_center(col: usize, cols: usize) -> f64 {
    (col as f64 - cols as f64 / 2.0) * COLUMN_UM
}

/// 0 in the middle of the land and 1 at either groove.
fn toward_edge(col: usize, cols: usize, width: f64) -> f64 {
    (2.0 * from_center(col, cols).abs() / width).min(1.0)
}

/// Blur in columns that gives texture the width of the finest lines.
fn line_blur(recipe: &Recipe) -> f64 {
    (recipe.finest_width / COLUMN_UM / 2.0).max(0.6)
}
