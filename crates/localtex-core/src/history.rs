//! Earlier versions of a project's text files, kept in its own .localtex folder. Every
//! version lists the project's files by content, and equal contents are stored once.
//! Images and PDFs aren't included.
use crate::{encoding, workspace, workspace::Result};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs,
    io::Write,
    path::{Component, Path, PathBuf},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

const FOLDER: &str = ".localtex/history";
const MINUTE: u64 = 60_000;
const DAY: u64 = 24 * 60 * MINUTE;
/// Saves within this time of each other become one version, the last of them.
const SESSION: u64 = 5 * MINUTE;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
struct Kept {
    path: String,
    hash: String,
    size: u64,
    changed: u64,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
struct Version {
    /// When it was last added to, in milliseconds. Also its file name.
    time: u64,
    started: u64,
    name: Option<String>,
    /// The version whose files were put back, if it came from that.
    restored: Option<u64>,
    /// Later saves start a new version instead of adding to this one.
    closed: bool,
    files: Vec<Kept>,
    /// Contents first stored for this version. No earlier one uses them.
    fresh: Vec<String>,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Change {
    Added,
    Edited,
    Removed,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub time: u64,
    pub name: Option<String>,
    pub restored: Option<u64>,
    /// What is different from the version before it. The oldest version lists every file.
    pub changes: BTreeMap<String, Change>,
    pub files: Vec<String>,
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.as_millis() as u64)
}
fn folder(root: &Path) -> Result<PathBuf> {
    let folder = root.join(FOLDER);
    fs::create_dir_all(folder.join("files")).map_err(|e| e.to_string())?;
    let inside = |path: &Path| {
        path.canonicalize()
            .and_then(|path| Ok(path.starts_with(root.canonicalize()?)))
            .unwrap_or(false)
    };
    if !inside(&folder) || !inside(&folder.join("files")) {
        return Err("The version history must be inside the project.".into());
    }
    let ignore = folder.join(".gitignore");
    if !ignore.exists() {
        fs::write(ignore, "*\n").map_err(|e| e.to_string())?;
    }
    Ok(folder)
}
/// The times of all versions, oldest first.
fn times(folder: &Path) -> Vec<u64> {
    let mut times: Vec<u64> = fs::read_dir(folder)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| e.file_name().to_str()?.strip_suffix(".json")?.parse().ok())
        .collect();
    times.sort_unstable();
    times
}
fn load(folder: &Path, time: u64) -> Option<Version> {
    let version: Version =
        serde_json::from_slice(&fs::read(folder.join(format!("{time}.json"))).ok()?).ok()?;
    (version.time == time).then_some(version)
}
fn find(folder: &Path, time: u64) -> Result<Version> {
    load(folder, time).ok_or_else(|| "This version is no longer there.".into())
}
fn write(folder: &Path, version: &Version) -> Result<()> {
    let bytes = serde_json::to_vec(version).map_err(|e| e.to_string())?;
    workspace::atomic_write(&folder.join(format!("{}.json", version.time)), &bytes)
}
/// Stores a file's contents; returns their hash, and whether they are new.
fn keep(folder: &Path, bytes: &[u8]) -> Result<(String, bool)> {
    let hash = workspace::hash(bytes);
    let files = folder.join("files");
    let path = files.join(&hash);
    if path.exists() {
        return Ok((hash, false));
    }
    // Not forced to the disk like a save: contents are checked by their hash when read.
    let mut file = tempfile::NamedTempFile::new_in(&files).map_err(|e| e.to_string())?;
    file.write_all(bytes).map_err(|e| e.to_string())?;
    file.persist(path).map_err(|e| e.to_string())?;
    Ok((hash, true))
}
fn contents(folder: &Path, hash: &str) -> Result<Vec<u8>> {
    let lost = || "This version’s copy of the file is damaged or missing.".to_string();
    if hash.is_empty() || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(lost());
    }
    let bytes = fs::read(folder.join("files").join(hash)).map_err(|_| lost())?;
    (workspace::hash(&bytes) == hash)
        .then_some(bytes)
        .ok_or_else(lost)
}

