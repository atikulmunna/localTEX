# localTEX

<p>
  <a href="https://github.com/atikulmunna/localTEX/releases/download/v0.4.0/localTEX_0.4.0_x64-setup.exe"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/download-windows-dark.svg"><img src="docs/download-windows.svg" width="206" height="56" alt="Download for Windows, version 0.4.0"></picture></a>
  &nbsp;
  <a href="https://github.com/atikulmunna/localTEX/releases/download/v0.3.2/localTEX_0.3.2_aarch64.dmg"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/download-mac-dark.svg"><img src="docs/download-mac.svg" width="172" height="56" alt="Download for Mac, version 0.3.2"></picture></a>
</p>

Windows 10 and 11, 64-bit · macOS 26 or later on Apple silicon. You also need LaTeX itself: see the steps for [Windows](#install-on-windows) or [Mac](#install-on-a-mac).

A LaTeX editor for Windows and Mac that runs entirely on your own computer. Write on the left, see the PDF on the right, and keep your work in ordinary folders that any other LaTeX editor can open.

![Four views of localTEX on a Mac: the home screen with every project, a paper beside its compiled PDF, citation suggestions while writing, and the light appearance](docs/localtex-workspace.png)

- **Overleaf-style writing:** a formatting toolbar, live PDF preview, spell check, word count, and jumping between source and PDF.
- **No account and no cloud.** Your files never leave your computer. localTEX only goes online to download LaTeX packages and to look for new versions of itself.
- **Packages handled for you.** When a document uses a package you don't have, localTEX downloads it before compiling.
- **Version history:** every project keeps its earlier versions, to compare and restore.
- **Works with your existing projects** from Overleaf, TeXstudio, TeXworks or VS Code.

## Install on a Mac

localTEX runs on Macs with Apple silicon and macOS 26 or later. The window, toolbar, sidebar and menus are the system's own, so they follow your appearance and Liquid Glass settings.

1. Install a LaTeX system: [MacTeX](https://tug.org/mactex/), which has every package, or [TinyTeX](https://yihui.org/tinytex/), which is small. Perl is already part of macOS.
2. [Download localTEX for Mac](https://github.com/atikulmunna/localTEX/releases/download/v0.3.2/localTEX_0.3.2_aarch64.dmg), open the disk image and drag **localTEX** to Applications. The app isn't notarized by Apple yet, so macOS blocks it at first: try to open it once, then choose **Open Anyway** in **System Settings → Privacy & Security**.
3. The first launch checks LaTeX and installs the common packages it lacks. With a new TinyTeX that takes a few seconds on a normal connection. Two large packages follow in the background while you write, about 135 MB together: the tool behind `biblatex` bibliographies, and extra fonts. A document that needs the bibliography tool waits for it, and the status bar shows how much has arrived. This works with TinyTeX, or any TeX Live in a folder you can write to. MacTeX belongs to the administrator, so add packages to it with **TeX Live Utility**.

If localTEX can't find LaTeX, set its folder in **Settings → LaTeX → LaTeX folder** (for MacTeX, `/Library/TeX/texbin`).

The rest of this guide is written for Windows. On a Mac:

- Use **⌘** wherever it says Ctrl. The exceptions are redo (⇧⌘Z), fold and unfold (⌥⌘[ and ⌥⌘]) and select a column (⌥-drag). ⌃⌘S also shows or hides the sidebar, ⌘. stops a compile, and every command is in the menu bar.
- **Import ZIP** also asks which folder to put the project in (version 0.3.2).
- **Share** in the toolbar, or **File → Share…**, saves your work, packs the project into a ZIP file and opens the share menu (AirDrop, Mail, Messages and so on). The ZIP holds the files you see in the sidebar, without build output or hidden folders.
- The house button in the toolbar goes to the home screen, and the **History** button next to Share opens the version history.
- **Compiling is faster with pdfLaTeX.** Loading a document's packages often takes longer than typesetting it, so localTEX saves them after the first build and starts the next previews from there until you change the preamble. Exported PDFs are always built in full.
- **New versions** install themselves: click **Install** in the notice, and localTEX updates and reopens your project. **localTEX → Check for Updates…** asks right away.
- Deleted files go to the Trash, spell check uses your Mac's dictionaries, and **Settings → Appearance** can follow the system.

## Install on Windows

You need three things, installed in this order:

| | What | Why |
| --- | --- | --- |
| 1 | [MiKTeX](https://miktex.org/download) | The LaTeX system that actually builds your PDF. |
| 2 | [Strawberry Perl](https://strawberryperl.com/) | latexmk, the tool that runs LaTeX for you, needs Perl, and MiKTeX doesn't include it. |
| 3 | localTEX | The editor. |

localTEX runs on Windows 10 and 11 (64-bit). You'll need an internet connection the first time you open it.

### Step 1: Install MiKTeX

1. Download the installer from [miktex.org/download](https://miktex.org/download) and run it.
2. The default choices are fine, including "Install missing packages on-the-fly" (localTEX manages package downloads itself, whatever you pick there).
3. When it finishes, open **MiKTeX Console** from the Start menu once. If it offers to finish setup or check for updates, let it.

### Step 2: Install Strawberry Perl

1. Download the 64-bit installer (`.msi`) from [strawberryperl.com](https://strawberryperl.com/) and run it.
2. Keep the default options.

### Step 3: Install localTEX

1. [Download localTEX for Windows](https://github.com/atikulmunna/localTEX/releases/download/v0.4.0/localTEX_0.4.0_x64-setup.exe) and run the installer.
2. Windows may show **"Windows protected your PC"**, because the installer isn't digitally signed yet. Click **More info**, then **Run anyway**.
3. localTEX installs for your Windows account only, so it doesn't need administrator rights. It adds a Start menu entry and a desktop shortcut.

The installer also takes care of Microsoft Edge WebView2, which draws localTEX's window. It's already part of Windows 11; on Windows 10 the installer downloads it if it's missing.

### Step 4: First launch

The first time localTEX opens, a **LaTeX setup** window checks that MiKTeX and Perl work, then downloads about 27 commonly used LaTeX packages (amsmath, graphicx, hyperref, TikZ, biblatex and others). On a fresh MiKTeX this takes a few minutes. You can close the window and start writing while it runs in the background; a compile you start meanwhile waits for it to finish.

localTEX remembers when setup has succeeded and skips it on later launches. To run it again, for example after reinstalling MiKTeX, use **Settings → LaTeX → Run setup again**.

### Using TeX Live instead of MiKTeX

TeX Live works too, and it includes its own Perl, so you can skip Step 2. TeX Live doesn't download packages on demand, so add missing ones with TeX Live Manager (or install the full scheme).

### If something goes wrong

| What you see | What to do |
| --- | --- |
| Setup says a program was not found | MiKTeX isn't installed, or it was installed while localTEX was open. Close localTEX and open it again. If MiKTeX is in an unusual place, set its `bin` folder in **Settings → LaTeX → LaTeX folder** (normally `C:\Users\<you>\AppData\Local\Programs\MiKTeX\miktex\bin\x64`). |
| Setup asks for Perl | Install Strawberry Perl (Step 2), then close and reopen localTEX. |
| MiKTeX says its setup is unfinished | Open **MiKTeX Console** once and let it finish. |
| A package fails to download | Check your internet connection, then compile again. The Problems panel names the missing file and offers **Install and compile**. |
| Compile asks you to choose the main document | Your project has several files that start with `\documentclass`. Pick the one that is your paper; localTEX remembers it. |
| Nothing else helps | **Settings → LaTeX** has **Save and check tools** and **Test compilation**, which show exactly which part isn't working. |

## Getting started

### Start a new project

On the home screen, click **New project**, pick **Research article** or **Thesis**, choose a name and where to save it. localTEX creates the folder with a ready-to-compile `main.tex`.

### Open an existing project

Click **Open folder** and choose the folder that contains your `.tex` files.

**From Overleaf:** in your Overleaf project, open **Menu → Download → Source**. In localTEX, click **Import ZIP** on the home screen and choose the downloaded file. There is no need to unpack it first: the project becomes a new folder next to the ZIP file. You can also drop a ZIP file or a project folder on the home screen. localTEX detects the main document and the right engine (XeLaTeX for documents that load `fontspec`, for example).

### Find your projects again

The home screen lists every project you have opened, the latest first. Click **Last opened**, **Last modified** or **Title** to sort, or search by name. Removing a project from the list doesn't touch its files. The **lτ** button at the top left brings you back here.

### Send a project to someone

**Save as ZIP** in the top bar saves your work and packs the project into a ZIP file, to send or to upload to Overleaf. It holds the files you see in the sidebar, without build output or hidden folders.

### Go back to an earlier version

Click **All changes saved** in the status bar to open the version history. localTEX keeps a version of the project's text files when you open it and as you save, at most one every five minutes. Pick a version to see what changed, word by word, or everything that has changed since then. Give the important ones a name, and restore one file or all of them; the files as they were are kept as a version too, so a restore can be undone. Versions stay in the project's hidden `.localtex` folder. They thin out after a day, except the ones you named, and images aren't included.

### Compile and view the PDF

Click **Compile** (or press **Ctrl+Enter**). The PDF appears on the right and scrolls continuously through every page. With **Auto** on (the default), localTEX also compiles a project each time you open it and when another program changes its files, and saves and recompiles about a second after you stop typing. The switch is called **Auto** in the top bar; on a Mac it is the button with two round arrows, purple while it is on.

- **Which file is compiled:** localTEX finds the file with `\documentclass`. If a project has several (an Elsevier template's `highlights.tex`, for example), it uses `main.tex`, and asks you only if it still can't tell. You can change it any time in **Settings → Project → Root document**, or with a `% !TeX root = main.tex` comment at the top of a file.
- **Errors** show up in the editor next to the line and in the **Problems** panel below, errors first. As in Overleaf, an error LaTeX can recover from (a character it can't print, for example) doesn't cost you the PDF: you get the PDF, and the status bar says how many errors to fix. An error in a bibliography entry says so and quotes the entry. If a build fails outright, the last good PDF stays visible, marked as a previous build.
- **Figures** can be PNG, JPG or PDF, and EPS figures (common in IEEE and Elsevier templates) are converted automatically when you compile with pdfLaTeX. If figures appear as empty boxes with their file names, the document is using the `draft` option. localTEX notices this and says so above the PDF; **Show figures** changes `draft` to `final` and compiles again (Ctrl+Z undoes it), and the note can be closed if you want draft mode.
- **Missing packages** are downloaded before compiling. The status bar shows **Getting packages…** while that happens, and on a Mac how much has arrived.
- **Fast previews.** After the first compile, localTEX reruns only what changed, usually a single LaTeX pass. While you edit, the preview PDF is compressed lightly, which makes compiling several times faster in documents with large images (the preview file is larger as a result).
- **Export PDF** (above the preview) compiles once more with normal compression, then saves that PDF wherever you like, so the file you share is as small as usual. The working PDF lives in the project's hidden `.localtex` folder.

## Writing

- **Formatting toolbar.** Select text and click: bold, italic, section headings, bulleted and numbered lists, indent, links, math, cross-references and citations (which list your labels and bibliography keys), and ready-made figure and table blocks. Press **Tab** to move between the parts of a figure or table to fill in. Tools that don't fit move into a **More** menu.
- **Spell check** underlines misspelled words in your text but not in commands, math or labels. Right-click a word for suggestions or to add it to your dictionary. It uses the languages installed in Windows (**Windows Settings → Time & language → Language & region**); choose one in **Settings → Spelling language**.
- **Jump between source and PDF.** The arrows on the line between the two show the same place on the other side. **→**, or **Ctrl+Shift+L**, finds the word at the cursor in the PDF. **←** goes from the PDF to the source, starting at the place you last clicked or else at the lines you are reading. Double-clicking the PDF does the same. The place lights up for a moment.
- **Word count** in the status bar counts your document's words, including files you `\input` or `\include`, and leaves out commands, math and comments.
- **Navigate long documents** with the **Outline** tab in the sidebar, fold sections and environments from the left margin, and search every file with the **Search** tab.
- **Write** and **Review** (top bar, or **Ctrl+J**) switch between a distraction-free editor and the editor beside the PDF.
- **Paper** and **Graphite** themes: **Settings → Appearance**.

### Files

The sidebar's **Files** tab shows your project's folders. Create files and folders, rename or move them, and delete them (they go to the Recycle Bin). Add images and other files with the upload button, or drag them in from File Explorer; a copy never overwrites an existing file (a second `plot.png` becomes `plot (2).png`). Click an image or PDF to preview it.

Your work is saved with **Ctrl+S**, and Auto compile saves too. If localTEX closes unexpectedly, it offers to restore unsaved changes the next time you open the project. If another program changes a file you have open, localTEX reloads it, or asks first if you have unsaved edits. New figures and files that aren't open are picked up too.

## Keyboard shortcuts

| Action | Keys |
| --- | --- |
| Compile | Ctrl+Enter |
| Save all files | Ctrl+S |
| Open project | Ctrl+O |
| Command palette | Ctrl+K |
| Switch Write / Review | Ctrl+J |
| Show or hide the sidebar | Ctrl+Shift+B |
| Bold / italic | Ctrl+B / Ctrl+I |
| Comment lines | Ctrl+/ |
| Fold / unfold a section | Ctrl+Shift+[ / Ctrl+Shift+] |
| Find in the current file | Ctrl+F |
| Add a cursor | Ctrl+click |
| Select the next match | Ctrl+D |
| Select a column | Alt+drag |
| Jump from source to PDF | Ctrl+Shift+L |
| Jump from PDF to source | Double-click the PDF |

## Working alongside other editors

A localTEX project is an ordinary folder, so the same folder opens in TeXstudio, VS Code, TeXworks, or Overleaf (zip it and upload it). localTEX only adds a hidden `.localtex` folder for its settings, build output and earlier versions, which other editors ignore.

- Files keep their own line endings and encoding when saved, so they don't show every line as changed in git. Older projects saved in the Windows `latin1` / `ansinew` encoding open and save correctly; the status bar shows the encoding.
- `% !TeX root` and `% !TeX program` comments work as they do in TeXstudio and VS Code.
- Build leftovers from other editors (`.aux`, `.log`, `.synctex.gz` and similar) and converted EPS figures (`-eps-converted-to.pdf`) are hidden from the file list.
- Besides `.tex` and `.bib`, the editor opens style and class files (`.sty`, `.cls` and others), `latexmkrc`, and text formats such as `.txt`, `.md`, `.csv`, `.json` and `.yaml`.
- A project's own `latexmkrc` (custom build rules for glossaries or nomenclature, for example) is used only after you allow it in **Settings → Project**, because such a file can run any program.

## Privacy

There are no accounts, analytics, AI features or cloud compilation. Fonts and the PDF viewer are built in. localTEX connects to the internet to download LaTeX packages: during setup, and when a document needs one that isn't installed. You can turn the second one off in **Settings → LaTeX → Download missing packages automatically**; failed builds then offer **Install and compile** instead.

localTEX also reads a [small file on GitHub](docs/versions.json) once a day to see which version is the newest. Nothing about you or your documents is sent with it, and **Settings → Updates** turns it off. On Windows, the notice opens the new version's download page. On a Mac, a new version is downloaded from this project's releases only when you click **Install**, and is installed only if it was signed with the author's key.

## Limits

Source files open up to 8 MB each, and a project can hold up to 20,000 files. Renaming a file doesn't update the `\input`, `\includegraphics` or bibliography commands that refer to it. Encodings other than UTF-8 and Windows-1252 (for example Cyrillic code pages) display some characters wrongly; convert those files to UTF-8 to edit them comfortably.

## Uninstall

On a Mac, drag localTEX from Applications to the Trash. On Windows, open **Windows Settings → Apps → Installed apps**, find **localTEX**, and choose **Uninstall**. Your project folders are never removed. MiKTeX and Strawberry Perl stay installed until you uninstall them the same way.

## For developers

**Status:** the unit, interface and Rust tests pass, the real-engine tests pass with MiKTeX 26.5 for pdfLaTeX, XeLaTeX and LuaLaTeX, and first-launch setup has been run against a real MiKTeX installation. Installing, upgrading and uninstalling on a clean Windows machine hasn't been tested yet, and the installer isn't code-signed.

Every push is checked on GitHub on Windows and on a Mac, where a second job installs a new TinyTeX, runs the first-launch setup and compiles with every engine. The update notice reads `docs/versions.json`, which a test keeps in step with the download links above.

On a Mac, the unit, interface and Rust tests pass, the real-engine tests pass with TeX Live 2026 for all three engines, and compiling, stopping a build, sharing, deleting and quitting with unsaved work were checked in the real app with TinyTeX, as were first-launch setup, which installs packages with `tlmgr`, and jumping from the source to the PDF. The app isn't notarized.

### Build from source

Requirements: Windows 11 x64, Node.js 24, Rust with the MSVC toolchain, and Visual Studio C++ build tools with a Windows SDK. Compiling documents also needs MiKTeX and Perl, as above.

```powershell
npm ci
cargo fetch --manifest-path src-tauri/Cargo.toml
npm run desktop
```

`npm run dev` opens a browser preview with a labeled sample project. It doesn't compile LaTeX or access folders on disk.

On a Mac you need Node.js 24 or later, Rust, and Apple's command line tools (`xcode-select --install`). The commands are the same, and `npm run package` writes the app and a disk image to `src-tauri/target/release/bundle/`. The app icon, `src-tauri/icons/icon.icns`, is rendered from the layered `localTEX.icon` beside it, which opens in Icon Composer.

### Build the installer

```powershell
npm run package
```

The installer is written to `src-tauri/target/release/bundle/nsis/`. The first run may download the NSIS tooling and the WebView2 bootstrapper. Installers are **unsigned** unless a signing certificate is configured, so don't describe an unsigned build as a verified public release. To build only the executable, run `npm run tauri -- build --no-bundle`.

### Release a new version

Windows and Mac share the code and get separate releases, each when it has something new. They share one row of version numbers, because a tag can be used only once. Change the version under the download button (`docs/download-*.svg`), the README's links and `docs/versions.json` together; a test compares them.

The Windows installer is the one GitHub builds in the **Windows desktop checks** of the released commit. Publish it as `localTEX_VERSION_x64-setup.exe` in the release `vVERSION` before `main` names that version.

### Sign a Mac version

The app installs an update only if its disk image was signed with the key whose public half is in `src-tauri/src/update.rs`:

```sh
scripts/sign-update.sh src-tauri/target/release/bundle/dmg/localTEX_VERSION_aarch64.dmg
```

This writes a `.sig` file. Publish both files in the release `vVERSION`, under their own names, before `docs/versions.json` on `main` names that version. The private half is in `~/.localtex/update-signing.key` on the author's Mac, never in the repository. Without it, installed copies can't be updated from the app any more.

### Tests

```powershell
npm test
cargo test --manifest-path crates/localtex-core/Cargo.toml
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
npx playwright install chromium
npm run test:e2e
```

To use a browser you already have, set `PLAYWRIGHT_CHANNEL`, for example to `chrome`, and skip the Playwright download.

The browser tests drive the interface through a stand-in for the desktop backend; they don't replace testing the real app and installer.

With pdfLaTeX, XeLaTeX and LuaLaTeX installed, run the opt-in compiler tests:

```powershell
cargo test --manifest-path crates/localtex-core/Cargo.toml --test latex_integration -- --ignored --test-threads=1
```

They compile multi-file papers with a bibliography and images in a folder whose path contains spaces and Bangla characters, check SyncTeX, and confirm a broken build fails. Set `LOCALTEX_TOOL_DIRECTORY` to use a TeX folder that isn't on PATH. Run them from PowerShell, not Git Bash: Git Bash puts its own Perl first on PATH, and MiKTeX can't read the Unix-style paths it passes to latexmk. The first LuaLaTeX run builds a font cache and can take a few minutes.

To check the TeX tools, or run first-launch setup with its progress printed, without the app:

```powershell
cargo run --manifest-path crates/localtex-core/Cargo.toml --example doctor
cargo run --manifest-path crates/localtex-core/Cargo.toml --example setup
```

Both take an optional TeX folder as their first argument. Open a new terminal after installing MiKTeX or Perl so it sees the updated PATH. (The app itself reads the PATH from the registry when it starts, so reopening the app is enough.)

### How it works

- `src/`: the React interface, CodeMirror editor, PDF.js viewer, the typed bridge to the desktop backend, and the indexing and diagnostics logic.
- `crates/localtex-core/`: file safety, conflict-checked atomic writes, encodings, templates, compiler setup, package downloads, and running and stopping LaTeX on Windows and Mac. It is tested independently of the app.
- `src-tauri/`: the desktop commands, file watching, build events, recovery drafts, spell checking, and packaging. `src/mac.rs` there builds the Mac window: AppKit's sidebar glass, toolbar and menus around a transparent web view, styled by `src/mac.css`.

Builds run `latexmk` with `-norc`, so no system, user or project rc file is loaded unless the user trusts the project's own `latexmkrc`; localTEX's output folder and safety options apply either way. Engines are limited to pdfLaTeX, XeLaTeX and LuaLaTeX. latexmk runs with `-f`, so LaTeX keeps going past recoverable errors (as on Overleaf); a PDF written during the build is shown even though latexmk exits with an error, and the Problems list reads only the last LaTeX pass. Preview builds compress lightly, because recompressing large images at the strongest level dominates compile time: pdfLaTeX and LuaLaTeX get `\pdfcompresslevel=1` (LuaTeX: `\pdfvariable compresslevel=1`) through latexmk's `-pretex` and `%P`, and XeLaTeX's `xdvipdfmx` gets `-z 1`. Export builds use the engines' normal compression. Without consent, LaTeX runs in the distributions' default restricted mode (`-shell-restricted`), which allows only a fixed list of safe helpers such as the EPS-to-PDF converter. Full shell escape needs the user's consent, recorded in app data, so copying a project's configuration can't grant it on another PC.

With pdfLaTeX from TeX Live on a Mac, a clean preview build is followed by one that saves TeX's state at `\begin{document}` as a format, in `.localtex/build/format/` (`preamble.rs`). The next previews load it and skip to that line in the source, so line numbers and SyncTeX stay right. A record of every file that went into the format, with its size and time, decides whether it still holds. A fast build that ends with an error is run again in full, so a saved preamble never causes one, and preambles that a format can't carry (ones that write files or change font maps, for example) are always built in full.

With MiKTeX, missing packages are found with `findtexmf`, which only searches and never opens MiKTeX's install prompt. Each one is fetched by compiling a tiny document that loads it with MiKTeX's installer allowed, so MiKTeX resolves the right package and its dependencies. On a Mac, a TeX Live the user can write to gets its packages from `tlmgr`, which first looks up the package that provides each missing file. `biber` and `cm-super`, nearly all of the first setup's download, are left for afterwards; that download stops and starts again when a project needs something else first. On Windows, folders with non-ASCII names are compiled through their Windows short (8.3) names or an ASCII junction, because Perl and MiKTeX can't handle them otherwise; SyncTeX positions are translated back.

Each project's settings live in `.localtex/project.json` (version `1`, optional `root` and `engine`, a `shellEscape` flag, and `latexmkrc`), build output in `.localtex/build/`, and earlier versions in `.localtex/history/` (`history.rs`): one list of files per version, with equal contents stored once under their hash. App settings and recovery drafts are stored in the application data folder for `app.localtex.studio`.

References: [Tauri Windows packaging](https://v2.tauri.app/distribute/windows-installer/), [CodeMirror](https://codemirror.net/), [PDF.js](https://mozilla.github.io/pdf.js/) (pinned to 6.2.108), [latexmk](https://ctan.org/pkg/latexmk), [MiKTeX installer control](https://docs.miktex.org/manual/miktex-pdftex.html).

## License

localTEX is released under the [MIT License](LICENSE). MiKTeX, TeX Live and Strawberry Perl are separate projects with their own licenses.
