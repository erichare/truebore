//! Scans that come from files instead of the simulator.

use ndarray::{Array2, Axis};
use truebore::{Barrel, Bullet, Scan, ScanError, Signature};
use verity_x3p::{read_x3p_bytes, write_x3p_to_bytes, Surface, WriteOptions};

/// The files of a bullet, each changed the way a scanner or its operator might have.
fn files(bullet: &Bullet, change: impl Fn(Surface) -> Surface) -> Vec<Vec<u8>> {
    let write = |land| {
        let surface = read_x3p_bytes(&bullet.x3p(land).unwrap(), &Default::default()).unwrap();
        write_x3p_to_bytes(&change(surface), &WriteOptions::default()).unwrap()
    };
    (0..bullet.lands.len()).map(write).collect()
}

fn read(files: &[Vec<u8>]) -> Vec<Scan> {
    files.iter().flat_map(|file| Scan::read(file).unwrap()).collect()
}

fn with_heights(surface: &Surface, heights: Array2<f64>) -> Surface {
    let mut out = Surface::from_data(heights);
    (out.cx, out.cy) = (surface.cx.clone(), surface.cy.clone());
    out
}

#[test]
fn bullets_read_from_files_compare_like_the_bullets_themselves() {
    let barrel = Barrel::new(2026, 0);
    let (first, second) = (barrel.fire(0), barrel.fire(1));
    let direct = first.signature().compare(&second.signature()).unwrap();
    let [a, b] = [&first, &second].map(|bullet| read(&files(bullet, |s| s)));
    assert!(a.iter().all(|scan| scan.land.heights.rows == truebore::ROWS));

    let from_files = Signature::of_scans(&a).compare(&Signature::of_scans(&b)).unwrap();
    assert_eq!(from_files.rotation, first.true_rotation(&second));
    assert!((from_files.similarity - direct.similarity).abs() < 0.05, "{from_files:?} {direct:?}");

    let mixed = first.signature().compare(&Signature::of_scans(&b)).unwrap();
    assert_eq!(mixed.rotation, first.true_rotation(&second));
    assert!(mixed.similarity > 0.7, "{mixed:?}");
}

#[test]
fn a_scan_lying_on_its_side_is_turned_and_not_mirrored() {
    let bullet = Barrel::new(2026, 0).fire(0);
    let upright = read(&files(&bullet, |s| s));
    // A quarter turn one way, and then the other.
    for back in [Axis(0), Axis(1)] {
        let mut turned = read(&files(&bullet, |s| {
            let mut heights = s.data.clone().reversed_axes();
            heights.invert_axis(back);
            let mut out = with_heights(&s, heights.as_standard_layout().into_owned());
            std::mem::swap(&mut out.cx, &mut out.cy);
            out
        }));
        if back == Axis(0) {
            turned = turned.into_iter().map(Scan::turned).collect();
        }
        let result = Signature::of_scans(&upright).compare(&Signature::of_scans(&turned)).unwrap();
        assert!(result.rotation == 0 && result.similarity > 0.95, "{result:?}");
        // The averaged lines of a mirror image look the same, so the heights have to agree as well.
        let (a, b) = (&upright[0].land.heights, &turned[0].land.heights);
        let same = (0..a.rows).filter(|&r| (a[(r, 300)] - b[(r, 300)]).abs() < 2.0).count();
        assert!(same > a.rows * 3 / 4, "{same} of {} rows", a.rows);
    }
}

#[test]
fn slanted_lines_are_straightened() {
    let bullet = Barrel::new(2026, 0).fire(0);
    let slanted = read(&files(&bullet, |s| {
        let (rows, cols) = s.data.dim();
        let per_row = 0.09 * s.cy.increment / s.cx.increment;
        let from = |y: usize, x: usize| x as f64 + per_row * (y as f64 - rows as f64 / 2.0);
        let heights = Array2::from_shape_fn((rows, cols), |(y, x)| {
            let x = from(y, x).round();
            if x >= 0.0 && x < cols as f64 {
                s.data[(y, x as usize)]
            } else {
                f64::NAN
            }
        });
        with_heights(&s, heights)
    }));
    let result = bullet.signature().compare(&Signature::of_scans(&slanted)).unwrap();
    assert_eq!(result.rotation, 0);
    assert!(result.similarity > 0.7, "{result:?}");
}

