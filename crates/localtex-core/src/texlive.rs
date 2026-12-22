//! Installing packages with TeX Live's own package manager, tlmgr. It is used only for a
//! TeX Live the user can write to, such as TinyTeX. MacTeX belongs to the administrator,
//! so its packages are installed with TeX Live Utility instead.
use crate::{
    fetch::Fetched,
    process::{self, Output},
    setup::Exec,
    workspace::Result,
};
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::Path,
    process::Command,
    sync::atomic::AtomicBool,
    time::{Duration, Instant},
};

/// The packages most papers use, by TeX Live's names. `synctex` is the program behind
/// jumping between the source and the PDF; small installations leave it out.
pub const COMMON_PACKAGES: &[&str] = &[
    "geometry",
    "amsmath",
    "amsfonts",
    "graphics",
    "epstopdf",
    "hyperref",
    "xcolor",
    "tools",
    "booktabs",
    "caption",
    "float",
    "enumitem",
    "microtype",
    "siunitx",
    "pgf",
    "pgfplots",
    "listings",
    "fancyhdr",
    "titlesec",
    "setspace",
    "natbib",
    "biblatex",
    "fontspec",
    "unicode-math",
    "lm",
    "latexmk",
    "synctex",
];

/// Two packages that make up nearly all of the download, and that most documents compile
/// without: biblatex's bibliography program, and the scalable version of the default T1
/// fonts. They arrive after setup, while the user is already writing.
pub const LATER_PACKAGES: &[&str] = &["biber", "cm-super"];

pub fn tool(directory: &Option<String>, name: &str) -> Command {
    let mut cmd = process::command(process::executable(directory, name));
    process::apply_path(&mut cmd, directory);
    cmd
}

/// Whether tlmgr can install packages here without an administrator's password.
pub fn available(directory: &Option<String>) -> bool {
    if cfg!(windows) {
        return false;
    }
    let mut find = tool(directory, "kpsewhich");
    find.arg("-var-value=TEXMFROOT");
    match process::output_timeout(find, Duration::from_secs(30)) {
        Ok((true, root)) => manageable(Path::new(root.trim())),
        _ => false,
    }
}
/// A TeX Live folder with tlmgr in it and a package list this user may change.
fn manageable(root: &Path) -> bool {
    let has_manager = fs::read_dir(root.join("bin"))
        .into_iter()
        .flatten()
        .flatten()
        .any(|platform| platform.path().join("tlmgr").exists());
    has_manager
        && fs::OpenOptions::new()
            .append(true)
            .open(root.join("tlpkg/texlive.tlpdb"))
            .is_ok()
}

/// How far `tlmgr --machine-readable install` has come, in bytes. Package sizes run from a
/// few kilobytes to 68 MB (biber), and tlmgr prints nothing while it waits for a download,
/// so counting packages would leave the bar still for most of the wait. The files it is
/// downloading are measured instead.
#[derive(Default)]
pub struct Download {
    /// The size of everything to download, once tlmgr has worked it out.
    pub total: u64,
    /// Set when the last package is in place and only TeX's file lists are left to update.
    pub finishing: bool,
    finished: HashSet<String>,
    finished_bytes: u64,
    /// The package being unpacked, and its size.
    current: Option<(String, u64)>,
    /// The largest size seen of each package's downloads. tlmgr deletes them as it goes.
    seen: HashMap<String, u64>,
}
impl Download {
    /// Takes in one line of tlmgr's output: "total-bytes<TAB>131000000", then for each package
    /// "pgf<TAB>i<TAB>-<TAB>75000<TAB>719494<TAB>...", and "end-of-updates" after the last.
    pub fn line(&mut self, line: &str) {
        let fields: Vec<_> = line.trim_end().split('\t').collect();
        match fields[..] {
            ["total-bytes", total] => self.total = total.parse().unwrap_or(0),
            ["end-of-updates"] => {
                self.finish_current();
                self.finishing = true;
            }
            [package, _, _, _, size, _, ..] => {
                self.finish_current();
                self.current = Some((package.into(), size.parse().unwrap_or(0)));
            }
            _ => {}
        }
    }
    fn finish_current(&mut self) {
        if let Some((package, size)) = self.current.take() {
            self.finished.insert(package);
            self.finished_bytes += size;
        }
    }
    /// Measures the downloads in tlmgr's temporary folder.
    pub fn measure(&mut self, folder: &Path) {
        // tlmgr nests them: <folder>/<run>/<downloads>/.stage1/biber.universal-darwin.tar.xz
        self.measure_folder(folder, 4);
    }
    fn measure_folder(&mut self, folder: &Path, depth: usize) {
        for entry in fs::read_dir(folder).into_iter().flatten().flatten() {
            // Files come and go while tlmgr works, so one that is already gone is skipped.
            let Ok(info) = entry.metadata() else { continue };
            if info.is_dir() {
                if depth > 0 {
                    self.measure_folder(&entry.path(), depth - 1);
                }
            } else if let Some((container, _)) =
                entry.file_name().to_string_lossy().split_once(".tar.")
            {
                let size = self.seen.entry(container.into()).or_default();
                *size = info.len().max(*size);
            }
        }
    }
    /// Whether everything has arrived. Until then nothing large has been unpacked, so tlmgr
    /// can be stopped without leaving a package half installed.
    pub fn arrived(&self) -> bool {
        self.finishing || (self.total > 0 && self.done() == self.total)
    }
    pub fn done(&self) -> u64 {
        let arriving: u64 = self
            .seen
            .iter()
            .filter(|(container, _)| {
                // Documentation and sources come in files of their own.
                let package = [".doc", ".source"]
                    .iter()
                    .find_map(|kind| container.strip_suffix(kind))
                    .unwrap_or(container);
                !self.finished.contains(package)
            })
            .map(|(_, size)| size)
            .sum();
        (self.finished_bytes + arriving).min(self.total)
    }
}

