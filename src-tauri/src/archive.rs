//! Projects as ZIP files: packed for sharing, and unpacked from Overleaf or a colleague.
//!
//! A shared file holds what the sidebar lists: no build output,
//! hidden folders or Finder files. macOS's own zip tools don't mark names as UTF-8, so a name
//! such as "résumé.tex" turns to gibberish on Windows and Overleaf; this one marks them.
use flate2::{read::DeflateDecoder, write::DeflateEncoder, Compression, Crc};
use localtex_core::workspace::{self, Result};
use std::{
    fs,
    io::{BufWriter, Read, Write},
    path::{Component, Path, PathBuf},
    time::{Duration, UNIX_EPOCH},
};

const TOO_LARGE: &str = "This project is too large to share as a ZIP file (4 GB).";
/// Version 2.0 of the format, and general flag 11: names are UTF-8.
const HEADER: [u8; 6] = [20, 0, 0x00, 0x08, 8, 0];

/// Writes `<project>.zip` into `folder` and returns its path. ZIP files store the local time,
/// without saying which zone that was: `zone` is its distance from UTC in seconds.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn create(root: &Path, folder: &Path, zone: i64) -> Result<PathBuf> {
    let project = workspace::inspect(root)?;
    fs::create_dir_all(folder).map_err(|e| e.to_string())?;
    let destination = folder.join(format!("{}.zip", project.name));
    let file = fs::File::create(&destination).map_err(|e| e.to_string())?;
    let mut out = BufWriter::new(file);
    write(root, &project, zone, &mut out)
        .and_then(|()| out.flush().map_err(|e| e.to_string()))
        // A half-written archive must never be shared.
        .inspect_err(|_| drop(fs::remove_file(&destination)))?;
    Ok(destination)
}
/// Writes the project to the ZIP file the user chose. A file that is already there is replaced
/// only once the new one is complete.
pub fn save(root: &Path, destination: &Path, zone: i64) -> Result<()> {
    let failed = |e: std::io::Error| format!("Couldn't save the ZIP file: {e}");
    let mut project = workspace::inspect(root)?;
    // Saved in the project itself, it must not hold the copy from the last time.
    if let Ok(earlier) = fs::canonicalize(destination) {
        project.files.retain(|file| {
            fs::canonicalize(root.join(&file.path)).map_or(true, |path| path != earlier)
        });
    }
    let folder = destination.parent().ok_or("Choose a folder for the ZIP file.")?;
    let mut file = tempfile::NamedTempFile::new_in(folder).map_err(failed)?;
    let mut out = BufWriter::new(&mut file);
    write(root, &project, zone, &mut out)?;
    out.flush().map_err(failed)?;
    drop(out);
    file.persist(destination).map_err(|e| failed(e.error))?;
    Ok(())
}