/// Keeps the project's files as they are on the disk, if anything changed since the last
/// version. `close` makes later saves start a new version.
pub fn record(root: &Path, name: Option<&str>, close: bool) -> Result<()> {
    record_at(root, name, close, None, now())
}
fn record_at(
    root: &Path,
    name: Option<&str>,
    close: bool,
    restored: Option<u64>,
    now: u64,
) -> Result<()> {
    let folder = folder(root)?;
    let name = name.map(str::trim).filter(|name| !name.is_empty());
    let last = times(&folder).last().and_then(|time| load(&folder, *time));
    let known: HashMap<&str, &Kept> = last
        .iter()
        .flat_map(|version| &version.files)
        .map(|file| (file.path.as_str(), file))
        .collect();
    let mut files = Vec::new();
    let mut fresh = Vec::new();
    for (path, size, changed) in workspace::text_files(root)? {
        let same = known
            .get(path.as_str())
            .filter(|file| file.size == size && file.changed == changed);
        let hash = match same {
            Some(file) => file.hash.clone(),
            None => {
                // Gone again since the folder was listed.
                let Ok(bytes) = fs::read(root.join(&path)) else {
                    continue;
                };
                let (hash, new) = keep(&folder, &bytes)?;
                if new {
                    fresh.push(hash.clone());
                }
                hash
            }
        };
        files.push(Kept {
            path,
            hash,
            size,
            changed,
        });
    }
    let named = |version: &mut Version| {
        if let Some(name) = name {
            version.name = Some(name.into());
        }
        version.closed |= close || name.is_some();
    };
    let Some(mut last) = last else {
        if files.is_empty() {
            return Ok(());
        }
        let mut version = Version {
            time: now,
            started: now,
            files,
            fresh,
            ..Default::default()
        };
        named(&mut version);
        return write(&folder, &version);
    };
    let contents = |files: &[Kept]| -> Vec<(String, String)> {
        files
            .iter()
            .map(|file| (file.path.clone(), file.hash.clone()))
            .collect()
    };
    if contents(&last.files) == contents(&files) {
        let closed = last.closed;
        named(&mut last);
        if name.is_some() || last.closed != closed {
            write(&folder, &last)?;
        }
        return Ok(());
    }
    let extends = !last.closed && now.saturating_sub(last.started) < SESSION;
    let mut version = Version {
        // Always after the last one, even if the clock was set back.
        time: now.max(last.time + 1),
        started: if extends { last.started } else { now },
        restored,
        files,
        ..Default::default()
    };
    named(&mut version);
    let mut unused = Vec::new();
    if extends {
        let used: HashSet<&str> = version.files.iter().map(|f| f.hash.as_str()).collect();
        for hash in last.fresh {
            if used.contains(hash.as_str()) {
                fresh.push(hash);
            } else {
                unused.push(hash);
            }
        }
    }
    version.fresh = fresh;
    write(&folder, &version)?;
    if extends {
        let _ = fs::remove_file(folder.join(format!("{}.json", last.time)));
        for hash in unused {
            let _ = fs::remove_file(folder.join("files").join(hash));
        }
    }
    Ok(())
}

/// Thins out old versions: all of the last day's stay, then one for each hour of the last
/// month, then one a day. Versions with a name always stay.
pub fn tidy(root: &Path) -> Result<()> {
    tidy_at(root, now(), Duration::from_secs(60 * 60))
}
fn tidy_at(root: &Path, now: u64, settled: Duration) -> Result<()> {
    let folder = folder(root)?;
    let times = times(&folder);
    let mut used = HashSet::new();
    let mut slots = HashSet::new();
    // Newest first, so each hour or day keeps its last version.
    for (index, time) in times.iter().rev().enumerate() {
        let Some(version) = load(&folder, *time) else {
            // Written by a newer localTEX, or damaged. Without knowing which contents it
            // uses, none can be removed safely.
            return Ok(());
        };
        let age = now.saturating_sub(*time);
        let slot = if age < DAY {
            *time
        } else if age < 30 * DAY {
            time / (60 * MINUTE)
        } else {
            time / DAY
        };
        if slots.insert((age < DAY, age < 30 * DAY, slot)) || version.name.is_some() || index == 0 {
            used.extend(version.files.into_iter().map(|file| file.hash));
        } else {
            let _ = fs::remove_file(folder.join(format!("{time}.json")));
        }
    }
    for file in fs::read_dir(folder.join("files"))
        .map_err(|e| e.to_string())?
        .flatten()
    {
        let old = file
            .metadata()
            .and_then(|info| info.modified())
            .is_ok_and(|at| at.elapsed().is_ok_and(|age| age >= settled));
        if old && !used.contains(&*file.file_name().to_string_lossy()) {
            let _ = fs::remove_file(file.path());
        }
    }
    Ok(())
}