#[test]
fn files_that_are_not_one_land_are_refused() {
    assert!(matches!(Scan::read(b"not a scan"), Err(ScanError::File(_))));

    // As long as a ribbon, but with nothing that repeats.
    let mut state = 1u64;
    let lines: Vec<f64> = std::iter::repeat_with(|| {
        state = state.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
        (state >> 40) as f64 / (1 << 24) as f64
    })
    .take(9000)
    .collect();
    let mut long = Surface::from_data(Array2::from_shape_fn((60, 9000), |(_, x)| lines[x / 6] * 1e-6));
    (long.cx.increment, long.cy.increment) = (3e-6, 3e-6);
    let file = write_x3p_to_bytes(&long, &WriteOptions::default()).unwrap();
    assert!(matches!(Scan::read(&file), Err(ScanError::Wide(_))));

    let empty = Surface::from_data(Array2::from_elem((100, 1000), f64::NAN));
    let file = write_x3p_to_bytes(&empty, &WriteOptions::default()).unwrap();
    assert!(Scan::read(&file).is_err());
}

/// What a scanner makes of a ribbon.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Kind {
    /// The bullet unrolled, with the lands lower than the grooves.
    Shaped,
    /// The same with everything flattened but the fine lines and the edges.
    Flat,
    /// The lands side by side with nothing between them, flattened as well.
    Stitched,
}

/// A scan of the whole bullet. The seam is `start` columns into the pattern.
fn ribbon(bullet: &Bullet, kind: Kind, start: usize) -> Surface {
    let lands: Vec<_> = bullet.lands.iter().map(|land| land.flattened()).collect();
    let around = std::f64::consts::PI * bullet.gun.groove_mm * 1000.0 / truebore::COLUMN_UM;
    let (rows, pitch) = (lands[0].rows, around as usize / lands.len());
    let cols = pitch * lands.len();
    // Lands with their shoulders, and grooves with weak lines of their own.
    let height = |r: usize, c: usize| {
        let (land, x) = (c / pitch, c % pitch);
        let groove = 40.0 + (c as f64 * 0.31).sin() * (c as f64 * 0.023).sin() * 0.3;
        let v = if x < bullet.lands[land].columns { lands[land][(r, x)] } else { groove };
        (if v.is_finite() { v.min(groove) } else { groove }) + ((r * 31 + c * 17) % 7) as f64 / 20.0
    };
    let mut z = Array2::from_shape_fn((rows, cols), |(r, c)| height(r, (c + start) % cols));
    if kind != Kind::Shaped {
        // Take away the mean of the 200 µm to each side.
        z = Array2::from_shape_fn((rows, cols), |(r, c)| {
            let near = (0..=100).map(|i| z[(r, (c + cols + i - 50) % cols)]);
            (z[(r, c)] - near.sum::<f64>() / 101.0).clamp(-3.0, 3.0)
        });
    }
    if kind == Kind::Flat {
        // The scanner stopped a little before the full turn.
        z = z.slice_move(ndarray::s![.., ..cols - cols / 140]);
    }
    if kind == Kind::Stitched {
        let (wide, gap) = (pitch * 7 / 10, 120);
        z = Array2::from_shape_fn((rows, lands.len() * (wide + gap)), |(r, c)| {
            let (land, x) = (c / (wide + gap), c % (wide + gap));
            let from = bullet.lands[land].columns / 2 + cols - wide / 2;
            if x < wide {
                z[(r, (land * pitch + from + x) % cols)]
            } else {
                f64::NAN
            }
        });
    }
    let mut out = Surface::from_data(Array2::from_shape_fn(z.dim(), |(y, x)| z[(rows - 1 - y, x)] * 1e-6));
    (out.cx.increment, out.cy.increment) = (truebore::COLUMN_UM * 1e-6, truebore::ROW_UM * 1e-6);
    out
}

#[test]
fn ribbons_are_cut_into_their_lands() {
    let kinds = [(Kind::Shaped, 300), (Kind::Flat, 900), (Kind::Stitched, 0)];
    for (gun, (kind, start)) in truebore::GUNS.iter().zip(kinds.into_iter().cycle()) {
        let name = format!("{} {kind:?}", gun.name);
        let barrel = Barrel::of(gun, 2026, 0);
        let (first, second) = (barrel.fire(0), barrel.fire(1));
        let file = write_x3p_to_bytes(&ribbon(&first, kind, start), &WriteOptions::default()).unwrap();
        let scans = Scan::read(&file).unwrap_or_else(|e| panic!("{name}: {e}"));
        assert_eq!(scans.len(), first.lands.len(), "{name}");

        let whole = Signature::of_scans(&scans);
        let same = whole.compare(&first.signature()).unwrap();
        assert!(same.similarity > 0.7, "{name}: {same:?}");
        let other = whole.compare(&second.signature()).unwrap();
        assert_eq!(other.rotation, (same.rotation + first.true_rotation(&second)) % scans.len(), "{name}");
    }
}
