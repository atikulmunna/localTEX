//! Faster previews with pdfLaTeX. Loading a document's packages often takes longer than
//! typesetting it, so after a clean build TeX's state at \begin{document} is saved as a
//! format, and the next builds start from there. A saved preamble is used only while every
//! file that went into it is unchanged. Exported PDFs are always built in full.
use crate::{process, texlive, workspace, workspace::Result};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

/// The format's name. TeX looks it up in `folder`, through TEXFORMATS.
pub const FORMAT: &str = "localtex";
/// Relative to the project, where latexmk runs.
pub const FOLDER: &str = ".localtex/build/format";
/// Runs in place of `\input` for the main file: skips to \begin{document} and carries on.
/// The file itself is still read, so line numbers and SyncTeX stay right.
pub const BODY: &str = r"\localtexbody";

/// Loads the document up to \begin{document} and saves TeX's state there. The lines before
/// it are compared as plain characters when the format is used, whatever they contain.
const START: &str = r"\catcode`\@=11
\begingroup
\lccode`\|=`\\ \lccode`\<=`\{ \lccode`\>=`\}
\catcode`\|=12 \catcode`\<=12 \catcode`\>=12
\lowercase{\endgroup\def\localtex@begin{|begin<document>}}
\begingroup\catcode`\^^M=12 %
\gdef\localtex@line#1^^M{\def\localtex@this{#1}\ifx\localtex@this\localtex@begin\expandafter\localtex@start\else\expandafter\localtex@line\fi}%
\endgroup%
\def\localtex@start{\endgroup\begin{document}}
\def\localtexbody\input#1{\begingroup\let\do\@makeother\dospecials\catcode`\^^M=12 \catcode`\^^I=12 \endlinechar=13 \expandafter\localtex@line\@@input #1 }
\def\localtex@dump{\global\let\localtex@dump\@empty\dump}
\AddToHook{env/document/before}{\localtex@dump}
\catcode`\@=12
";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum State {
    Ready,
    /// The document has an error. Full builds report it until one is clean again.
    Paused,
    /// This preamble can't be saved, or didn't work once it was.
    Unusable,
}
/// What a saved preamble was made from.
#[derive(Serialize, Deserialize)]
struct Record {
    document: String,
    preamble: String,
    /// \today may have been read in the preamble.
    day: u64,
    /// Every file TeX read, with its size and time of change.
    files: Vec<(PathBuf, u64, u64)>,
    state: State,
}

/// A number for the day it is here.
fn today() -> u64 {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.as_secs());
    #[cfg(unix)]
    {
        let mut local: libc::tm = unsafe { std::mem::zeroed() };
        // SAFETY: both pointers are to values that outlive the call.
        if !unsafe { libc::localtime_r(&(now as libc::time_t), &mut local) }.is_null() {
            return local.tm_year as u64 * 1000 + local.tm_yday as u64;
        }
    }
    now / 86_400
}
fn stamp(path: &Path) -> Option<(u64, u64)> {
    let info = fs::metadata(path).ok()?;
    let changed = info.modified().ok()?.duration_since(UNIX_EPOCH).ok()?;
    Some((info.len(), changed.as_nanos() as u64))
}

/// The preamble of a document whose body can be found by its \begin{document} line.
fn split(source: &str) -> Option<&str> {
    let mut end = 0;
    for line in source.split_inclusive('\n') {
        if line.trim_end() == r"\begin{document}" {
            let preamble = &source[..end];
            return (!risky(preamble)).then_some(preamble);
        }
        end += line.len();
    }
    None
}
/// Things a format can't carry: files written while the preamble loads, commands run then,
/// and pdfTeX's font maps and glyph names.
fn risky(source: &str) -> bool {
    [
        r"\begin{filecontents",
        r"\begin{document}",
        r"\openout",
        r"\write18",
        r"\ShellEscape",
        r"\pdfmapfile",
        r"\pdfmapline",
        "glyphtounicode",
    ]
    .iter()
    .any(|word| {
        source
            .lines()
            .any(|line| line.split('%').next().is_some_and(|code| code.contains(word)))
    })
}
/// The name reaches TeX and latexmk's command line, so only plain ones are used.
fn plain(document: &str) -> bool {
    document
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || "._-/".contains(c))
}

fn read(folder: &Path) -> Option<Record> {
    serde_json::from_slice(&fs::read(folder.join("record.json")).ok()?).ok()
}
fn write(folder: &Path, record: &Record) -> Result<()> {
    let bytes = serde_json::to_vec(record).map_err(|e| e.to_string())?;
    workspace::atomic_write(&folder.join("record.json"), &bytes)
}
fn current(record: &Record, project: &Path, document: &str) -> bool {
    let Ok(source) = fs::read(project.join(document)) else {
        return false;
    };
    let source = String::from_utf8_lossy(&source);
    record.document == document
        && record.day == today()
        && split(&source).is_some_and(|p| workspace::hash(p.as_bytes()) == record.preamble)
        && record
            .files
            .iter()
            .all(|(path, size, changed)| stamp(path) == Some((*size, *changed)))
}

/// Whether the next preview can start from the saved preamble.
pub fn ready(project: &Path, document: &str) -> bool {
    let folder = project.join(FOLDER);
    read(&folder).is_some_and(|record| {
        record.state == State::Ready
            && folder.join(format!("{FORMAT}.fmt")).is_file()
            && current(&record, project, document)
    })
}
/// Notes that a build used the saved preamble. latexmk then doesn't know about the files
/// the preamble loads, so the next full build has to be forced.
pub fn mark_used(project: &Path) {
    let _ = fs::write(project.join(FOLDER).join("used"), b"");
}
/// Whether a full build must be forced, because the last build used the saved preamble.
pub fn take_used(project: &Path) -> bool {
    fs::remove_file(project.join(FOLDER).join("used")).is_ok()
}
/// Records how a full build went. `retried` says it followed a fast build with errors.
pub fn full_build(project: &Path, clean: bool, retried: bool) {
    let folder = project.join(FOLDER);
    let Some(mut record) = read(&folder) else {
        return;
    };
    let state = match (record.state, clean, retried) {
        // Only the saved preamble had a problem with this document.
        (State::Ready, true, true) => State::Unusable,
        (State::Ready, false, true) => State::Paused,
        (State::Paused, true, _) => State::Ready,
        (state, ..) => state,
    };
    if state != record.state {
        record.state = state;
        let _ = write(&folder, &record);
    }
}

/// Saves the preamble after a clean full build, unless the one there still holds.
/// `project` is the folder TeX runs in.
pub fn save(directory: &Option<String>, project: &Path, document: &str) -> Result<()> {
    if cfg!(windows) || !plain(document) {
        return Ok(());
    }
    let source = fs::read(project.join(document)).map_err(|e| e.to_string())?;
    let source = String::from_utf8_lossy(&source).into_owned();
    let Some(preamble) = split(&source) else {
        return Ok(());
    };
    let folder = project.join(FOLDER);
    if read(&folder).is_some_and(|record| current(&record, project, document)) {
        return Ok(());
    }
    // Built aside, so a preview never starts from a half-written format.
    let next = format!("{FOLDER}/next");
    let work = project.join(&next);
    let _ = fs::remove_dir_all(&work);
    fs::create_dir_all(&work).map_err(|e| e.to_string())?;
    fs::write(work.join("start.tex"), START).map_err(|e| e.to_string())?;
    let name = Path::new(document)
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned();
    let mut tex = texlive::tool(directory, "pdflatex");
    tex.current_dir(crate::paths::tool_path(project))
        .env("max_print_line", "10000")
        .args([
            "-ini",
            "-interaction=nonstopmode",
            "-halt-on-error",
            "-no-shell-escape",
            "-recorder",
            &format!("-jobname={name}"),
            &format!("-output-directory={next}"),
            "&pdflatex",
            &format!(r"\input{{{next}/start.tex}}\input{{./{document}}}"),
        ]);
    let built = process::output_timeout(tex, Duration::from_secs(120))?.0;
    let text = |extension: &str| {
        fs::read(work.join(format!("{name}.{extension}")))
            .map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
            .unwrap_or_default()
    };
    let mut files: Vec<PathBuf> = text("fls")
        .lines()
        .filter_map(|line| line.strip_prefix("INPUT "))
        .map(|path| project.join(path))
        .filter(|path| !path.starts_with(project.join(".localtex")))
        .collect();
    files.sort();
    files.dedup();
    let usable = built && !opens_files(&text("log")) && !files.iter().any(|file| loads_risk(file));
    let record = Record {
        document: document.into(),
        preamble: workspace::hash(preamble.as_bytes()),
        day: today(),
        // The document itself is compared by its preamble alone.
        files: files
            .into_iter()
            .filter(|path| !path.ends_with(document))
            .filter_map(|path| stamp(&path).map(|(size, changed)| (path, size, changed)))
            .collect(),
        state: if usable { State::Ready } else { State::Unusable },
    };
    let saved = folder.join(format!("{FORMAT}.fmt"));
    let _ = fs::remove_file(folder.join("record.json"));
    let _ = fs::remove_file(&saved);
    if usable {
        fs::rename(work.join(format!("{name}.fmt")), &saved).map_err(|e| e.to_string())?;
    }
    let _ = fs::remove_dir_all(&work);
    write(&folder, &record)
}
/// Whether loading the preamble opened a file to write to. The format can't reopen it.
/// elsarticle does, for a list it writes only when asked to.
fn opens_files(log: &str) -> bool {
    log.lines()
        .any(|line| line.starts_with(r"\openout") && !line.contains(".spl"))
}
/// Whether a package or an included file does something a format can't carry. LaTeX's own
/// large files mention these commands without running them.
fn loads_risk(file: &Path) -> bool {
    let name = file.file_name().unwrap_or_default().to_string_lossy();
    if name.starts_with("glyphtounicode") {
        return true;
    }
    let checked = [".sty", ".cls", ".tex", ".def", ".cfg"]
        .iter()
        .any(|extension| name.ends_with(extension));
    checked
        && !name.starts_with("expl3")
        && fs::read(file).is_ok_and(|bytes| {
            let text = String::from_utf8_lossy(&bytes);
            [r"\pdfmapfile", r"\pdfmapline", r"\pdfglyphtounicode"]
                .iter()
                .any(|word| text.contains(word))
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_a_plain_document_line_ends_the_preamble() {
        let source = "\\documentclass{article}\n% \\begin{document}\n\\begin{document}\nHi\n";
        assert_eq!(
            split(source),
            Some("\\documentclass{article}\n% \\begin{document}\n")
        );
        assert_eq!(split(&source.replace('\n', "\r\n")).unwrap().lines().count(), 2);
        assert_eq!(split("\\documentclass{article}\\begin{document}\nHi"), None);
        assert_eq!(split("\\documentclass{article}\n \\begin{document}\n"), None);
        for risk in [
            "\\begin{filecontents*}{a.tex}",
            "\\input{glyphtounicode}",
            "\\immediate\\write18{ls}",
            "\\def\\x{\\begin{document}}",
        ] {
            assert_eq!(split(&format!("{risk}\n\\begin{{document}}\n")), None);
        }
        assert!(split("% \\write18 is off\n\\begin{document}\n").is_some());
        assert!(plain("thesis/main-2.tex"));
        assert!(!plain("my paper.tex") && !plain("a$(b).tex"));
    }
    #[test]
    fn a_saved_preamble_is_dropped_when_anything_in_it_changes() {
        let temporary = tempfile::tempdir().unwrap();
        let project = temporary.path();
        let folder = project.join(FOLDER);
        fs::create_dir_all(&folder).unwrap();
        fs::write(project.join("macros.tex"), "one").unwrap();
        let source = "\\input{macros}\n\\begin{document}\nHi\n";
        fs::write(project.join("main.tex"), source).unwrap();
        fs::write(folder.join("localtex.fmt"), "").unwrap();
        let (size, changed) = stamp(&project.join("macros.tex")).unwrap();
        let record = |state| Record {
            document: "main.tex".into(),
            preamble: workspace::hash(b"\\input{macros}\n"),
            day: today(),
            files: vec![(project.join("macros.tex"), size, changed)],
            state,
        };
        write(&folder, &record(State::Ready)).unwrap();
        assert!(ready(project, "main.tex"));
        assert!(!ready(project, "other.tex"));
        fs::write(project.join("main.tex"), source.replace("Hi", "Hello")).unwrap();
        assert!(ready(project, "main.tex"), "The body isn't part of it.");
        fs::write(project.join("main.tex"), format!("\\usepackage{{x}}\n{source}")).unwrap();
        assert!(!ready(project, "main.tex"));
        fs::write(project.join("main.tex"), source).unwrap();
        fs::write(project.join("macros.tex"), "two!").unwrap();
        assert!(!ready(project, "main.tex"));
        fs::remove_file(project.join("macros.tex")).unwrap();
        assert!(!ready(project, "main.tex"));
    }
    #[test]
    fn errors_pause_it_and_a_fault_of_its_own_ends_it() {
        let temporary = tempfile::tempdir().unwrap();
        let project = temporary.path();
        let folder = project.join(FOLDER);
        fs::create_dir_all(&folder).unwrap();
        let state = || read(&folder).unwrap().state;
        let record = Record {
            document: "main.tex".into(),
            preamble: String::new(),
            day: 0,
            files: vec![],
            state: State::Ready,
        };
        write(&folder, &record).unwrap();
        full_build(project, false, true);
        assert_eq!(state(), State::Paused);
        full_build(project, false, false);
        assert_eq!(state(), State::Paused);
        full_build(project, true, false);
        assert_eq!(state(), State::Ready);
        full_build(project, true, true);
        assert_eq!(state(), State::Unusable);
        full_build(project, true, false);
        assert_eq!(state(), State::Unusable);
        mark_used(project);
        assert!(take_used(project) && !take_used(project));
    }
}
