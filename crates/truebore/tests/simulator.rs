//! What anyone using the simulator relies on.

use truebore::{Barrel, Gun, Recipe, GUNS};

#[test]
fn the_same_seed_gives_the_same_bullet() {
    let heights =
        |seed| Barrel::new(seed, 3).fire(5).lands[2].heights.data.iter().map(|v| v.to_bits()).collect::<Vec<_>>();
    assert_eq!(heights(1), heights(1));
    assert_ne!(heights(1), heights(2));
}

#[test]
fn bullets_from_one_barrel_are_more_alike_for_every_gun() {
    std::thread::scope(|scope| {
        for gun in GUNS {
            scope.spawn(move || {
                let bullets: Vec<_> = (0..8)
                    .flat_map(|b| {
                        let barrel = Barrel::of(gun, 11, b);
                        [barrel.fire(0), barrel.fire(1)]
                    })
                    .collect();
                let signatures: Vec<_> = bullets.iter().map(|b| b.signature()).collect();
                let (mut same, mut different) = (vec![], vec![]);
                for i in 0..bullets.len() {
                    for j in i + 1..bullets.len() {
                        let result = signatures[i].compare(&signatures[j]).unwrap();
                        let group = if bullets[i].barrel == bullets[j].barrel { &mut same } else { &mut different };
                        group.push(result.similarity);
                    }
                }
                let mean = |v: &[f64]| v.iter().sum::<f64>() / v.len() as f64;
                assert!(mean(&same) > mean(&different) + 0.1, "{} same {same:?} {}", gun.id, mean(&different));
            });
        }
    });
}

#[test]
fn every_gun_leaves_lands_of_its_own_size() {
    for gun in GUNS {
        let bullet = Barrel::of(gun, 3, 0).fire(0);
        assert_eq!(bullet.lands.len(), gun.lands);
        for land in &bullet.lands {
            let width = (land.edges.1 - land.edges.0) as f64 * truebore::COLUMN_UM;
            assert!((width / gun.land_um - 1.0).abs() < 0.12, "{} land is {width} wide", gun.id);
        }
        let radius = bullet.lands.iter().map(|l| l.radius()).sum::<f64>() / gun.lands as f64;
        assert!((radius / (gun.bore_mm / 2.0) - 1.0).abs() < 0.15, "{} radius is {radius}", gun.id);
    }
}

#[test]
fn different_rifling_is_not_compared_and_two_models_never_share_marks() {
    let fire = |id| Barrel::of(Gun::find(id).unwrap(), 7, 0).fire(0).signature();
    assert_eq!(fire("beretta-92").compare(&fire("colt-1911")), None);
    // These two have the same rifling, the same seed and the same number.
    assert!(fire("colt-python").compare(&fire("colt-detective")).unwrap().similarity < 0.6);
}

#[test]
fn a_clean_barrel_is_matched_at_the_true_rotation() {
    let recipe =
        Recipe { shot_variation: 0.1, contact_reach: 1.6, land_fickleness: 0.0, shot_spread: 0.0, ..Recipe::typical() };
    let barrel = Barrel::with_recipe(&GUNS[0], 5, 0, recipe);
    let first = barrel.fire(0);
    for shot in 1..=6 {
        let other = barrel.fire(shot);
        let result = first.signature().compare(&other.signature()).unwrap();
        assert_eq!(result.rotation, first.true_rotation(&other));
    }
}

#[test]
fn exported_scans_read_back_and_say_simulated() {
    let land = &Barrel::new(1, 0).fire(0).lands[0];
    let file = land.to_x3p("Barrel 0, shot 0, land 1.").unwrap();
    let back = verity_x3p::read_x3p_bytes(&file, &Default::default()).unwrap();
    assert!(back.general.comment.starts_with("SIMULATED"));
    assert_eq!(back.ny(), truebore::ROWS);
    let row = truebore::ROWS / 2;
    let col = (land.edges.0 + land.edges.1) / 2;
    let (ours, theirs) = (
        land.heights[(row, col)],
        back.data[[truebore::ROWS - 1 - row, (col as f64 * 4.0 / 0.645).round() as usize]] * 1e6,
    );
    assert!(ours.is_nan() && theirs.is_nan() || (ours - theirs).abs() < 1.0, "{ours} {theirs}");
}