/// One search pattern for all `files`, so the package list is downloaded only once.
/// Callers pass names that `fetch::valid_file` accepts: letters, digits and "-_.@".
fn pattern(files: &[String]) -> String {
    let names: Vec<_> = files
        .iter()
        .map(|file| file.replace('.', r"\.").replace('@', r"\@"))
        .collect();
    format!("/({})$", names.join("|"))
}

/// Which package provides each file, from the output of `tlmgr search --file`:
/// package names ending in ":", each followed by its indented file paths.
fn providers(output: &str, files: &[String]) -> HashMap<String, String> {
    let mut found: HashMap<String, String> = HashMap::new();
    let mut package = "";
    for line in output.lines() {
        if !line.starts_with(char::is_whitespace) {
            package = line.trim_end().strip_suffix(':').unwrap_or("");
            continue;
        }
        let name = line.trim().rsplit('/').next().unwrap_or("");
        if package.is_empty() || package.contains(' ') || !files.iter().any(|f| f == name) {
            continue;
        }
        // Some files ship in several packages; the one named after the file is its home.
        let own = Path::new(name).file_stem().is_some_and(|stem| stem == package);
        if own || !found.contains_key(name) {
            found.insert(name.into(), package.into());
        }
    }
    found
}

/// Installs the packages that provide `missing`. `installed` checks a file afterwards.
pub fn fetch(
    directory: &Option<String>,
    missing: Vec<String>,
    installed: impl Fn(&str) -> bool,
    progress: &mut dyn FnMut(&Download),
) -> Result<Fetched> {
    let mut result = Fetched::default();
    if missing.is_empty() {
        return Ok(result);
    }
    let mut search = tool(directory, "tlmgr");
    search.args(["search", "--global", "--file", &pattern(&missing)]);
    let (found, listing) =
        process::output_timeout_limit(search, Duration::from_secs(180), 4 * 1024 * 1024)?;
    if !found {
        return Err(format!("TeX Live couldn't search its packages.\n{listing}"));
    }
    let mut packages: Vec<_> = providers(&listing, &missing).into_values().collect();
    packages.sort();
    packages.dedup();
    if !packages.is_empty() {
        let packages: Vec<_> = packages.iter().map(String::as_str).collect();
        let never = AtomicBool::new(false);
        // One failing package doesn't undo the others; what counts is which files exist now.
        let _ = install_reporting(
            directory,
            &packages,
            &mut |command, timeout, on_output| {
                process::output_streaming(command, timeout, 64 * 1024, &never, on_output)
            },
            &mut |_, download| progress(download),
        );
    }
    for file in missing {
        if installed(&file) {
            result.installed.push(file);
        } else {
            result.failed.push(file);
        }
    }
    Ok(result)
}

