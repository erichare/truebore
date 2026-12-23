//! Random streams that stay out of each other's way.
//!
//! Each part of the simulator draws from its own stream. Changing one setting then changes only
//! what that setting controls, and the rest of the bullet stays put.

use rand::{Rng, SeedableRng};
use rand_distr::StandardNormal;
use rand_pcg::Pcg64;

/// What a stream is used for. The numbers are part of the seed, so keep them as they are.
#[derive(Clone, Copy)]
pub(crate) enum Part {
    Recipe = 1,
    ToolRecipe,
    ToolLines,
    Lines,
    Texture,
    Shape,
    Gain,
    Shot,
    Land,
    Fouling,
    Contact,
    Base,
    Debris,
    Noise,
}

/// The stream for one part of one thing. `place` says which thing, for example barrel, shot, land.
pub(crate) fn stream(seed: u64, part: Part, place: &[u64]) -> Pcg64 {
    let mut state = mix(seed ^ mix(part as u64));
    for &word in place {
        state = mix(state ^ word);
    }
    Pcg64::seed_from_u64(state)
}

/// The SplitMix64 finalizer, which spreads nearby seeds far apart.
pub(crate) fn mix(word: u64) -> u64 {
    let mut z = word.wrapping_add(0x9e37_79b9_7f4a_7c15);
    z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    z ^ (z >> 31)
}

/// One draw from the standard normal distribution.
pub(crate) fn normal(rng: &mut impl Rng) -> f64 {
    rng.sample(StandardNormal)
}
