//! Cutting a ribbon, one scan that goes all the way around a bullet, into its lands.
//!
//! Most ribbons are the whole bullet unrolled, exactly once around, so lands and grooves take turns at even
//! distances and a land can cross the ends. Others are scans of the lands side by side with nothing
//! between them.
//!
//! The barrel pressed the lands in, so the surface steps down where a land begins and up where it ends.
//! Some scanners keep that shape. Others flatten it away, and then a small dip and a small ridge are left
//! at each edge. The lines of the barrel are stronger on the lands than in the grooves.

use crate::bullet::{blur_measured, median};
use crate::grid::Grid;
use crate::scan::{straighten, NARROWEST};
use crate::COLUMN_UM;
use std::ops::RangeInclusive;

/// How many lands a bullet can have here. Every listed gun has five to nine.
const COUNTS: RangeInclusive<usize> = 4..=9;
/// Fewest empty columns between two land scans that were put side by side. It is 40 µm.
const GAP: usize = 10;
/// Most columns of one such land scan. It is 3.8 mm.
const WIDEST_PART: usize = 950;
/// The share of the way from one land to the next that a land takes up. On five real ribbons it was 0.36
/// to 0.39, and the widest of any listed gun is 0.5.
const LAND_SHARE: (f64, f64) = (0.25, 0.6);
/// The same for the share of one land scan, which can show little of the grooves.
const PART_SHARE: (f64, f64) = (0.3, 0.95);
/// How much of a full turn a ribbon can miss or repeat, and the steps in which that is tried.
const TURN_OFF: f64 = 0.012;
const TURN_STEPS: i32 = 4;
/// How much a land has to stand out. Two clear edges give 1, and so do lines that are 2.7 times as strong.
/// Lines without any pattern reach 0.65.
const CLEAR: f64 = 0.9;
/// How far the surface has to drop to count as much as two clear edges, in micrometers.
const DROP_UM: f64 = 15.0;
/// Columns to each side of an edge that are looked at. It is 100 µm.
const EDGE: usize = 25;
/// How far the edges can lie from even distances, in columns. It is 320 µm.
const STRAY: isize = 80;
/// How far the edges of one land can lie from where the others say, in columns. It is 160 µm.
const ALIKE: isize = 40;
/// Columns to each side over which the strength of the lines is taken. It is 160 µm.
const NEAR: usize = 40;
/// Columns of the groove that are kept at each side of a land. It is 240 µm.
const ROOM: usize = 60;

/// One land cut from a ribbon, with its lines straight up.
pub(crate) struct Piece {
    pub(crate) heights: Grid,
    /// Columns where the grooves begin, if that can be told.
    pub(crate) edges: Option<(usize, usize)>,
}

/// The lands of a ribbon.
pub(crate) struct Lands {
    pub(crate) pieces: Vec<Piece>,
    /// Whether the ribbon is the bullet unrolled, so that its length is the distance around.
    pub(crate) unrolled: bool,
}

/// The lands from left to right. Gives `None` when they cannot be told apart.
pub(crate) fn cut(ribbon: &Grid, row_um: f64) -> Option<Lands> {
    side_by_side(ribbon, row_um).or_else(|| unrolled(ribbon, row_um))
}

/// Columns from `from` on. The ribbon goes on at its other end.
fn piece(ribbon: &Grid, from: isize, width: usize) -> Grid {
    Grid::from_fn(ribbon.rows, width, |r, c| ribbon[(r, (from + c as isize).rem_euclid(ribbon.cols as isize) as usize)])
}

/// Land scans with empty columns between them.
fn side_by_side(ribbon: &Grid, row_um: f64) -> Option<Lands> {
    let empty = |c: usize| (0..ribbon.rows).filter(|&r| ribbon[(r, c)].is_finite()).count() * 20 < ribbon.rows;
    let mut parts: Vec<(usize, usize)> = Vec::new();
    for c in (0..ribbon.cols).filter(|&c| !empty(c)) {
        match parts.last_mut() {
            Some((_, end)) if c - *end <= GAP => *end = c,
            _ => parts.push((c, c)),
        }
    }
    parts.retain(|(from, to)| to - from >= NARROWEST);
    let widest = parts.iter().map(|(from, to)| to - from + 1).max()?;
    if !COUNTS.contains(&parts.len()) || widest > WIDEST_PART {
        return None;
    }
    // The scans were put together one by one, so each has its own slant.
    let scans: Vec<Grid> = parts
        .iter()
        .map(|&(from, to)| straighten(&piece(ribbon, from as isize, to - from + 1), row_um, false))
        .collect();
    let across = scans.iter().map(|z| z.cols).min()?;
    let inset = |z: &Grid| (z.cols - across) / 2;
    let all: Vec<Signs> = scans.iter().map(|z| Signs::of(z, false)).collect();
    let mut joined = Signs::default();
    for (z, signs) in scans.iter().zip(&all) {
        let part = inset(z)..inset(z) + across;
        joined.lands.extend(&signs.lands[part.clone()]);
        joined.steps.extend(&signs.steps[part]);
    }
    // The number of lands is known here, so they need not stand out as much.
    let found = joined.window(scans.len(), across as f64, PART_SHARE).filter(|w| w.stands_out > CLEAR * 0.7);
    let edges = found.map(|w| {
        let starts: Vec<usize> = (0..scans.len()).map(|i| i * across + w.from).collect();
        joined.edges(&starts, w.width, 0.0)
    });
    let pieces = scans.into_iter().enumerate().map(|(i, heights)| {
        let place = |c: usize| c.clamp(i * across, (i + 1) * across - 1) - i * across + inset(&heights);
        let edges = edges.as_ref().map(|e| (place(e[i].0), place(e[i].1)));
        Piece { heights, edges }
    });
    Some(Lands { pieces: pieces.collect(), unrolled: false })
}