fn write(root: &Path, project: &workspace::Project, zone: i64, out: &mut impl Write) -> Result<()> {
    let mut directory = Vec::new();
    let mut offset = 0u32;
    for entry in &project.files {
        let path = root.join(&entry.path);
        let failed = |e: std::io::Error| format!("Couldn't add {} to the ZIP file: {e}", entry.path);
        let bytes = fs::read(&path).map_err(failed)?;
        let modified = fs::metadata(&path)
            .and_then(|m| m.modified())
            .ok()
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
            .map_or(0, |time| time.as_secs().saturating_add_signed(zone));
        let mut encoder = DeflateEncoder::new(Vec::new(), Compression::default());
        encoder.write_all(&bytes).map_err(failed)?;
        let packed = encoder.finish().map_err(failed)?;
        let mut crc = Crc::new();
        crc.update(&bytes);
        let name = format!("{}/{}", project.name, entry.path);

        // The fields that the entry's own header and the directory at the end share.
        let mut fields = HEADER.to_vec();
        fields.extend(dos_time(modified).to_le_bytes());
        fields.extend(crc.sum().to_le_bytes());
        fields.extend(size(packed.len())?.to_le_bytes());
        fields.extend(size(bytes.len())?.to_le_bytes());
        fields.extend((u16::try_from(name.len()).map_err(|_| TOO_LARGE)?).to_le_bytes());
        fields.extend([0, 0]); // no extra data

        directory.extend(b"PK\x01\x02\x14\x00"); // made by version 2.0
        directory.extend(&fields);
        directory.extend([0; 10]); // no comment, first disk, no attributes
        directory.extend(offset.to_le_bytes());
        directory.extend(name.as_bytes());

        let length = 4 + fields.len() + name.len() + packed.len();
        for part in [b"PK\x03\x04", fields.as_slice(), name.as_bytes(), &packed] {
            out.write_all(part).map_err(|e| e.to_string())?;
        }
        offset = offset.checked_add(size(length)?).ok_or(TOO_LARGE)?;
    }
    let count = u16::try_from(project.files.len()).map_err(|_| TOO_LARGE)?;
    let mut end = b"PK\x05\x06\0\0\0\0".to_vec();
    end.extend(count.to_le_bytes());
    end.extend(count.to_le_bytes());
    end.extend(size(directory.len())?.to_le_bytes());
    end.extend(offset.to_le_bytes());
    end.extend([0, 0]);
    out.write_all(&directory)
        .and_then(|()| out.write_all(&end))
        .map_err(|e| e.to_string())
}
fn size(length: usize) -> Result<u32> {
    u32::try_from(length).map_err(|_| TOO_LARGE.into())
}
/// Seconds since 1970 as ZIP stores them: two-second steps, starting in 1980.
fn dos_time(seconds: u64) -> u32 {
    let (days, time) = ((seconds / 86400) as i64, (seconds % 86400) as u32);
    // Howard Hinnant's days-to-date algorithm, with years that start in March.
    let days = days + 719468;
    let era_day = days % 146097;
    let year_of_era = (era_day - era_day / 1460 + era_day / 36524 - era_day / 146096) / 365;
    let year_day = era_day - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let shifted = (5 * year_day + 2) / 153;
    let day = (year_day - (153 * shifted + 2) / 5 + 1) as u32;
    let month = if shifted < 10 { shifted + 3 } else { shifted - 9 } as u32;
    let year = (days / 146097 * 400 + year_of_era) as u32 + u32::from(month <= 2);
    if year < 1980 {
        return 1 << 21 | 1 << 16; // 1 January 1980, the earliest date there is
    }
    (year - 1980) << 25
        | month << 21
        | day << 16
        | (time / 3600) << 11
        | (time / 60 % 60) << 5
        | (time % 60) / 2
}

const NOT_A_ZIP: &str = "This isn't a ZIP file localTEX can read, or it is damaged.";
/// Unpacked, a project may take up to 2 GB. A small ZIP file can claim to hold far more.
const MAX_UNPACKED: u64 = 2 << 30;

/// Unpacks `zip` into a new folder in `parent`, and returns that folder. The folder appears
/// only once everything in it has been read and checked.
pub fn import(zip: &Path, parent: &Path) -> Result<PathBuf> {
    let bytes = fs::read(zip).map_err(|e| e.to_string())?;
    let entries = entries(&bytes)?;
    // Most ZIP files hold one folder with everything in it; Overleaf's hold the files directly.
    let folder = |entry: &Entry| Some(entry.path.split_once('/')?.0.to_string());
    let top = folder(entries.first().ok_or("This ZIP file has no files in it.")?)
        .filter(|top| entries.iter().all(|entry| folder(entry).as_ref() == Some(top)));
    let stem = zip.file_stem().unwrap_or_default().to_string_lossy();
    let name = top.clone().unwrap_or(stem.into_owned());

    let unpacked = parent.join(format!(".localtex-import-{}", std::process::id()));
    fs::create_dir(&unpacked).map_err(|e| format!("Couldn't create the project folder: {e}"))?;
    let result = unpack(&bytes, &entries, top.as_deref(), &unpacked).and_then(|()| {
        let mut destination = parent.join(&name);
        for n in 2.. {
            if !destination.exists() {
                break;
            }
            destination = parent.join(format!("{name} ({n})"));
        }
        rename(&unpacked, &destination).map_err(|e| e.to_string())?;
        Ok(destination)
    });
    if result.is_err() {
        let _ = fs::remove_dir_all(&unpacked);
    }
    result
}

/// Windows refuses to rename a folder while a virus scanner still reads its new files.
fn rename(from: &Path, to: &Path) -> std::io::Result<()> {
    for _ in 0..30 {
        match fs::rename(from, to) {
            Err(e) if cfg!(windows) && e.kind() == std::io::ErrorKind::PermissionDenied => {
                std::thread::sleep(Duration::from_millis(100));
            }
            done => return done,
        }
    }
    fs::rename(from, to)
}

