//! Replaces this localTEX with a newer one (Mac).
//!
//! The disk image comes from the project's releases on GitHub, and is opened only if it was
//! signed with the author's key (scripts/sign-update.sh). The new app is copied beside the old
//! one and the two change places in one step, so there is an app at every moment. The old one
//! is removed, and the new one opened, after this process has ended.
use crate::Result;
use core_foundation::{
    base::TCFType,
    data::{CFData, CFDataRef},
    dictionary::{CFDictionary, CFDictionaryRef},
    string::{CFString, CFStringRef},
};
use serde::Serialize;
use std::{
    ffi::{c_void, CString, OsStr},
    fs,
    os::unix::ffi::OsStrExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use tauri::{Emitter, Manager};

/// The public half of the author's key.
const KEY: &str = "049d11f6dc40ce4a7ded0403e9b70a6e46875ba84950089e41139a00ef7307fd06d23b86defaab28591268f8896be2519855619ac80252801f7c2f1b2371d94123";
const RELEASES: &str = "https://github.com/atikulmunna/localTEX/releases/download";
/// The folder beside the app that holds the new copy, and then the old one.
const STAGE: &str = ".localTEX-update-";
const CANCELLED: &str = "cancelled";

#[derive(Default)]
pub struct Updates {
    /// Stop flag of the running update.
    running: Mutex<Option<Arc<AtomicBool>>>,
    installed: Mutex<Option<Installed>>,
}
/// A new version that took this one's place and starts at the next launch.
struct Installed {
    version: String,
    app: PathBuf,
    /// Holds the old app, which this process still runs from.
    old: PathBuf,
    reopen: bool,
}
#[derive(Clone, Serialize)]
struct Progress {
    done: u64,
    total: u64,
}
/// Where updates come from; tests have their own.
struct Source {
    releases: String,
    key: Vec<u8>,
    protocols: &'static str,
}
impl Source {
    fn new() -> Self {
        #[cfg(debug_assertions)]
        if let (Ok(releases), Ok(key)) = (
            std::env::var("LOCALTEX_DEV_UPDATES"),
            std::env::var("LOCALTEX_DEV_UPDATE_KEY"),
        ) {
            return Self {
                releases,
                key: bytes(&key),
                protocols: "=https,http",
            };
        }
        Self {
            releases: RELEASES.into(),
            key: bytes(KEY),
            protocols: "=https",
        }
    }
}
fn bytes(hex: &str) -> Vec<u8> {
    hex.as_bytes()
        .chunks(2)
        .filter_map(|pair| u8::from_str_radix(std::str::from_utf8(pair).ok()?, 16).ok())
        .collect()
}

#[tauri::command]
pub async fn install_update(app: tauri::AppHandle, version: String) -> Result<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Updates>();
        let done = |i: &Installed| i.version == version;
        if state.installed.lock().map_err(|e| e.to_string())?.as_ref().is_some_and(done) {
            return Ok(());
        }
        let stop = Arc::new(AtomicBool::new(false));
        {
            let mut running = state.running.lock().map_err(|e| e.to_string())?;
            if running.is_some() {
                return Err("The update is already being installed.".into());
            }
            *running = Some(stop.clone());
        }
        let result = (|| {
            if numbers(&version)? <= numbers(&app.package_info().version.to_string())? {
                return Err("That version is not newer than this one.".into());
            }
            install(
                &Source::new(),
                &app.config().identifier,
                &version,
                &location()?,
                &stop,
                &mut |progress| {
                    let _ = app.emit("update-progress", progress);
                },
            )
        })();
        *state.running.lock().map_err(|e| e.to_string())? = None;
        *state.installed.lock().map_err(|e| e.to_string())? = Some(result?);
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub fn cancel_update(state: tauri::State<'_, Updates>) -> Result<()> {
    if let Some(stop) = state.running.lock().map_err(|e| e.to_string())?.as_ref() {
        stop.store(true, Ordering::SeqCst);
    }
    Ok(())
}
/// Quits, and opens the version that was installed.
#[tauri::command]
pub fn reopen_updated(app: tauri::AppHandle, state: tauri::State<'_, Updates>) -> Result<()> {
    match state.installed.lock().map_err(|e| e.to_string())?.as_mut() {
        Some(installed) => installed.reopen = true,
        None => return Err("No update has been installed.".into()),
    }
    app.exit(0);
    Ok(())
}
/// Called as the app ends: removes the old copy once nothing runs from it any more.
pub fn finish(app: &tauri::AppHandle) {
    let state = app.state::<Updates>();
    if let Ok(Some(stop)) = state.running.lock().as_deref() {
        stop.store(true, Ordering::SeqCst);
    }
    let installed = state.installed.lock().ok().and_then(|mut i| i.take());
    if let Some(installed) = installed {
        let _ = after(std::process::id(), &installed);
    }
}
fn after(process: u32, installed: &Installed) -> std::io::Result<std::process::Child> {
    Command::new("/bin/sh")
        .args([
            "-c",
            r#"while kill -0 "$1" 2>/dev/null; do sleep 0.1; done
rm -rf "$2"
if [ "$3" = true ]; then exec /usr/bin/open "$4"; fi"#,
            "localtex-update",
        ])
        .arg(process.to_string())
        .arg(&installed.old)
        .arg(installed.reopen.to_string())
        .arg(&installed.app)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
}
/// Removes what an update left behind if the app was forced to quit right after it.
pub fn tidy() {
    let Some(entries) = location().ok().and_then(|app| fs::read_dir(app.parent()?).ok()) else {
        return;
    };
    for entry in entries.flatten() {
        let ours = entry.file_name().as_bytes().starts_with(STAGE.as_bytes());
        if ours && entry.file_type().is_ok_and(|kind| kind.is_dir()) {
            let _ = fs::remove_dir_all(entry.path());
        }
    }
}

fn numbers(version: &str) -> Result<[u32; 3]> {
    let parts: Vec<u32> = version.split('.').map_while(|part| part.parse().ok()).collect();
    match <[u32; 3]>::try_from(parts) {
        // Written back, so that nothing but digits and dots gets into an address.
        Ok([a, b, c]) if format!("{a}.{b}.{c}") == version => Ok([a, b, c]),
        _ => Err("The new version's number makes no sense.".into()),
    }
}
/// The app bundle this process runs from.
fn location() -> Result<PathBuf> {
    let program = std::env::current_exe().map_err(|e| e.to_string())?;
    program
        .ancestors()
        .nth(3)
        .filter(|app| app.extension() == Some(OsStr::new("app")))
        .map(Path::to_path_buf)
        .ok_or_else(|| "This copy of localTEX is not an installed app.".into())
}
fn install(
    source: &Source,
    identifier: &str,
    version: &str,
    app: &Path,
    stop: &AtomicBool,
    progress: &mut dyn FnMut(Progress),
) -> Result<Installed> {
    let folder = app.parent().ok_or("localTEX has no folder.")?;
    // An app opened from its disk image, or before it was moved out of Downloads, is read-only.
    let stage = tempfile::Builder::new().prefix(STAGE).tempdir_in(folder).map_err(|_| {
        "localTEX can't replace itself where it is. Drag it to Applications, or download the new version from its page."
    })?;
    let downloads = tempfile::tempdir().map_err(|e| e.to_string())?;
    let name = format!("localTEX_{version}_aarch64.dmg");
    let address = format!("{}/v{version}/{name}", source.releases);
    let image = downloads.path().join(&name);
    let signature = downloads.path().join("signature");
    download(source, &format!("{address}.sig"), &signature, stop, &mut |_| ())?;
    download(source, &address, &image, stop, progress)?;
    let read = |path: &Path| fs::read(path).map_err(|e| e.to_string());
    if !signed(&read(&image)?, &read(&signature)?, &source.key) {
        return Err("The download isn't signed by localTEX's author, so it was not installed.".into());
    }

    let new = stage.path().join(app.file_name().ok_or("localTEX has no name.")?);
    {
        let mounted = Mounted::new(&image, downloads.path().join("image"))?;
        run("/usr/bin/ditto", &[mounted.0.join("localTEX.app").as_os_str(), new.as_os_str()])?;
    }
    run(
        "/usr/bin/codesign",
        &["--verify", "--deep", "--strict"].map(OsStr::new).into_iter().chain([new.as_os_str()]).collect::<Vec<_>>(),
    )?;
    for (key, expected) in [("CFBundleIdentifier", identifier), ("CFBundleShortVersionString", version)] {
        let info = new.join("Contents/Info.plist");
        let found = run(
            "/usr/bin/plutil",
            &[OsStr::new("-extract"), OsStr::new(key), OsStr::new("raw"), info.as_os_str()],
        )?;
        if found.trim() != expected {
            return Err("The download holds a different app or version, so it was not installed.".into());
        }
    }
    if stop.load(Ordering::SeqCst) {
        return Err(CANCELLED.into());
    }
    swap(&new, app)?;
    Ok(Installed {
        version: version.into(),
        app: app.into(),
        old: stage.keep(),
        reopen: false,
    })
}
/// Makes two apps change places, with no moment in between when either is missing.
fn swap(new: &Path, app: &Path) -> Result<()> {
    let path = |p: &Path| CString::new(p.as_os_str().as_bytes()).map_err(|e| e.to_string());
    let (a, b) = (path(new)?, path(app)?);
    // SAFETY: two C strings that outlive the call.
    if unsafe { libc::renamex_np(a.as_ptr(), b.as_ptr(), libc::RENAME_SWAP) } == 0 {
        return Ok(());
    }
    let error = std::io::Error::last_os_error();
    if error.raw_os_error() != Some(libc::ENOTSUP) {
        return Err(format!("macOS didn't let localTEX replace itself: {error}"));
    }
    // Disks that aren't APFS can't swap. The old app goes back if the new one can't move in.
    let old = new.with_extension("old");
    fs::rename(app, &old).map_err(|e| e.to_string())?;
    fs::rename(new, app).map_err(|e| {
        let _ = fs::rename(&old, app);
        e.to_string()
    })
}
fn download(
    source: &Source,
    address: &str,
    file: &Path,
    stop: &AtomicBool,
    progress: &mut dyn FnMut(Progress),
) -> Result<()> {
    let headers = file.with_extension("headers");
    let mut curl = Command::new("/usr/bin/curl")
        // First, so that the user's own curl settings don't apply.
        .arg("--disable")
        .args(["--fail", "--silent", "--location", "--proto", source.protocols])
        .args(["--connect-timeout", "20", "--speed-limit", "500", "--speed-time", "60"])
        .args(["--max-filesize", "500M", "--dump-header"])
        .arg(&headers)
        .arg("--output")
        .arg(file)
        .arg(address)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    let status = loop {
        if stop.load(Ordering::SeqCst) {
            let _ = curl.kill();
            let _ = curl.wait();
            return Err(CANCELLED.into());
        }
        let status = curl.try_wait().map_err(|e| e.to_string())?;
        let total = fs::read_to_string(&headers).map_or(0, |headers| length(&headers));
        if total > 0 {
            let done = fs::metadata(file).map_or(0, |file| file.len());
            progress(Progress { done, total });
        }
        match status {
            Some(status) => break status,
            None => std::thread::sleep(Duration::from_millis(100)),
        }
    };
    match status.code() {
        Some(0) => Ok(()),
        Some(22) => Err("The new version isn't on GitHub yet. Try again in a few minutes.".into()),
        _ => Err("The download stopped. Check your connection and try again.".into()),
    }
}
/// The size the last answer announced. Those before it redirect, and have no content.
fn length(headers: &str) -> u64 {
    let last = headers.rfind("HTTP/").map_or("", |start| &headers[start..]);
    last.lines()
        .filter_map(|line| line.split_once(':'))
        .find(|(name, _)| name.eq_ignore_ascii_case("content-length"))
        .and_then(|(_, size)| size.trim().parse().ok())
        .unwrap_or(0)
}
struct Mounted(PathBuf);
impl Mounted {
    fn new(image: &Path, at: PathBuf) -> Result<Self> {
        let options = ["attach", "-nobrowse", "-readonly", "-noautoopen", "-mountpoint"];
        let mut arguments: Vec<&OsStr> = options.map(OsStr::new).into();
        arguments.extend([at.as_os_str(), image.as_os_str()]);
        run("/usr/bin/hdiutil", &arguments)?;
        Ok(Self(at))
    }
}
impl Drop for Mounted {
    fn drop(&mut self) {
        // Something may still be looking at the new disk, such as Spotlight.
        let _ = run("/usr/bin/hdiutil", &["detach".as_ref(), "-force".as_ref(), self.0.as_os_str()]);
    }
}
fn run(tool: &str, arguments: &[&OsStr]) -> Result<String> {
    let output = Command::new(tool)
        .args(arguments)
        .stdin(Stdio::null())
        .output()
        .map_err(|e| e.to_string())?;
    if !output.status.success() {
        let reason = String::from_utf8_lossy(&output.stderr);
        return Err(format!("The new version could not be unpacked. {}", reason.trim()));
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

#[link(name = "Security", kind = "framework")]
unsafe extern "C" {
    static kSecAttrKeyType: CFStringRef;
    static kSecAttrKeyTypeECSECPrimeRandom: CFStringRef;
    static kSecAttrKeyClass: CFStringRef;
    static kSecAttrKeyClassPublic: CFStringRef;
    static kSecKeyAlgorithmECDSASignatureMessageX962SHA256: CFStringRef;
    fn SecKeyCreateWithData(
        key: CFDataRef,
        attributes: CFDictionaryRef,
        error: *mut *const c_void,
    ) -> *const c_void;
    fn SecKeyVerifySignature(
        key: *const c_void,
        algorithm: CFStringRef,
        data: CFDataRef,
        signature: CFDataRef,
        error: *mut *const c_void,
    ) -> u8;
}
/// Whether `data` was signed with the private half of `key` (P-256, over its SHA-256 hash).
fn signed(data: &[u8], signature: &[u8], key: &[u8]) -> bool {
    let [key, data, signature] = [key, data, signature].map(CFData::from_buffer);
    // SAFETY: constants of the framework, and objects that live until the end of the call. A
    // null error pointer means the reason isn't wanted. The key is released once, by hand.
    unsafe {
        let text = |constant| CFString::wrap_under_get_rule(constant);
        let attributes = CFDictionary::from_CFType_pairs(&[
            (text(kSecAttrKeyType), text(kSecAttrKeyTypeECSECPrimeRandom)),
            (text(kSecAttrKeyClass), text(kSecAttrKeyClassPublic)),
        ]);
        let key = SecKeyCreateWithData(
            key.as_concrete_TypeRef(),
            attributes.as_concrete_TypeRef(),
            std::ptr::null_mut(),
        );
        if key.is_null() {
            return false;
        }
        let valid = SecKeyVerifySignature(
            key,
            kSecKeyAlgorithmECDSASignatureMessageX962SHA256,
            data.as_concrete_TypeRef(),
            signature.as_concrete_TypeRef(),
            std::ptr::null_mut(),
        );
        core_foundation::base::CFRelease(key);
        valid == 1
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "app.localtex.test";
    /// A signed app that is only a script, which says its version.
    fn app(folder: &Path, version: &str) -> PathBuf {
        let app = folder.join("localTEX.app");
        fs::create_dir_all(app.join("Contents/MacOS")).unwrap();
        let info = format!(
            r#"<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>{ID}</string>
<key>CFBundleExecutable</key><string>localtex</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>{version}</string></dict></plist>"#
        );
        fs::write(app.join("Contents/Info.plist"), info).unwrap();
        fs::write(app.join("Contents/MacOS/localtex"), format!("#!/bin/sh\necho {version}\n")).unwrap();
        run("/bin/chmod", &["+x".as_ref(), app.join("Contents/MacOS/localtex").as_os_str()]).unwrap();
        run("/usr/bin/codesign", &["-s".as_ref(), "-".as_ref(), app.as_os_str()]).unwrap();
        app
    }
    fn says(app: &Path) -> String {
        run(app.join("Contents/MacOS/localtex").to_str().unwrap(), &[]).unwrap().trim().into()
    }
    fn script(key: &Path, argument: &OsStr) -> String {
        let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/sign-update.sh");
        let output = Command::new(script)
            .arg(argument)
            .env("LOCALTEX_UPDATE_KEY", key)
            .output()
            .unwrap();
        assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
        String::from_utf8(output.stdout).unwrap().trim().into()
    }
    /// Where a release's disk image goes, in a folder in place of GitHub.
    fn release(folder: &Path, version: &str) -> PathBuf {
        let release = folder.join(format!("v{version}"));
        fs::create_dir(&release).unwrap();
        release.join(format!("localTEX_{version}_aarch64.dmg"))
    }
    /// Publishes an app of version `holds` as the release `version`.
    fn publish(folder: &Path, version: &str, holds: &str, key: &Path) {
        let contents = folder.join(format!("contents-{version}"));
        app(&contents, holds);
        let image = release(folder, version);
        let mut arguments: Vec<&OsStr> = ["create", "-quiet", "-fs", "HFS+", "-volname", "localTEX test", "-srcfolder"]
            .map(OsStr::new)
            .into();
        arguments.extend([contents.as_os_str(), image.as_os_str()]);
        run("/usr/bin/hdiutil", &arguments).unwrap();
        script(key, image.as_os_str());
    }

    #[test]
    fn an_update_takes_the_apps_place_only_if_its_author_signed_it() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path();
        let key = root.join("key");
        let source = Source {
            releases: format!("file://{}", root.display()),
            key: bytes(&script(&key, "create".as_ref())),
            protocols: "=file",
        };
        let home = root.join("Applications");
        let current = app(&home, "1.0.0");
        let go = AtomicBool::new(false);
        let install = |version: &str| install(&source, ID, version, &current, &go, &mut |_| ());
        let only_the_app = || fs::read_dir(&home).unwrap().count() == 1;

        // Changed after it was signed, and signed by someone else. Neither is ever opened.
        let changed = release(root, "2.0.0");
        fs::write(&changed, "an image").unwrap();
        script(&key, changed.as_os_str());
        fs::write(&changed, "an imagE").unwrap();
        let other = root.join("other-key");
        script(&other, "create".as_ref());
        let foreign = release(root, "2.1.0");
        fs::write(&foreign, "an image").unwrap();
        script(&other, foreign.as_os_str());
        // An older version offered as a newer one, and a real update. 2.3.0 isn't there.
        std::thread::scope(|both| {
            both.spawn(|| publish(root, "2.2.0", "0.9.0", &key));
            both.spawn(|| publish(root, "3.0.0", "3.0.0", &key));
        });
        for (version, reason) in [
            ("2.0.0", "isn't signed"),
            ("2.1.0", "isn't signed"),
            ("2.2.0", "different app or version"),
            ("2.3.0", "download"),
        ] {
            let error = install(version).err().unwrap();
            assert!(error.contains(reason), "{version}: {error}");
            assert_eq!(says(&current), "1.0.0");
            assert!(only_the_app(), "{version} left something behind");
        }

        let installed = install("3.0.0").unwrap();
        assert_eq!(says(&current), "3.0.0");
        // The old one stays until the process that runs from it has ended.
        assert_eq!(says(&installed.old.join("localTEX.app")), "1.0.0");
        let mut running = Command::new("/bin/sleep").arg("0.5").spawn().unwrap();
        let mut helper = after(running.id(), &installed).unwrap();
        std::thread::sleep(Duration::from_millis(200));
        assert!(installed.old.exists());
        running.wait().unwrap();
        helper.wait().unwrap();
        assert!(only_the_app());
        assert_eq!(says(&current), "3.0.0");
    }
    #[test]
    fn a_cancelled_update_changes_nothing() {
        let folder = tempfile::tempdir().unwrap();
        let current = app(&folder.path().join("Applications"), "1.0.0");
        let source = Source { releases: "file:///nowhere".into(), key: vec![], protocols: "=file" };
        let result = install(&source, ID, "2.0.0", &current, &AtomicBool::new(true), &mut |_| ());
        assert_eq!(result.err().unwrap(), CANCELLED);
        assert_eq!(fs::read_dir(current.parent().unwrap()).unwrap().count(), 1);
    }
    #[test]
    fn an_app_that_cannot_be_replaced_says_what_to_do() {
        use std::os::unix::fs::PermissionsExt;
        let folder = tempfile::tempdir().unwrap();
        let mode = |mode| fs::set_permissions(folder.path(), fs::Permissions::from_mode(mode)).unwrap();
        let source = Source { releases: "file:///nowhere".into(), key: vec![], protocols: "=file" };
        mode(0o555);
        let app = folder.path().join("localTEX.app");
        let result = install(&source, ID, "2.0.0", &app, &AtomicBool::new(false), &mut |_| ());
        mode(0o755);
        assert!(result.err().unwrap().contains("Drag it to Applications"));
    }
    #[test]
    fn versions_sizes_and_the_key_are_read_correctly() {
        assert!(numbers("0.10.0").unwrap() > numbers("0.9.12").unwrap());
        for bad in ["", "1.2", "1.2.3.4", "1.2.x", "1.2.3/../..", "+1.2.3", "01.2.3"] {
            assert!(numbers(bad).is_err(), "{bad}");
        }
        let redirect = "HTTP/2 302\r\ncontent-length: 0\r\n\r\nHTTP/2 200\r\nContent-Length: 42\r\n\r\n";
        assert_eq!(length(redirect), 42);
        assert_eq!(length("HTTP/2 200\r\n\r\n"), 0);
        // An uncompressed point, as SecKeyCreateWithData expects.
        let key = bytes(KEY);
        assert_eq!((key.len(), key[0]), (65, 4));
    }
}
