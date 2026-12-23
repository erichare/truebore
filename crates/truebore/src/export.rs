//! Names, tables and files for bullets that leave the simulator.
//!
//! The command, the servers and the web page all write bullets through this module, so a bullet has
//! the same files wherever it was made. Barrels, shots and lands count from 1 in all of them.

use crate::bullet::Bullet;
use crate::render::Image;
use crate::COLUMN_UM;
use verity_x3p::X3pError;

/// The first line of `lands.csv`. [`Bullet::rows`] gives the rest.
pub const TABLE_HEADER: &str = "file,seed,gun,cartridge,barrel,shot,land,barrel_land,width_um,radius_mm\n";

impl Bullet {
    /// Name of the bullet's folder, such as `SIMULATED-barrel001-shot01`.
    pub fn name(&self) -> String {
        format!("SIMULATED-barrel{:03}-shot{:02}", self.barrel + 1, self.shot + 1)
    }

    /// The true answers for each land, as lines of `lands.csv`.
    pub fn rows(&self) -> String {
        let (name, gun) = (self.name(), &self.gun);
        let start = format!("{},{},{},{},{}", self.seed, gun.name, gun.cartridge, self.barrel + 1, self.shot + 1);
        let row = |(i, land): (usize, &crate::Land)| {
            let (number, width) = (i + 1, (land.edges.1 - land.edges.0) as f64 * COLUMN_UM);
            let (source, radius) = (land.barrel_land + 1, land.radius());
            format!("{name}/land{number}.x3p,{start},{number},{source},{width},{radius:.3}\n")
        };
        self.lands.iter().enumerate().map(row).collect()
    }

    /// One land as an X3P file, with everything needed to make it again in its metadata. Lands count
    /// from 0 here.
    pub fn x3p(&self, land: usize) -> Result<Vec<u8>, X3pError> {
        let Bullet { gun, seed, barrel, shot, .. } = self;
        let place = format!("barrel {}, shot {}, land {}", barrel + 1, shot + 1, land + 1);
        let marks = if gun.fitted { "" } else { " Marks borrowed from the Beretta 92 fit." };
        self.lands[land].to_x3p(&format!("{}, {}. Seed {seed}, {place}.{marks}", gun.name, gun.cartridge))
    }

    /// Every file of the bullet with its path. One X3P file for each land, and a picture.
    pub fn files(&self) -> Result<Vec<(String, Vec<u8>)>, X3pError> {
        let name = self.name();
        let mut files = vec![(format!("{name}/lands.png"), self.image().to_png())];
        for land in 0..self.lands.len() {
            files.push((format!("{name}/land{}.x3p", land + 1), self.x3p(land)?));
        }
        Ok(files)
    }
}

impl Image {
    /// The picture as a PNG file.
    pub fn to_png(&self) -> Vec<u8> {
        let mut out = Vec::new();
        let mut encoder = png::Encoder::new(&mut out, self.width as u32, self.height as u32);
        encoder.set_color(png::ColorType::Rgb);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header().expect("the picture has a size");
        writer.write_image_data(&self.rgb).expect("there are three bytes per pixel");
        writer.finish().expect("writing to memory cannot fail");
        out
    }
}