/// Lands and grooves in turn, once around.
fn unrolled(ribbon: &Grid, row_um: f64) -> Option<Lands> {
    let ribbon = straighten(ribbon, row_um, true);
    let signs = Signs::of(&ribbon, true);
    let (count, found) = COUNTS
        .filter_map(|n| Some((n, signs.window(n, ribbon.cols as f64 / n as f64, LAND_SHARE)?)))
        // Half as many lands would fit as well, so more lands count for more.
        .max_by(|(n, a), (m, b)| (a.stands_out * (*n as f64).sqrt()).total_cmp(&(b.stands_out * (*m as f64).sqrt())))?;
    // A scan can be a little shorter or longer than one full turn, and then the lands drift.
    let turns = (-TURN_STEPS..=TURN_STEPS).map(|i| 1.0 + f64::from(i) / f64::from(TURN_STEPS) * TURN_OFF);
    let (pitch, found) = turns
        .map(|turn| turn * ribbon.cols as f64 / count as f64)
        .filter_map(|pitch| Some((pitch, signs.window(count, pitch, LAND_SHARE)?)))
        .max_by(|a, b| a.1.stands_out.total_cmp(&b.1.stands_out))
        .unwrap_or((ribbon.cols as f64 / count as f64, found));
    if found.stands_out < CLEAR {
        return None;
    }
    // Each piece takes in the shoulders and a little of both grooves, as a scan of one land does.
    let starts: Vec<usize> = (0..count).map(|i| (found.from as f64 + i as f64 * pitch).round() as usize).collect();
    let missing = pitch * count as f64 - ribbon.cols as f64;
    let pieces = signs.edges(&starts, found.width, missing).into_iter().map(|(left, right)| {
        let heights = piece(&ribbon, left as isize - ROOM as isize, right - left + 2 * ROOM);
        Piece { heights, edges: Some((ROOM, ROOM + right - left)) }
    });
    Some(Lands { pieces: pieces.collect(), unrolled: true })
}

/// What sets lands apart from grooves, for each column.
#[derive(Default)]
struct Signs {
    /// How much the column looks like a land: how strong its lines are, and how low it lies.
    lands: Vec<f64>,
    /// 1 at a clear step up from left to right, -1 at a clear step down.
    steps: Vec<f64>,
    ring: bool,
}

/// Where the land is on the way from one to the next.
struct Window {
    from: usize,
    width: usize,
    stands_out: f64,
}

impl Signs {
    fn of(z: &Grid, ring: bool) -> Signs {
        // A ring goes on past both ends, so nothing special happens where the scan begins.
        let more = if ring { 400.min(z.cols / 2) } else { 0 };
        let long = piece(z, -(more as isize), z.cols + 2 * more);
        let own = more..more + z.cols;
        let across = |f: &dyn Fn(usize) -> f64| Grid::from_fn(1, long.cols, |_, c| f(c));
        let around = |c: usize, by: usize| c.saturating_sub(by)..(c + by + 1).min(long.cols);

        let (fine, broad) = (blur_measured(&long, 6.0 / COLUMN_UM), blur_measured(&long, 40.0 / COLUMN_UM));
        let line = across(&|c| {
            let marks = (0..long.rows).map(|r| fine[(r, c)] - broad[(r, c)]).filter(|v| v.is_finite());
            let (sum, n) = marks.fold((0.0, 0.0), |(sum, n), v| (sum + v, n + 1.0));
            if n * 3.0 > long.rows as f64 {
                sum / n
            } else {
                f64::NAN
            }
        });
        // The middle value nearby, so that edges and scratches do not count for more than lines.
        let strength = |c: usize| median(around(c, NEAR).map(|c| line[(0, c)].abs())).unwrap_or(f64::NAN);
        let height = across(&|c| median((0..long.rows).map(|r| long[(r, c)])).unwrap_or(f64::NAN));
        let level = blur_measured(&height, 24.0 / COLUMN_UM);
        // A single land is curved, so there the height of a place does not say whether it is in a groove.
        let low = |c: usize| if ring { -level[(0, c)] / DROP_UM } else { 0.0 };
        let lands = own.clone().map(|c| strength(c).max(1e-4).ln() + low(c)).collect();

        let side = |c: usize, from: usize, to: usize| median((from..to).map(|c| height[(0, c)])).filter(|_| c > 0);
        let mut steps: Vec<f64> = own
            .map(|c| {
                let (left, right) = (side(c, c.saturating_sub(EDGE), c), side(c, c, (c + EDGE).min(long.cols)));
                left.zip(right).map_or(0.0, |(left, right)| right - left)
            })
            .collect();
        // Only a few columns in a hundred are at an edge, so this is the size of a clear one.
        let mut sizes: Vec<f64> = steps.iter().map(|v| v.abs()).collect();
        sizes.sort_by(f64::total_cmp);
        let clear = sizes[sizes.len() * 49 / 50].max(1e-6);
        steps.iter_mut().for_each(|v| *v = (*v / clear).clamp(-1.0, 1.0));
        Signs { lands, steps, ring }
    }