/// Names of the installed packages, read from the local package list without a download.
pub fn list_installed(directory: &Option<String>) -> Command {
    let mut list = tool(directory, "tlmgr");
    list.args(["info", "--only-installed", "--data", "name"]);
    list
}
/// Installs `packages`. `report` gets each line tlmgr prints, and several times a second how
/// far it has come.
pub fn install_reporting(
    directory: &Option<String>,
    packages: &[&str],
    exec: &mut Exec,
    report: &mut dyn FnMut(Option<&str>, &Download),
) -> Result<(bool, String)> {
    // Its own folder shows how much has arrived, and leaves nothing behind when stopped.
    let temporary = tempfile::tempdir().map_err(|e| e.to_string())?;
    let mut download = Download::default();
    let mut measured: Option<Instant> = None;
    exec(
        install(directory, packages, temporary.path()),
        Duration::from_secs(30 * 60),
        &mut |output| {
            let line = match output {
                Output::Line(line) => {
                    download.line(line);
                    Some(line)
                }
                Output::Waiting => None,
            };
            let due = measured.is_none_or(|at| at.elapsed() >= Duration::from_millis(200));
            if due || download.finishing {
                measured = Some(Instant::now());
                download.measure(temporary.path());
                report(line, &download);
            } else if line.is_some() {
                report(line, &download);
            }
        },
    )
}
/// Installs `packages`, downloading them inside `temporary`, where `Download` can measure
/// them. Its output is meant for `Download::line`.
fn install(directory: &Option<String>, packages: &[&str], temporary: &Path) -> Command {
    let mut install = tool(directory, "tlmgr");
    install.env("TMPDIR", temporary);
    install.args(["--machine-readable", "install"]).args(packages);
    install
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn one_search_finds_the_package_for_each_file() {
        let files = ["algorithm2e.sty", "subcaption.sty", "typo.sty"].map(String::from);
        assert_eq!(
            pattern(&files),
            r"/(algorithm2e\.sty|subcaption\.sty|typo\.sty)$"
        );
        let output = "tlmgr: package repository https://mirror.ctan.org/systems/texlive/tlnet (verified)\n\
            other-bundle:\n\ttexmf-dist/tex/latex/other-bundle/algorithm2e.sty\n\
            algorithm2e:\n\ttexmf-dist/tex/latex/algorithm2e/algorithm2e.sty\n\
            caption:\n\ttexmf-dist/tex/latex/caption/subcaption.sty\n";
        let found = providers(output, &files);
        assert_eq!(found["algorithm2e.sty"], "algorithm2e");
        assert_eq!(found["subcaption.sty"], "caption");
        assert!(!found.contains_key("typo.sty"));
    }
    #[test]
    fn progress_counts_the_bytes_that_have_arrived() {
        let temporary = tempfile::tempdir().unwrap();
        let downloads = temporary.path().join("run/downloads");
        let stage = downloads.join(".stage1");
        fs::create_dir_all(&stage).unwrap();
        let biber = "biber.universal-darwin.tar.xz";
        let mut download = Download::default();
        download.line("location-url\thttps://mirror.ctan.org/systems/texlive/tlnet");
        assert_eq!((download.total, download.done()), (0, 0));
        download.line("total-bytes\t1000");
        download.line("end-of-header");

        // tlmgr is silent while the first and largest package downloads.
        fs::write(stage.join(biber), [0; 300]).unwrap();
        fs::write(stage.join("pgf.tar.xz"), [0; 50]).unwrap();
        fs::write(stage.join("texlive.tlpdb.xz"), [0; 900]).unwrap();
        download.measure(temporary.path());
        assert_eq!(download.done(), 350);
        fs::write(stage.join(biber), [0; 800]).unwrap();
        fs::rename(stage.join(biber), downloads.join(biber)).unwrap();
        download.measure(temporary.path());
        assert_eq!(download.done(), 850);

        // Deleting an unpacked download, or counting it as installed, doesn't move the bar back.
        download.line("biber.universal-darwin\ti\t-\t75000\t800\t??:??\t??:??\t-\t-\t2.21");
        fs::remove_file(downloads.join(biber)).unwrap();
        download.measure(temporary.path());
        assert_eq!(download.done(), 850);
        download.line("pgf\ti\t-\t75001\t200\t00:10\t00:12\t-\t-\t3.1");
        assert_eq!(download.done(), 850);
        assert!(!download.finishing);
        download.line("end-of-updates");
        assert_eq!(download.done(), 1000);
        assert!(download.finishing);
        download.line("running mktexlsr ...");
        assert_eq!(download.done(), 1000);
    }
    #[test]
    fn only_a_writable_tex_live_with_tlmgr_is_managed() {
        let temporary = tempfile::tempdir().unwrap();
        let root = temporary.path();
        fs::create_dir_all(root.join("tlpkg")).unwrap();
        fs::write(root.join("tlpkg/texlive.tlpdb"), "name 00texlive.config\n").unwrap();
        assert!(!manageable(root));
        fs::create_dir_all(root.join("bin/universal-darwin")).unwrap();
        fs::write(root.join("bin/universal-darwin/tlmgr"), "").unwrap();
        assert!(manageable(root));
        let mut permissions = fs::metadata(root.join("tlpkg/texlive.tlpdb"))
            .unwrap()
            .permissions();
        permissions.set_readonly(true);
        fs::set_permissions(root.join("tlpkg/texlive.tlpdb"), permissions).unwrap();
        assert!(!manageable(root));
        // The package list itself is never changed by the check.
        assert_eq!(
            fs::read_to_string(root.join("tlpkg/texlive.tlpdb")).unwrap(),
            "name 00texlive.config\n"
        );
    }
}