/// All versions, newest first.
pub fn list(root: &Path) -> Result<Vec<Summary>> {
    let folder = folder(root)?;
    let mut summaries = Vec::new();
    let mut before: BTreeMap<String, String> = BTreeMap::new();
    for version in times(&folder).iter().filter_map(|time| load(&folder, *time)) {
        let files: BTreeMap<String, String> = version
            .files
            .into_iter()
            .map(|file| (file.path, file.hash))
            .collect();
        let mut changes: BTreeMap<String, Change> = files
            .iter()
            .filter_map(|(path, hash)| match before.get(path) {
                None => Some((path.clone(), Change::Added)),
                Some(old) if old != hash => Some((path.clone(), Change::Edited)),
                _ => None,
            })
            .collect();
        changes.extend(
            before
                .keys()
                .filter(|path| !files.contains_key(*path))
                .map(|path| (path.clone(), Change::Removed)),
        );
        summaries.push(Summary {
            time: version.time,
            name: version.name,
            restored: version.restored,
            changes,
            files: files.keys().cloned().collect(),
        });
        before = files;
    }
    summaries.reverse();
    Ok(summaries)
}
/// A file's text in a version, or None if the version doesn't have it.
pub fn read(root: &Path, time: u64, path: &str) -> Result<Option<String>> {
    let folder = folder(root)?;
    let version = find(&folder, time)?;
    let Some(file) = version.files.iter().find(|file| file.path == path) else {
        return Ok(None);
    };
    let bytes = contents(&folder, &file.hash)?;
    let text = encoding::decode(&bytes, encoding::detect(&bytes));
    Ok(Some(
        text.trim_start_matches('\u{feff}').replace("\r\n", "\n"),
    ))
}
/// Gives a version a name, or takes it away.
pub fn rename(root: &Path, time: u64, name: Option<&str>) -> Result<()> {
    let folder = folder(root)?;
    let mut version = find(&folder, time)?;
    version.name = name
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .map(String::from);
    version.closed = true;
    write(&folder, &version)
}
/// Where a file goes back to: a text file inside the project, in no hidden folder.
fn target(root: &Path, name: &str) -> Result<PathBuf> {
    let path = Path::new(name);
    let folder = path.parent().unwrap_or(Path::new(""));
    let plain = path.components().all(|c| matches!(c, Component::Normal(_)))
        && !name.contains(':')
        && !folder.iter().any(|part| part.to_string_lossy().starts_with('.'));
    if !plain || !workspace::editable(path) {
        return Err(format!("{name} can’t be restored."));
    }
    // Its folder may be gone. Then the nearest one that exists has to be in the project.
    let mut nearest = path;
    while let Some(parent) = nearest.parent().filter(|p| !p.as_os_str().is_empty()) {
        if root.join(parent).exists() {
            break;
        }
        nearest = parent;
    }
    workspace::safe_path(root, &nearest.to_string_lossy(), false)?;
    Ok(root.join(path))
}
/// Puts one file of a version back, or all of them. The files as they are now are kept as
/// a version first, and files the version doesn't have are left alone. Returns the files
/// that changed.
pub fn restore(root: &Path, time: u64, path: Option<&str>) -> Result<Vec<String>> {
    restore_at(root, time, path, now())
}
fn restore_at(root: &Path, time: u64, path: Option<&str>, now: u64) -> Result<Vec<String>> {
    let folder = folder(root)?;
    let version = find(&folder, time)?;
    // Everything is read and checked before anything is written.
    let mut writes = Vec::new();
    for file in &version.files {
        if path.is_some_and(|path| path != file.path) {
            continue;
        }
        let target = target(root, &file.path)?;
        let bytes = contents(&folder, &file.hash)?;
        if fs::read(&target).ok().as_ref() != Some(&bytes) {
            writes.push((file.path.clone(), target, bytes));
        }
    }
    if let Some(path) = path.filter(|path| !version.files.iter().any(|file| file.path == *path)) {
        return Err(format!("This version doesn’t have {path}."));
    }
    if writes.is_empty() {
        return Ok(Vec::new());
    }
    record_at(root, None, true, None, now)?;
    for (_, target, bytes) in &writes {
        workspace::atomic_write(target, bytes)?;
    }
    record_at(root, None, true, Some(time), now)?;
    Ok(writes.into_iter().map(|(path, ..)| path).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    const START: u64 = 1_790_000_000_000 / DAY * DAY;
    struct Folder(PathBuf, #[allow(dead_code)] tempfile::TempDir);
    impl Folder {
        fn new() -> Self {
            let folder = tempfile::tempdir().unwrap();
            // As the app opens projects: with every link in the path resolved.
            Self(folder.path().canonicalize().unwrap(), folder)
        }
        fn root(&self) -> &Path {
            &self.0
        }
        fn write(&self, path: &str, text: &str) {
            let path = self.root().join(path);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, text).unwrap();
        }
        fn text(&self, path: &str) -> String {
            fs::read_to_string(self.root().join(path)).unwrap()
        }
        /// Saves main.tex with this text, `minutes` after the start.
        fn save(&self, text: &str, minutes: u64) {
            self.write("main.tex", text);
            record_at(self.root(), None, false, None, START + minutes * MINUTE).unwrap();
        }
        fn texts(&self) -> Vec<String> {
            list(self.root())
                .unwrap()
                .iter()
                .map(|v| read(self.root(), v.time, "main.tex").unwrap().unwrap())
                .collect()
        }
        fn stored(&self) -> usize {
            fs::read_dir(self.root().join(FOLDER).join("files"))
                .unwrap()
                .count()
        }
    }

    #[test]
    fn saves_close_together_are_one_version() {
        let folder = Folder::new();
        folder.write("main.tex", "zero");
        record_at(folder.root(), None, true, None, START).unwrap();
        for (text, minute) in [("one", 1), ("two", 3), ("three", 5), ("four", 7), ("five", 12)] {
            folder.save(text, minute);
        }
        // Opened with "zero"; the first five minutes end with "three", the next with "four".
        assert_eq!(folder.texts(), ["five", "four", "three", "zero"]);
        // Contents nobody can reach are gone at once.
        assert_eq!(folder.stored(), 4);
        folder.save("five", 30);
        assert_eq!(folder.texts().len(), 4, "Nothing changed.");
        // Going back to an earlier text and away again keeps that text for its version.
        folder.save("zero", 31);
        folder.save("six", 32);
        assert_eq!(folder.texts(), ["six", "five", "four", "three", "zero"]);
    }
    #[test]
    fn a_version_lists_what_changed_and_skips_what_is_not_text() {
        let folder = Folder::new();
        folder.write("main.tex", "a");
        folder.write("old.tex", "a");
        folder.write("plot.png", "not text");
        folder.write(".localtex/build/main.tex", "output");
        folder.write(".git/notes.tex", "hidden");
        record_at(folder.root(), None, true, None, START).unwrap();
        folder.write("main.tex", "b");
        folder.write("parts/new.tex", "c");
        fs::remove_file(folder.root().join("old.tex")).unwrap();
        record_at(folder.root(), Some(" Sent to Dr. A "), false, None, START + 1).unwrap();
        let versions = list(folder.root()).unwrap();
        assert_eq!(versions[0].name.as_deref(), Some("Sent to Dr. A"));
        assert_eq!(
            versions[0].changes,
            BTreeMap::from([
                ("main.tex".into(), Change::Edited),
                ("old.tex".into(), Change::Removed),
                ("parts/new.tex".into(), Change::Added),
            ])
        );
        assert_eq!(versions[1].files, ["main.tex", "old.tex"]);
        assert_eq!(read(folder.root(), versions[0].time, "old.tex").unwrap(), None);
        // A version with a name isn't added to, and unchanged files can still get one.
        folder.save("c", 1);
        record_at(folder.root(), Some("Final"), false, None, START + 2 * MINUTE).unwrap();
        let versions = list(folder.root()).unwrap();
        assert_eq!(versions.len(), 3);
        assert_eq!(versions[0].name.as_deref(), Some("Final"));
        rename(folder.root(), versions[0].time, None).unwrap();
        assert_eq!(list(folder.root()).unwrap()[0].name, None);
    }
    #[test]
    fn restoring_keeps_the_present_first() {
        let folder = Folder::new();
        folder.write("main.tex", "good\r\n");
        folder.write("refs.bib", "good");
        record_at(folder.root(), None, true, None, START).unwrap();
        folder.write("main.tex", "bad");
        folder.write("refs.bib", "bad");
        folder.write("later.tex", "later");
        let now = START + MINUTE;
        assert_eq!(
            restore_at(folder.root(), START, Some("main.tex"), now).unwrap(),
            ["main.tex"]
        );
        assert_eq!(folder.text("main.tex"), "good\r\n", "Exactly as it was.");
        assert_eq!(folder.text("refs.bib"), "bad");
        assert_eq!(
            restore_at(folder.root(), START, None, now + 1).unwrap(),
            ["refs.bib"]
        );
        assert_eq!(folder.text("later.tex"), "later");
        // A folder that is gone comes back with its file.
        folder.write("parts/deep/a.tex", "a");
        record_at(folder.root(), None, true, None, now + 2).unwrap();
        fs::remove_dir_all(folder.root().join("parts")).unwrap();
        let latest = list(folder.root()).unwrap()[0].time;
        restore_at(folder.root(), latest, None, latest + 1).unwrap();
        assert_eq!(folder.text("parts/deep/a.tex"), "a");
    }
    #[test]
    fn a_restore_can_be_undone() {
        let folder = Folder::new();
        folder.write("main.tex", "good");
        folder.write("refs.bib", "good");
        record_at(folder.root(), None, true, None, START).unwrap();
        folder.write("main.tex", "bad");
        folder.write("refs.bib", "bad");
        let now = START + MINUTE;
        restore_at(folder.root(), START, Some("main.tex"), now).unwrap();
        restore_at(folder.root(), START, None, now + 1).unwrap();
        let versions = list(folder.root()).unwrap();
        assert_eq!(versions.len(), 4);
        assert_eq!(versions[0].restored, Some(START));
        // The state from before the restore is there to go back to.
        let before = versions[2].time;
        assert_eq!(read(folder.root(), before, "main.tex").unwrap().unwrap(), "bad");
        assert!(restore_at(folder.root(), before, None, now + 2).unwrap().len() == 2);
        assert!(restore_at(folder.root(), START, Some("later.tex"), now).is_err());
        assert!(restore_at(folder.root(), 7, None, now).is_err());
    }
    #[test]
    fn a_tampered_history_cannot_write_elsewhere() {
        let folder = Folder::new();
        folder.write("main.tex", "x");
        record_at(folder.root(), None, true, None, START).unwrap();
        let store = folder.root().join(FOLDER);
        for path in ["../outside.tex", ".git/hooks/a.tex", "run.sh.exe", "/tmp/a.tex"] {
            let mut version = load(&store, START).unwrap();
            version.files[0].path = path.into();
            write(&store, &version).unwrap();
            assert!(restore_at(folder.root(), START, None, START + 1).is_err(), "{path}");
        }
        assert!(!folder.root().join(".git").exists());
        #[cfg(unix)]
        {
            let outside = tempfile::tempdir().unwrap();
            std::os::unix::fs::symlink(outside.path(), folder.root().join("link")).unwrap();
            for path in ["link/a.tex", "link/deep/er/a.tex"] {
                let mut version = load(&store, START).unwrap();
                version.files[0].path = path.into();
                write(&store, &version).unwrap();
                assert!(restore_at(folder.root(), START, None, START + 1).is_err());
            }
            assert_eq!(fs::read_dir(outside.path()).unwrap().count(), 0);
        }
        let mut version = load(&store, START).unwrap();
        version.files[0].path = "main.tex".into();
        let hash = version.files[0].hash.clone();
        write(&store, &version).unwrap();
        fs::write(store.join("files").join(&hash), "changed").unwrap();
        folder.write("main.tex", "y");
        assert!(restore_at(folder.root(), START, None, START + 1).is_err());
        assert_eq!(folder.text("main.tex"), "y");
        version.files[0].hash = "../../main.tex".into();
        write(&store, &version).unwrap();
        assert!(read(folder.root(), START, "main.tex").is_err());
    }
    #[test]
    fn old_versions_thin_out_and_named_ones_stay() {
        let folder = Folder::new();
        // Every ten minutes for six hours.
        for step in 0..36 {
            folder.save(&format!("text {step}"), step * 10);
        }
        rename(folder.root(), START + 10 * MINUTE, Some("Draft")).unwrap();
        let count = |now: u64| {
            tidy_at(folder.root(), now, Duration::ZERO).unwrap();
            let count = list(folder.root()).unwrap().len();
            assert_eq!(folder.stored(), count, "Only what is listed is stored.");
            count
        };
        assert_eq!(count(START + 7 * 60 * MINUTE), 36);
        assert_eq!(count(START + 3 * DAY), 7, "One an hour, and the named one.");
        assert_eq!(count(START + 40 * DAY), 2);
        assert_eq!(folder.texts(), ["text 35", "text 1"]);
        // A version it can't read stops it from removing anything.
        fs::write(folder.root().join(FOLDER).join("5.json"), "{}").unwrap();
        fs::write(folder.root().join(FOLDER).join("files/unknown"), "").unwrap();
        tidy_at(folder.root(), START + 40 * DAY, Duration::ZERO).unwrap();
        assert_eq!(folder.stored(), 3);
    }
}