    /// Lays the signs over themselves every `pitch` columns and finds the window that stands out most.
    fn window(&self, count: usize, pitch: f64, share: (f64, f64)) -> Option<Window> {
        let bins = pitch as usize;
        let place = |i: usize, c: usize| ((i as f64 * pitch).round() as usize + c) % self.lands.len();
        // Running totals over the pattern and once more, because a window can reach past its end.
        let mut total = vec![(0.0, 0.0)];
        let mut steps = vec![0.0; bins];
        for c in 0..2 * bins {
            let (mut sum, mut n) = total[c];
            for i in 0..count {
                let at = place(i, c % bins);
                if self.lands[at].is_finite() {
                    sum += self.lands[at];
                    n += 1.0;
                }
                if c < bins {
                    steps[c] += self.steps[at] / count as f64;
                }
            }
            total.push((sum, n));
        }
        let (all, n) = total[bins];
        let mut best: Option<Window> = None;
        for width in (bins as f64 * share.0) as usize..=(bins as f64 * share.1) as usize {
            // Whoever scans one land puts it about in the middle.
            let middle = (bins - width) / 2;
            let places =
                if self.ring { 0..bins } else { middle - middle.min(bins / 8)..middle + middle.min(bins / 8) + 1 };
            for from in places {
                let (sum, inside) = (total[from + width].0 - total[from].0, total[from + width].1 - total[from].1);
                let more = (sum / inside - (all - sum) / (n - inside)).min(1.5);
                let stands_out = more + (steps[(from + width) % bins] - steps[from]) / 2.0;
                if stands_out > best.as_ref().map_or(0.0, |b| b.stands_out) {
                    best = Some(Window { from, width, stands_out });
                }
            }
        }
        best
    }

    /// The edges of the lands. `starts` says about where each begins. `missing` is how much shorter a ring is
    /// than a full turn, so a place past its end lies that much closer.
    fn edges(&self, starts: &[usize], width: usize, missing: f64) -> Vec<(usize, usize)> {
        let place = |c: usize| c as f64 - if self.ring && c >= self.steps.len() { missing } else { 0.0 };
        let expected: Vec<[f64; 2]> = starts.iter().map(|&s| [place(s), place(s + width)]).collect();
        let first: Vec<[f64; 2]> = expected.iter().map(|e| self.steps_near(*e, STRAY)).collect();
        // A scratch can look like an edge. The lands of a barrel are alike, so where most of them have their
        // edges says where to look a second time.
        let usual = [0, 1].map(|side| {
            let off = first.iter().zip(&expected).map(|(f, e)| f[side] - e[side]);
            median(off).unwrap_or(0.0)
        });
        let again = |e: &[f64; 2]| {
            let [left, right] = self.steps_near([e[0] + usual[0], e[1] + usual[1]], ALIKE);
            // A land that begins before the ring does is counted from the other side.
            let around = if self.ring && left < 0.0 { self.steps.len() as f64 } else { 0.0 };
            ((left + around).max(0.0) as usize, (right + around) as usize)
        };
        expected.iter().map(again).collect()
    }

    /// The clearest step down near the first place and step up near the second.
    fn steps_near(&self, places: [f64; 2], reach: isize) -> [f64; 2] {
        let step = |at: isize| {
            let at = if self.ring { at.rem_euclid(self.steps.len() as isize) } else { at };
            usize::try_from(at).ok().and_then(|at| self.steps.get(at)).copied()
        };
        [(places[0], -1.0), (places[1], 1.0)].map(|(place, way)| {
            let score = |by: isize| {
                let step = step(place as isize + by)?;
                Some((way * step - by.unsigned_abs() as f64 / reach as f64 * 0.5, by))
            };
            let best = (-reach..=reach).filter_map(score).max_by(|a, b| a.0.total_cmp(&b.0));
            place.trunc() + best.map_or(0.0, |b| b.1 as f64)
        })
    }
}