struct Entry {
    path: String,
    method: u16,
    crc: u32,
    packed: usize,
    size: usize,
    offset: usize,
}
fn number(bytes: &[u8], at: usize, length: usize) -> Result<usize> {
    let field = bytes.get(at..at + length).ok_or(NOT_A_ZIP)?;
    Ok(field.iter().rev().fold(0, |sum, &byte| sum << 8 | byte as usize))
}
/// The files in a ZIP file's directory, without what macOS adds and without links.
fn entries(bytes: &[u8]) -> Result<Vec<Entry>> {
    // The directory's place is noted at the end, before a comment of up to 64 KB.
    let tail = bytes.len().saturating_sub(65_557);
    let end = tail
        + bytes[tail..]
            .windows(4)
            .rposition(|w| w == b"PK\x05\x06")
            .ok_or(NOT_A_ZIP)?;
    let count = number(bytes, end + 10, 2)?;
    let mut at = number(bytes, end + 16, 4)?;
    if count == 0xFFFF || at == 0xFFFF_FFFF {
        return Err("This ZIP file is too large for localTEX to import.".into());
    }
    let mut entries = Vec::new();
    let mut total = 0;
    for _ in 0..count {
        if bytes.get(at..at + 4) != Some(b"PK\x01\x02") {
            return Err(NOT_A_ZIP.into());
        }
        let length = number(bytes, at + 28, 2)?;
        let name = bytes.get(at + 46..at + 46 + length).ok_or(NOT_A_ZIP)?;
        // Windows tools have written backslashes, and names that aren't UTF-8.
        let path = String::from_utf8_lossy(name).replace('\\', "/");
        // Some tools name every file from the folder they packed: "./main.tex".
        let path = path.trim_start_matches("./").to_string();
        let unix_mode = number(bytes, at + 38, 4)? >> 16;
        let last = path.rsplit('/').next().unwrap_or("");
        let skipped = last.is_empty()
            || path.starts_with("__MACOSX/")
            || last == ".DS_Store"
            || unix_mode & 0o170000 == 0o120000;
        if !skipped {
            let inside = Path::new(&path)
                .components()
                .all(|part| matches!(part, Component::Normal(_)));
            if !inside || path.contains(':') || path.contains('\0') {
                return Err(format!("This ZIP file wants to write outside its own folder ({path}), so it wasn't imported."));
            }
            if number(bytes, at + 8, 2)? & 1 != 0 {
                return Err("This ZIP file has a password. Unpack it in the Finder, then open the folder.".into());
            }
            let size = number(bytes, at + 24, 4)?;
            total += size as u64;
            if total > MAX_UNPACKED {
                return Err("This ZIP file holds more than 2 GB.".into());
            }
            entries.push(Entry {
                path,
                method: number(bytes, at + 10, 2)? as u16,
                crc: number(bytes, at + 16, 4)? as u32,
                packed: number(bytes, at + 20, 4)?,
                size,
                offset: number(bytes, at + 42, 4)?,
            });
        }
        at += 46 + length + number(bytes, at + 30, 2)? + number(bytes, at + 32, 2)?;
    }
    Ok(entries)
}
fn unpack(bytes: &[u8], entries: &[Entry], top: Option<&str>, folder: &Path) -> Result<()> {
    for entry in entries {
        // The entry's own header repeats the name and may have extra data of another length.
        let header = entry.offset;
        if bytes.get(header..header + 4) != Some(b"PK\x03\x04") {
            return Err(NOT_A_ZIP.into());
        }
        let start = header + 30 + number(bytes, header + 26, 2)? + number(bytes, header + 28, 2)?;
        let packed = bytes.get(start..start + entry.packed).ok_or(NOT_A_ZIP)?;
        let mut content = Vec::new();
        match entry.method {
            0 => content.extend(packed),
            8 => {
                // One byte more than promised is enough to notice a wrong size.
                DeflateDecoder::new(packed)
                    .take(entry.size as u64 + 1)
                    .read_to_end(&mut content)
                    .map_err(|_| NOT_A_ZIP)?;
            }
            _ => return Err("This ZIP file uses a compression localTEX can't read. Unpack it in the Finder, then open the folder.".into()),
        }
        let mut crc = Crc::new();
        crc.update(&content);
        if content.len() != entry.size || crc.sum() != entry.crc {
            return Err(NOT_A_ZIP.into());
        }
        let path = match top {
            Some(top) => &entry.path[top.len() + 1..],
            None => &entry.path,
        };
        let destination = folder.join(path);
        let parent = destination.parent().ok_or(NOT_A_ZIP)?;
        fs::create_dir_all(parent)
            .and_then(|()| fs::write(&destination, content))
            .map_err(|e| format!("Couldn't unpack {path}: {e}"))?;
    }
    Ok(())
}

