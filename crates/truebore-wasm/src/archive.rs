//! A zip file written piece by piece, so a large set never has to fit in the simulator's memory.
//!
//! X3P and PNG files are already compressed, so everything is stored as it is.

use crc32fast::hash;

/// Zip entries need a date. This is 1 January 1980, the first one the format can hold.
const DATE: u32 = 0x0021_0000;

/// The parts of a zip file that are only known at the end.
#[derive(Default)]
pub struct Archive {
    directory: Vec<u8>,
    files: u16,
    /// Bytes given out so far.
    written: u32,
}

impl Archive {
    /// The bytes that add one file. `None` when the archive is full, at 4 GB or 65,535 files.
    // shortcut: no zip64, add it when a set in the browser needs more than 4 GB.
    pub fn add(&mut self, name: &str, data: &[u8]) -> Option<Vec<u8>> {
        let size = u32::try_from(data.len()).ok()?;
        let mut shared = Vec::new();
        shared.extend([20, 0, 0, 0, 0, 0]); // Version 2.0, no flags, stored
        shared.extend(DATE.to_le_bytes());
        for number in [hash(data), size, size, name.len() as u32] {
            shared.extend(number.to_le_bytes()); // The name length is followed by an empty extra field
        }

        let entry = [b"PK\x03\x04", &shared[..], name.as_bytes(), data].concat();
        let written = self.written.checked_add(u32::try_from(entry.len()).ok()?)?;
        self.files = self.files.checked_add(1)?;
        self.directory.extend([b"PK\x01\x02\x14\x00", &shared[..], &[0; 10]].concat());
        self.directory.extend(self.written.to_le_bytes());
        self.directory.extend(name.as_bytes());
        self.written = written;
        Some(entry)
    }

    /// The bytes that end the archive.
    pub fn finish(&self) -> Vec<u8> {
        let mut out = self.directory.clone();
        out.extend(b"PK\x05\x06\0\0\0\0");
        out.extend(self.files.to_le_bytes());
        out.extend(self.files.to_le_bytes());
        out.extend((self.directory.len() as u32).to_le_bytes());
        out.extend(self.written.to_le_bytes());
        out.extend([0, 0]);
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Cursor, Read};

    #[test]
    fn another_reader_gets_the_files_back() {
        let files = [("a/one.txt", &b"first"[..]), ("a/empty", b""), ("two.bin", &[0, 255, 7])];
        let mut archive = Archive::default();
        let mut bytes: Vec<u8> = files.iter().flat_map(|(name, data)| archive.add(name, data).unwrap()).collect();
        bytes.extend(archive.finish());

        let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
        assert_eq!(zip.len(), files.len());
        for (name, data) in files {
            let mut back = Vec::new();
            zip.by_name(name).unwrap().read_to_end(&mut back).unwrap();
            assert_eq!(back, data);
        }
    }
}
