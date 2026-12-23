//! Save (spec 9): keeps what the Save dialog's two cards encoded, and writes the chosen one.

use std::collections::HashMap;
use std::fs::OpenOptions;
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use ts_rs::TS;

use crate::encode::{Encoded, Format};
use crate::recipe::Recipe;

/// What a card shows about its file.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct EncodedFile {
    /// In bytes.
    pub size: u32,
    /// The largest file the app writes for this output, in bytes; Telegram's own limit is a little higher (spec 2).
    pub cap: u32,
    /// WebP quality, or `null` for lossless.
    pub quality: Option<u8>,
}

impl EncodedFile {
    fn fits(&self) -> bool {
        self.size <= self.cap
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum SaveResult {
    Saved,
    /// Nothing was written: another file has that name. Ask, then save again with `replace`.
    Exists,
    /// Nothing was written: that file is the Source Image, which is never overwritten.
    IsSource,
}

/// The open image and the Recipe a file is encoded from.
#[derive(Clone, Debug, PartialEq)]
pub struct Wanted {
    pub image_id: u32,
    pub recipe: Recipe,
}

/// The files the open Save dialog offers, so that saving writes exactly the bytes whose size it shows.
#[derive(Default)]
pub struct Files(Mutex<Held>);

#[derive(Default)]
struct Held {
    wanted: Option<Wanted>,
    files: HashMap<Format, (Encoded, EncodedFile)>,
}

impl Files {
    /// Called before encoding: gives the file if it is there already. For another image or Recipe it starts
    /// afresh, dropping the files held.
    pub fn ready_or_start_afresh(&self, wanted: &Wanted, format: Format) -> Option<EncodedFile> {
        let mut held = self.0.lock().unwrap();
        if held.wanted.as_ref() != Some(wanted) {
            *held = Held { wanted: Some(wanted.clone()), files: HashMap::new() };
        }
        held.files.get(&format).map(|(_, about)| about.clone())
    }

    /// Keeps a finished file, unless the dialog has moved on to another Recipe meanwhile. Gives what its card shows.
    pub fn keep(&self, wanted: &Wanted, format: Format, encoded: Encoded, cap: usize) -> EncodedFile {
        let about = EncodedFile { size: encoded.bytes.len() as u32, cap: cap as u32, quality: encoded.quality };
        let mut held = self.0.lock().unwrap();
        if held.wanted.as_ref() == Some(wanted) {
            held.files.insert(format, (encoded, about.clone()));
        }
        about
    }

    /// The bytes to write. A file over its cap is never given out.
    pub fn bytes(&self, wanted: &Wanted, format: Format) -> Result<Vec<u8>, String> {
        let held = self.0.lock().unwrap();
        held.files
            .get(&format)
            .filter(|(_, about)| held.wanted.as_ref() == Some(wanted) && about.fits())
            .map(|(encoded, _)| encoded.bytes.clone())
            .ok_or_else(|| "This file isn't ready. Close the Save dialog and open it again.".into())
    }
}

/// `source` is the file the open image came from, if it came from one.
pub fn write(folder: &Path, file_name: &str, bytes: &[u8], source: Option<&Path>, replace: bool) -> Result<SaveResult, String> {
    let cant = |e: std::io::Error| format!("Can't save {file_name}: {e}");
    if Path::new(file_name).file_name() != Some(file_name.as_ref()) {
        return Err(format!("{file_name} can't be used as a file name."));
    }
    let path: PathBuf = folder.join(file_name);
    // By the file itself, not its spelling: the disk may ignore case, and a link leads to the same file.
    if source.is_some_and(|source| same_file::is_same_file(source, &path).unwrap_or(false)) {
        return Ok(SaveResult::IsSource);
    }
    if replace {
        overwrite(folder, &path, bytes).map_err(cant)?;
        return Ok(SaveResult::Saved);
    }
    let mut file = match OpenOptions::new().write(true).create_new(true).open(&path) {
        Err(e) if e.kind() == ErrorKind::AlreadyExists => return Ok(SaveResult::Exists),
        opened => opened.map_err(cant)?,
    };
    if let Err(e) = file.write_all(bytes) {
        drop(file);
        // Half a sticker is of no use to anyone.
        let _ = std::fs::remove_file(&path);
        return Err(cant(e));
    }
    Ok(SaveResult::Saved)
}

/// Writes beside the target and renames over it, so that a write that fails leaves the old file as it was.
fn overwrite(folder: &Path, path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    #[cfg_attr(not(unix), allow(unused_mut))]
    let mut builder = tempfile::Builder::new();
    // A temporary file is private by default; the saved one gets what any new file would (the umask applies).
    #[cfg(unix)]
    builder.permissions(std::os::unix::fs::PermissionsExt::from_mode(0o666));
    let mut file = builder.tempfile_in(folder)?;
    file.write_all(bytes)?;
    file.persist(path).map_err(|e| e.error)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use tempfile::TempDir;

    use super::*;

    #[test]
    fn another_file_is_replaced_only_when_told_to() {
        let folder = TempDir::new().unwrap();
        let save = |bytes: &[u8], replace| write(folder.path(), "a.webp", bytes, None, replace);
        let on_disk = || std::fs::read(folder.path().join("a.webp")).unwrap();
        assert_eq!(save(b"first", false), Ok(SaveResult::Saved));
        assert_eq!(save(b"2nd", false), Ok(SaveResult::Exists));
        assert_eq!(on_disk(), b"first");
        assert_eq!(save(b"2nd", true), Ok(SaveResult::Saved));
        assert_eq!(on_disk(), b"2nd");
    }

    #[test]
    fn replacing_leaves_only_the_new_file() {
        let folder = TempDir::new().unwrap();
        let path = folder.path().join("a.webp");
        std::fs::write(&path, b"old").unwrap();
        assert_eq!(write(folder.path(), "a.webp", b"new", None, true), Ok(SaveResult::Saved));
        assert_eq!(std::fs::read(&path).unwrap(), b"new");
        assert_eq!(std::fs::read_dir(folder.path()).unwrap().count(), 1);
        #[cfg(unix)]
        {
            // As any new file is, whatever the umask: not private, as a temporary file is.
            let plain = folder.path().join("plain");
            std::fs::write(&plain, b"").unwrap();
            let permissions = |path: &Path| std::fs::metadata(path).unwrap().permissions();
            assert_eq!(permissions(&path), permissions(&plain));
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_replace_that_fails_keeps_the_old_file() {
        use std::os::unix::fs::PermissionsExt;

        let folder = TempDir::new().unwrap();
        let path = folder.path().join("a.webp");
        std::fs::write(&path, b"old").unwrap();
        let allow = |mode| std::fs::set_permissions(folder.path(), PermissionsExt::from_mode(mode)).unwrap();
        // A read-only folder: nothing can be written beside the file.
        allow(0o500);
        let result = write(folder.path(), "a.webp", b"new", None, true);
        allow(0o700);
        assert!(result.unwrap_err().starts_with("Can't save a.webp: "));
        assert_eq!(std::fs::read(&path).unwrap(), b"old");
    }

    #[test]
    fn the_source_image_is_never_overwritten() {
        let folder = TempDir::new().unwrap();
        let source = folder.path().join("meme.webp");
        std::fs::write(&source, b"original").unwrap();
        for replace in [false, true] {
            assert_eq!(write(folder.path(), "meme.webp", b"new", Some(&source), replace), Ok(SaveResult::IsSource));
            // Another spelling of the same file, as on a Mac's disk.
            if folder.path().join("MEME.webp").exists() {
                assert_eq!(write(folder.path(), "MEME.webp", b"new", Some(&source), replace), Ok(SaveResult::IsSource));
            }
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&source, folder.path().join("link.webp")).unwrap();
            assert_eq!(write(folder.path(), "link.webp", b"new", Some(&source), true), Ok(SaveResult::IsSource));
        }
        assert_eq!(std::fs::read(&source).unwrap(), b"original");
        assert_eq!(write(folder.path(), "meme.png", b"new", Some(&source), false), Ok(SaveResult::Saved));
    }

    #[test]
    fn a_name_that_leads_elsewhere_and_a_missing_folder_are_errors() {
        let folder = TempDir::new().unwrap();
        for name in ["../a.webp", "b/a.webp", "", ".."] {
            assert!(write(folder.path(), name, b"x", None, true).is_err(), "{name}");
        }
        assert!(write(&folder.path().join("gone"), "a.webp", b"x", None, false).unwrap_err().starts_with("Can't save a.webp: "));
    }

    #[test]
    fn only_files_of_the_wanted_recipe_that_fit_are_given_out() {
        let files = Files::default();
        let encoded = || Encoded { bytes: vec![1, 2, 3], quality: None };
        let old = Wanted { image_id: 1, recipe: Recipe::untouched() };
        let new = Wanted { image_id: 2, recipe: Recipe::untouched() };
        assert_eq!(files.ready_or_start_afresh(&old, Format::Webp), None);
        files.keep(&old, Format::Webp, encoded(), 3);
        assert_eq!(files.bytes(&old, Format::Webp), Ok(vec![1, 2, 3]));
        assert_eq!(files.ready_or_start_afresh(&old, Format::Webp).unwrap().size, 3);

        // A late file of the old image neither shows up nor pushes out the new one.
        assert_eq!(files.ready_or_start_afresh(&new, Format::Webp), None);
        files.keep(&old, Format::Webp, encoded(), 3);
        assert!(files.bytes(&old, Format::Webp).is_err());
        assert!(files.bytes(&new, Format::Webp).is_err());

        files.keep(&new, Format::Png, encoded(), 2);
        assert!(files.bytes(&new, Format::Png).is_err());
    }
}
