//! Writing bullets to a folder.

use anyhow::{ensure, Context, Result};
use std::{
    fs,
    fs::File,
    io::Write,
    path::{Path, PathBuf},
};
use truebore::{Bullet, Image};

/// A folder of simulated bullets, with the truth about each one in `lands.csv`.
pub struct Folder {
    path: PathBuf,
    table: File,
}

impl Folder {
    /// Starts a new set. A folder that already holds something is refused, so nothing is overwritten.
    pub fn create(path: &Path) -> Result<Folder> {
        fs::create_dir_all(path).with_context(|| format!("cannot create {}", path.display()))?;
        ensure!(fs::read_dir(path)?.next().is_none(), "{} is not empty", path.display());
        let mut table = File::create_new(path.join("lands.csv"))?;
        writeln!(table, "file,barrel,shot,land,barrel_land")?;
        Ok(Folder { path: path.into(), table })
    }

    /// Writes the six scans of a bullet and a picture of them.
    pub fn add(&mut self, bullet: &Bullet) -> Result<()> {
        let name = format!("SIMULATED-barrel{:03}-shot{:02}", bullet.barrel, bullet.shot);
        fs::create_dir(self.path.join(&name))?;
        fs::write(self.path.join(&name).join("lands.png"), png(&bullet.image())?)?;
        for (i, land) in bullet.lands.iter().enumerate() {
            let file = format!("{name}/land{}.x3p", i + 1);
            fs::write(self.path.join(&file), land.to_x3p(&format!("{name}, land {}.", i + 1))?)?;
            writeln!(self.table, "{file},{},{},{},{}", bullet.barrel, bullet.shot, i + 1, land.barrel_land + 1)?;
        }
        Ok(())
    }
}

/// Encodes a picture as PNG.
pub fn png(image: &Image) -> Result<Vec<u8>> {
    let mut out = Vec::new();
    let mut encoder = png::Encoder::new(&mut out, image.width as u32, image.height as u32);
    encoder.set_color(png::ColorType::Rgb);
    encoder.set_depth(png::BitDepth::Eight);
    encoder.write_header()?.write_image_data(&image.rgb)?;
    Ok(out)
}
