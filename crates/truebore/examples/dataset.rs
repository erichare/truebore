//! Writes a labeled set of bullets as plain 32-bit floats, for training or for checking.
//!
//! cargo run --release --example dataset -- DIR BARRELS SHOTS SEED
//!
//! The bullets are from Beretta 92 barrels. heights.f32 holds bullets x lands x 64 x 640 heights in
//! micrometers, maps.f32 holds the same lands as 32 x 512 maps ready to compare, and lands.csv says
//! which barrel land made each one.

use std::{env, fmt::Write, fs, path::Path, thread};
use truebore::Barrel;

fn main() -> std::io::Result<()> {
    let args: Vec<String> = env::args().skip(1).collect();
    let [dir, barrels, shots, seed] = &args[..] else {
        eprintln!("usage: dataset DIR BARRELS SHOTS SEED");
        std::process::exit(2);
    };
    let number = |s: &String| s.parse::<u64>().expect("BARRELS, SHOTS and SEED are whole numbers");
    let (barrels, shots, seed) = (number(barrels), number(shots), number(seed));

    let workers = thread::available_parallelism()?.get().min(16) as u64;
    let mut bullets: Vec<_> = thread::scope(|scope| {
        let jobs: Vec<_> = (0..workers)
            .map(|w| {
                scope.spawn(move || {
                    let mine = (w..barrels).step_by(workers as usize).map(|b| Barrel::new(seed, b));
                    mine.flat_map(|barrel| (0..shots).map(move |s| barrel.fire(s))).collect::<Vec<_>>()
                })
            })
            .collect();
        jobs.into_iter().flat_map(|job| job.join().expect("a worker failed")).collect()
    });
    bullets.sort_by_key(|b| (b.barrel, b.shot));

    let (mut heights, mut maps, mut table) =
        (vec![], vec![], String::from("barrel,shot,land,barrel_land,left,right,columns\n"));
    for bullet in &bullets {
        for (i, land) in bullet.lands.iter().enumerate() {
            heights.extend(land.heights.data.iter().flat_map(|&v| (v as f32).to_le_bytes()));
            maps.extend(land.map().data.iter().flat_map(|&v| (v as f32).to_le_bytes()));
            let (left, right) = land.edges;
            writeln!(
                table,
                "{},{},{i},{},{left},{right},{}",
                bullet.barrel, bullet.shot, land.barrel_land, land.columns
            )
            .expect("writing to a string cannot fail");
        }
    }
    let dir = Path::new(dir);
    fs::create_dir_all(dir)?;
    fs::write(dir.join("heights.f32"), heights)?;
    fs::write(dir.join("maps.f32"), maps)?;
    fs::write(dir.join("lands.csv"), table)
}
