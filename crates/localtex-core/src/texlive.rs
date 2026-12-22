//! Installing packages with TeX Live's own package manager, tlmgr. It is used only for a
//! TeX Live the user can write to, such as TinyTeX. MacTeX belongs to the administrator,
//! so its packages are installed with TeX Live Utility instead.
use crate::{fetch::Fetched, process, workspace::Result};
use std::{
    collections::HashMap,
    fs,
    path::Path,
    process::Command,
    time::Duration,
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
    "biber",
    "fontspec",
    "unicode-math",
    "lm",
    "cm-super",
    "latexmk",
    "synctex",
];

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

/// "[3/12, 00:10/00:40] install: pgfplots [1024k]" gives (3, 12, "pgfplots").
pub fn progress(line: &str) -> Option<(usize, usize, &str)> {
    let (counts, rest) = line.trim().strip_prefix('[')?.split_once(']')?;
    let (done, total) = counts.split(',').next()?.split_once('/')?;
    let package = rest.split_once("install:")?.1.split_whitespace().next()?;
    Some((done.trim().parse().ok()?, total.trim().parse().ok()?, package))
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
        let mut install = tool(directory, "tlmgr");
        install.arg("install").args(&packages);
        // One failing package doesn't undo the others; what counts is which files exist now.
        let _ = process::output_timeout(install, Duration::from_secs(15 * 60));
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
pub fn install(directory: &Option<String>, packages: &[&str]) -> Command {
    let mut install = tool(directory, "tlmgr");
    install.arg("install").args(packages);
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
    fn install_progress_is_read_from_tlmgr() {
        assert_eq!(
            progress("[ 3/12, 00:10/00:40] install: pgfplots [1024k]"),
            Some((3, 12, "pgfplots"))
        );
        assert_eq!(progress("running mktexlsr ..."), None);
        assert_eq!(progress("[1/2, ??:??/??:??] update: hyperref [9k]"), None);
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