#[cfg(all(test, any(windows, target_os = "macos")))]
mod tests {
    use super::*;
    use std::process::Command;

    #[test]
    fn dates_are_stored_the_way_zip_tools_read_them() {
        // 29 February 2024, 13:45:58 UTC
        let stored = dos_time(1_709_214_358);
        assert_eq!(stored >> 25, 2024 - 1980);
        assert_eq!((stored >> 21 & 15, stored >> 16 & 31), (2, 29));
        assert_eq!((stored >> 11 & 31, stored >> 5 & 63, stored & 31), (13, 45, 29));
        assert_eq!(dos_time(0), 1 << 21 | 1 << 16);
    }

    /// Unpacks with the system's own tools, which check the format, sizes and checksums.
    #[cfg(target_os = "macos")]
    fn unpack_with_system(zip: &Path, folder: &Path) {
        let test = Command::new("/usr/bin/unzip").arg("-tq").arg(zip).output().unwrap();
        assert!(test.status.success(), "{test:?}");
        let ditto = Command::new("/usr/bin/ditto").args(["-x", "-k"]).args([zip, folder]).status();
        assert!(ditto.unwrap().success());
    }
    #[cfg(windows)]
    fn unpack_with_system(zip: &Path, folder: &Path) {
        let script = "Add-Type -AssemblyName System.IO.Compression.FileSystem; \
            [IO.Compression.ZipFile]::ExtractToDirectory($env:TEST_ZIP, $env:TEST_FOLDER)";
        let made = Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", script])
            .env("TEST_ZIP", zip)
            .env("TEST_FOLDER", folder)
            .output()
            .unwrap();
        assert!(made.status.success(), "{made:?}");
    }

    #[test]
    fn a_shared_project_unpacks_with_its_names_and_without_build_files() {
        let temporary = tempfile::tempdir().unwrap();
        let base = temporary.path();
        let root = base.join("Research বাংলা notes");
        fs::create_dir_all(root.join("chapters")).unwrap();
        fs::create_dir_all(root.join(".localtex/build")).unwrap();
        fs::create_dir_all(root.join(".git")).unwrap();
        let text = "Every paper begins as a question.\n".repeat(500);
        fs::write(root.join("main.tex"), &text).unwrap();
        fs::write(root.join("chapters/[x] অধ্যায়.tex"), "বাংলা").unwrap();
        fs::write(root.join("empty.bib"), "").unwrap();
        fs::write(root.join("main.aux"), "build output").unwrap();
        fs::write(root.join(".localtex/build/main.pdf"), "build output").unwrap();
        fs::write(root.join(".git/config"), "private").unwrap();

        let zip = create(&root, &base.join("out"), 6 * 3600).unwrap();
        assert_eq!(zip.file_name().unwrap(), "Research বাংলা notes.zip");
        assert!(fs::metadata(&zip).unwrap().len() < text.len() as u64);
        let bytes = fs::read(&zip).unwrap();
        assert_eq!(bytes[7] & 0x08, 0x08, "names must be marked as UTF-8");
        let unpacked = base.join("unpacked");
        unpack_with_system(&zip, &unpacked);
        let copy = workspace::inspect(&unpacked.join("Research বাংলা notes")).unwrap();
        let names: Vec<_> = copy.files.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(names, ["chapters/[x] অধ্যায়.tex", "empty.bib", "main.tex"]);
        let main = unpacked.join("Research বাংলা notes/main.tex");
        assert_eq!(fs::read_to_string(main).unwrap(), text);
        assert!(!unpacked.join("Research বাংলা notes/.git").exists());
        // And localTEX imports it again, next to the original without touching it.
        let imported = import(&zip, base).unwrap();
        assert_eq!(imported.file_name().unwrap(), "Research বাংলা notes (2)");
        assert_eq!(fs::read_to_string(imported.join("main.tex")).unwrap(), text);
        assert!(imported.join("chapters/[x] অধ্যায়.tex").exists());
    }
    #[test]
    fn saving_into_the_project_leaves_out_the_earlier_zip_file() {
        let temporary = tempfile::tempdir().unwrap();
        let root = temporary.path().join("Paper");
        fs::create_dir(&root).unwrap();
        fs::write(root.join("main.tex"), "first").unwrap();
        // The app keeps the project's folder in its canonical form.
        let root = fs::canonicalize(root).unwrap();
        let zip = temporary.path().join("Paper/Paper.zip");
        save(&root, &zip, 0).unwrap();
        fs::write(root.join("main.tex"), "second").unwrap();
        save(&root, &zip, 0).unwrap();
        let copy = import(&zip, temporary.path()).unwrap();
        assert_eq!(fs::read_to_string(copy.join("main.tex")).unwrap(), "second");
        assert_eq!(fs::read_dir(copy).unwrap().count(), 1);
        assert_eq!(fs::read_dir(&root).unwrap().count(), 2, "nothing temporary stays");
        let error = save(&root, &root.join("missing/Paper.zip"), 0).unwrap_err();
        assert!(error.contains("Couldn't save the ZIP file"), "{error}");
    }

