//! Writing bullets to a folder.

use anyhow::{ensure, Context, Result};
use std::{
    fs,
    fs::File,
    io::Write,
    path::{Path, PathBuf},
};
use truebore::{Bullet, TABLE_HEADER};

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
        table.write_all(TABLE_HEADER.as_bytes())?;
        Ok(Folder { path: path.into(), table })
    }

    /// Writes the scans of a bullet and a picture of them.
    pub fn add(&mut self, bullet: &Bullet) -> Result<()> {
        fs::create_dir(self.path.join(bullet.name()))?;
        for (file, bytes) in bullet.files()? {
            fs::write(self.path.join(file), bytes)?;
        }
        Ok(self.table.write_all(bullet.rows().as_bytes())?)
    }
}