    /// Packs `files` with the system's tar, without a folder around them, as Overleaf does.
    fn packed(base: &Path, files: &[&str], compression: &str) -> PathBuf {
        fs::create_dir_all(base.join("source/figures")).unwrap();
        for file in files {
            fs::write(base.join("source").join(file), format!("content of {file}")).unwrap();
        }
        let zip = base.join("My Paper.zip");
        // Git brings another tar to Windows, which can't write ZIP files.
        let tar = if cfg!(windows) { r"C:\Windows\System32\tar.exe" } else { "/usr/bin/tar" };
        let made = Command::new(tar)
            .current_dir(base.join("source"))
            .args(["-a", "--options", &format!("zip:compression={compression}"), "-cf"])
            .arg(&zip)
            .arg(".")
            .output()
            .unwrap();
        assert!(made.status.success(), "{made:?}");
        zip
    }
    #[test]
    fn an_overleaf_download_becomes_a_project_named_after_it() {
        let temporary = tempfile::tempdir().unwrap();
        let base = temporary.path();
        let zip = packed(base, &["main.tex", "figures/plot.pdf", ".DS_Store"], "deflate");
        // The interface passes the ZIP file's folder with the slash at its end.
        let project = import(&zip, &base.join("")).unwrap();
        assert_eq!(project, base.join("My Paper"));
        assert_eq!(
            fs::read_to_string(project.join("figures/plot.pdf")).unwrap(),
            "content of figures/plot.pdf"
        );
        assert!(!project.join(".DS_Store").exists());
    }
    /// The interface looks for these words, and then asks for another folder (App.tsx).
    #[test]
    fn a_folder_that_cannot_be_written_to_is_named_as_the_reason() {
        let folder = tempfile::tempdir().unwrap();
        let zip = packed(folder.path(), &["main.tex"], "deflate");
        let error = import(&zip, &folder.path().join("missing")).unwrap_err();
        assert!(error.contains("Couldn't create the project folder"), "{error}");
    }
    #[test]
    fn damaged_and_hostile_files_leave_nothing_behind() {
        let temporary = tempfile::tempdir().unwrap();
        let base = temporary.path().join("base");
        // Stored as it is, the content can be changed in place.
        let zip = packed(&base, &["main.tex", "aa_evil.tex"], "store");
        let good = fs::read(&zip).unwrap();
        let replaced = |from: &[u8], to: &[u8]| {
            let mut bytes = good.clone();
            while let Some(at) = bytes.windows(from.len()).position(|w| w == from) {
                bytes[at..at + to.len()].copy_from_slice(to);
            }
            bytes
        };
        let before = fs::read_dir(&base).unwrap().count();
        for (bytes, expected) in [
            (replaced(b"aa_evil.tex", b"../evil.tex"), "outside its own folder"),
            (replaced(b"aa_evil.tex", b"/a/evil.tex"), "outside its own folder"),
            (replaced(b"content of main", b"changed on main"), "damaged"),
            (good[..good.len() / 2].to_vec(), "damaged"),
            (b"not a zip file".to_vec(), "damaged"),
            (Vec::new(), "damaged"),
        ] {
            fs::write(&zip, bytes).unwrap();
            let error = import(&zip, &base).unwrap_err();
            assert!(error.contains(expected), "{error}");
            assert_eq!(fs::read_dir(&base).unwrap().count(), before);
        }
        assert!(!temporary.path().join("evil.tex").exists());
    }
}
