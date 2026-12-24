//! The macOS window. AppKit draws everything around the web interface, so it is the system's
//! own Liquid Glass and follows its settings (the Liquid Glass slider, Reduce Transparency,
//! dark mode) without localTEX imitating any of it:
//!
//! - a frosted base under everything keeps the window from being see-through,
//! - a real split view on top of it, behind the web view, supplies the sidebar's glass,
//! - an `NSToolbar` holds the controls the Windows version shows in its top bar,
//! - the menu bar carries every command with its Mac shortcut.
//!
//! The interface owns all state. It sends a `Chrome` whenever something changes, and hears
//! about clicks and menu choices through one "chrome-action" event.
use localtex_core::workspace::Result;
use objc2::{
    define_class, msg_send,
    rc::Retained,
    runtime::{AnyObject, NSObject, NSObjectProtocol, ProtocolObject},
    sel, AnyThread, DefinedClass, MainThreadMarker, MainThreadOnly,
};
use objc2_app_kit::{
    NSAppearance, NSAppearanceCustomization, NSAppearanceNameAqua, NSAppearanceNameDarkAqua,
    NSAutoresizingMaskOptions, NSBezelStyle, NSBox, NSBoxType, NSButton, NSColor, NSImage,
    NSSharingServicePicker, NSSplitViewController,
    NSSplitViewItem, NSTitlebarSeparatorStyle, NSToolbar, NSToolbarDelegate, NSToolbarDisplayMode,
    NSToolbarFlexibleSpaceItemIdentifier, NSToolbarItem, NSToolbarItemGroup,
    NSToolbarItemGroupSelectionMode, NSToolbarItemIdentifier, NSToolbarItemStyle,
    NSTitlePosition, NSTrackingSeparatorToolbarItem, NSView, NSViewController,
    NSVisualEffectBlendingMode, NSVisualEffectMaterial, NSVisualEffectState, NSVisualEffectView, NSWindow, NSWindowOrderingMode,
    NSWindowTitleVisibility, NSWindowToolbarStyle,
};
use objc2_foundation::{NSArray, NSRectEdge, NSString, NSURL};
use serde::Deserialize;
use std::{
    cell::{OnceCell, RefCell},
    path::Path,
};
use tauri::{
    menu::{
        AboutMetadata, CheckMenuItem, CheckMenuItemBuilder, Menu, MenuBuilder, MenuItem,
        MenuItemBuilder, SubmenuBuilder,
    },
    AppHandle, Emitter, Manager, Wry,
};

/// What the interface shows, as far as the window around it is concerned.
#[derive(Clone, Default, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Chrome {
    /// The open project's name; none on the welcome screen.
    project: Option<String>,
    /// The file being edited, shown under the project's name.
    file: String,
    edited: bool,
    sidebar: bool,
    /// Whether the editor fills the window (Write) or sits beside the PDF (Review).
    write: bool,
    auto_compile: bool,
    building: bool,
    has_pdf: bool,
    /// LaTeX setup's progress or problem, when there is one to show.
    setup: Option<String>,
    /// "light" or "dark"; none follows the system.
    theme: Option<String>,
}

/// Matches `--sidebar` in mac.css: the web page draws the sidebar's text over this glass.
const SIDEBAR_WIDTH: f64 = 260.0;
/// How much of the frosted base is the plain window colour. The web view needs a transparent
/// window, but in Apple's apps glass rests on an opaque one: only a hint of what lies behind
/// the window should come through.
const FROST_DENSITY: f64 = 0.93;
const TOOLBAR: &[&str] = &[
    "sidebar", "home", "divider", "space", "setup", "mode", "auto", "palette", "history", "share",
    "compile",
];

struct Items {
    app: AppHandle,
    split: Retained<NSSplitViewController>,
    made: RefCell<Vec<(String, Retained<NSToolbarItem>)>>,
}
define_class!(
    // SAFETY: NSObject has no subclassing requirements, and the class has no Drop.
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = Items]
    struct ToolbarController;

    unsafe impl NSObjectProtocol for ToolbarController {}

    unsafe impl NSToolbarDelegate for ToolbarController {
        #[unsafe(method_id(toolbar:itemForItemIdentifier:willBeInsertedIntoToolbar:))]
        fn item(
            &self,
            _toolbar: &NSToolbar,
            identifier: &NSToolbarItemIdentifier,
            _inserted: bool,
        ) -> Option<Retained<NSToolbarItem>> {
            Some(self.make(&identifier.to_string()))
        }
        #[unsafe(method_id(toolbarDefaultItemIdentifiers:))]
        fn default_items(&self, _toolbar: &NSToolbar) -> Retained<NSArray<NSToolbarItemIdentifier>> {
            identifiers()
        }
        #[unsafe(method_id(toolbarAllowedItemIdentifiers:))]
        fn allowed_items(&self, _toolbar: &NSToolbar) -> Retained<NSArray<NSToolbarItemIdentifier>> {
            identifiers()
        }
    }

    impl ToolbarController {
        #[unsafe(method(perform:))]
        fn perform(&self, sender: &NSToolbarItem) {
            let identifier = sender.itemIdentifier().to_string();
            let action = match (identifier.as_str(), sender.downcast_ref::<NSToolbarItemGroup>()) {
                ("mode", Some(group)) if group.selectedIndex() == 0 => "write",
                ("mode", _) => "review",
                (other, _) => other,
            };
            act(&self.ivars().app, action);
        }
        #[unsafe(method(share:))]
        fn share(&self, _sender: &NSButton) {
            act(&self.ivars().app, "share");
        }
    }
);

fn identifiers() -> Retained<NSArray<NSToolbarItemIdentifier>> {
    let list: Vec<_> = TOOLBAR
        .iter()
        .map(|&name| match name {
            // SAFETY: an immutable string constant that AppKit exports.
            "space" => unsafe { NSToolbarFlexibleSpaceItemIdentifier }.copy_identifier(),
            _ => NSString::from_str(name),
        })
        .collect();
    NSArray::from_retained_slice(&list)
}
trait CopyIdentifier {
    fn copy_identifier(&self) -> Retained<NSString>;
}
impl CopyIdentifier for NSString {
    fn copy_identifier(&self) -> Retained<NSString> {
        NSString::from_str(&self.to_string())
    }
}
fn symbol(name: &str, description: &str) -> Option<Retained<NSImage>> {
    NSImage::imageWithSystemSymbolName_accessibilityDescription(
        &NSString::from_str(name),
        Some(&NSString::from_str(description)),
    )
}
/// localTEX's violet, the same as `--accent-fill` in mac.css.
fn accent() -> Retained<NSColor> {
    NSColor::colorWithSRGBRed_green_blue_alpha(0.427, 0.310, 0.827, 1.0)
}

impl ToolbarController {
    fn new(app: AppHandle, split: Retained<NSSplitViewController>, mtm: MainThreadMarker) -> Retained<Self> {
        let this = Self::alloc(mtm).set_ivars(Items {
            app,
            split,
            made: RefCell::default(),
        });
        // SAFETY: NSObject's init takes no arguments and returns the object.
        unsafe { msg_send![super(this), init] }
    }
    fn make(&self, name: &str) -> Retained<NSToolbarItem> {
        let mtm = self.mtm();
        let identifier = NSString::from_str(name);
        let target: &AnyObject = self.as_ref();
        // SAFETY (all targets): the actions take their sender, and AppKit doesn't retain targets;
        // this object lives as long as the window, in `WINDOW`.
        let item: Retained<NSToolbarItem> = match name {
            "divider" => Retained::into_super(
                // Keeps the title to the right of the sidebar, wherever its edge is.
                NSTrackingSeparatorToolbarItem::trackingSeparatorToolbarItemWithIdentifier_splitView_dividerIndex(
                    &identifier,
                    &self.ivars().split.splitView(),
                    0,
                ),
            ),
            "mode" => Retained::into_super(unsafe {
                NSToolbarItemGroup::groupWithItemIdentifier_titles_selectionMode_labels_target_action(
                    &identifier,
                    &NSArray::from_retained_slice(&[
                        NSString::from_str("Write"),
                        NSString::from_str("Review"),
                    ]),
                    NSToolbarItemGroupSelectionMode::SelectOne,
                    None,
                    Some(target),
                    Some(sel!(perform:)),
                    mtm,
                )
            }),
            // A button of its own, because the share menu has to point at a view.
            "share" => {
                let item = NSToolbarItem::initWithItemIdentifier(NSToolbarItem::alloc(mtm), &identifier);
                if let Some(image) = symbol("square.and.arrow.up", "Share") {
                    let button = unsafe {
                        NSButton::buttonWithImage_target_action(
                            &image,
                            Some(target),
                            Some(sel!(share:)),
                            mtm,
                        )
                    };
                    button.setBezelStyle(NSBezelStyle::Toolbar);
                    item.setView(Some(&button));
                }
                item
            }
            _ => {
                let item = NSToolbarItem::initWithItemIdentifier(NSToolbarItem::alloc(mtm), &identifier);
                item.setBordered(true);
                unsafe {
                    item.setTarget(Some(target));
                    item.setAction(Some(sel!(perform:)));
                }
                item
            }
        };
        let (label, tip) = match name {
            "sidebar" => ("Sidebar", "Show or hide the sidebar (⌃⌘S)"),
            "home" => ("Home", "Back to all projects"),
            "setup" => ("LaTeX Setup", "Show LaTeX setup"),
            "mode" => ("Layout", "Write, or review beside the PDF (⌘J)"),
            "auto" => ("Auto Compile", "Compile automatically"),
            "palette" => ("Commands", "Find a command or file (⌘K)"),
            "history" => ("History", "Earlier versions of this project"),
            "share" => ("Share", "Share the project as a ZIP file"),
            "compile" => ("Compile", "Compile (⌘↩)"),
            _ => ("", ""),
        };
        if !label.is_empty() {
            item.setLabel(&NSString::from_str(label));
            item.setToolTip(Some(&NSString::from_str(tip)));
            item.setAutovalidates(false);
        }
        match name {
            "sidebar" => {
                item.setImage(symbol("sidebar.leading", "Toggle sidebar").as_deref());
                item.setNavigational(true);
            }
            "home" => {
                item.setImage(symbol("house", "All projects").as_deref());
                item.setNavigational(true);
            }
            "auto" => {
                item.setImage(symbol("arrow.trianglehead.2.clockwise", "Compile automatically").as_deref());
                item.setBackgroundTintColor(Some(&accent()));
            }
            "palette" => item.setImage(symbol("command", "Command palette").as_deref()),
            "history" => {
                item.setImage(symbol("clock.arrow.circlepath", "Version history").as_deref())
            }
            "setup" => item.setImage(symbol("shippingbox", "LaTeX setup").as_deref()),
            "compile" => {
                item.setStyle(NSToolbarItemStyle::Prominent);
                item.setBackgroundTintColor(Some(&accent()));
            }
            _ => {}
        }
        self.ivars().made.borrow_mut().push((name.into(), item.clone()));
        item
    }
    fn each(&self, change: impl Fn(&str, &NSToolbarItem)) {
        for (name, item) in self.ivars().made.borrow().iter() {
            change(name, item);
        }
    }
}

/// Menu items whose state follows the interface.
pub struct MenuState {
    needs_project: Vec<MenuItem<Wry>>,
    stop: MenuItem<Wry>,
    pdf: Vec<MenuItem<Wry>>,
    auto: CheckMenuItem<Wry>,
    sidebar: MenuItem<Wry>,
    layout: MenuItem<Wry>,
}

struct Window {
    window: Retained<NSWindow>,
    split: Retained<NSSplitViewController>,
    sidebar: Retained<NSSplitViewItem>,
    toolbar: Retained<ToolbarController>,
    shown: RefCell<Option<Chrome>>,
    /// The open share menu; it has to outlive the call that shows it.
    picker: RefCell<Option<Retained<NSSharingServicePicker>>>,
}
thread_local! {
    /// AppKit objects belong to the main thread, and so does this.
    static WINDOW: OnceCell<Window> = const { OnceCell::new() };
}

fn act(app: &AppHandle, action: &str) {
    let _ = app.emit("chrome-action", action);
}

fn build_menu(app: &AppHandle) -> tauri::Result<(Menu<Wry>, MenuState)> {
    let plain = |id: &str, text: &str| MenuItemBuilder::with_id(id, text).build(app);
    let item = |id: &str, text: &str, keys: &str| {
        MenuItemBuilder::with_id(id, text).accelerator(keys).build(app)
    };
    let new_file = plain("new-file", "New File…")?;
    let add_files = plain("add-files", "Add Files…")?;
    let close_project = item("close-project", "Close Project", "Cmd+Shift+W")?;
    let save = item("save", "Save All", "Cmd+S")?;
    let export = item("export", "Export PDF…", "Cmd+Shift+E")?;
    let share = plain("share", "Share…")?;
    let history = plain("history", "Version History…")?;
    let find = item("find", "Find…", "Cmd+F")?;
    let search = item("search", "Find in Project…", "Cmd+Shift+F")?;
    let bold = item("bold", "Bold", "Cmd+B")?;
    let italic = item("italic", "Italic", "Cmd+I")?;
    let comment = item("comment", "Comment Lines", "Cmd+/")?;
    let layout = item("layout", "Write", "Cmd+J")?;
    let sidebar = item("sidebar", "Hide Sidebar", "Cmd+Ctrl+S")?;
    let files = item("files", "Files", "Cmd+1")?;
    let outline = item("outline", "Outline", "Cmd+2")?;
    let compile = item("compile-now", "Compile", "Cmd+Enter")?;
    let stop = item("stop", "Stop Compiling", "Cmd+.")?;
    let sync = item("sync", "Jump to PDF", "Cmd+Shift+L")?;
    let auto = CheckMenuItemBuilder::with_id("auto", "Compile Automatically")
        .checked(true)
        .build(app)?;

    let about = AboutMetadata {
        comments: Some("A local LaTeX writing studio.".into()),
        ..Default::default()
    };
    let application = SubmenuBuilder::new(app, "localTEX")
        .about(Some(about))
        .item(&plain("updates", "Check for Updates…")?)
        .separator()
        .item(&item("settings", "Settings…", "Cmd+,")?)
        .item(&plain("setup", "Set Up LaTeX…")?)
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        // Not the predefined item: that one ends the app without asking about unsaved work.
        .item(&item("quit", "Quit localTEX", "Cmd+Q")?)
        .build()?;
    let file = SubmenuBuilder::new(app, "File")
        .item(&item("new-project", "New Project…", "Cmd+N")?)
        .item(&item("open", "Open Folder…", "Cmd+O")?)
        .item(&plain("import-zip", "Import ZIP…")?)
        .separator()
        .items(&[&new_file, &add_files])
        .separator()
        .items(&[&save, &history, &export, &share])
        .separator()
        .item(&item("close-tab", "Close Tab", "Cmd+W")?)
        .item(&close_project)
        .build()?;
    let edit = SubmenuBuilder::new(app, "Edit")
        // The editor keeps its own undo history, so these go to it and not to the web view.
        .item(&item("undo", "Undo", "Cmd+Z")?)
        .item(&item("redo", "Redo", "Cmd+Shift+Z")?)
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .separator()
        .items(&[&find, &search])
        .separator()
        .items(&[&bold, &italic, &comment])
        .build()?;
    let view = SubmenuBuilder::new(app, "View")
        .item(&layout)
        .separator()
        .items(&[&sidebar, &files, &outline])
        .separator()
        .item(&item("palette", "Command Palette…", "Cmd+K")?)
        .separator()
        .fullscreen()
        .build()?;
    let document = SubmenuBuilder::new(app, "Document")
        .items(&[&compile, &stop])
        .item(&auto)
        .separator()
        .item(&sync)
        .build()?;
    let window = SubmenuBuilder::new(app, "Window")
        .minimize()
        .maximize()
        .build()?;
    let help = SubmenuBuilder::new(app, "Help")
        .item(&plain("help", "Keyboard Shortcuts")?)
        .build()?;
    let menu = MenuBuilder::new(app)
        .items(&[&application, &file, &edit, &view, &document, &window, &help])
        .build()?;
    window.set_as_windows_menu_for_nsapp()?;
    help.set_as_help_menu_for_nsapp()?;
    let state = MenuState {
        needs_project: vec![
            new_file, add_files, close_project, save, share, history, find, search, bold, italic, comment, files, outline, compile,
        ],
        stop,
        pdf: vec![export, sync],
        auto,
        sidebar,
        layout,
    };
    Ok((menu, state))
}

/// Dresses the window Tauri made: glass behind the web view, the toolbar, and the menu bar.
pub fn install(app: &AppHandle) -> std::result::Result<(), Box<dyn std::error::Error>> {
    let mtm = MainThreadMarker::new().ok_or("The window must be set up on the main thread.")?;
    let (menu, state) = build_menu(app)?;
    app.set_menu(menu)?;
    app.manage(state);
    app.on_menu_event(|app, event| match event.id().as_ref() {
        // Closing the last window quits, after offering to save.
        "quit" => {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.close();
            }
        }
        action => act(app, action),
    });

    let main = app.get_webview_window("main").ok_or("The main window is missing.")?;
    // SAFETY: Tauri returns this window's NSWindow, which outlives the setup hook.
    let window: Retained<NSWindow> =
        unsafe { Retained::retain(main.ns_window()?.cast()) }.ok_or("The window has no NSWindow.")?;
    let content = window.contentView().ok_or("The window has no content view.")?;
    let web = content.subviews().firstObject().ok_or("The window has no web view.")?;
    let fill = NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable;

    let pane = || {
        let controller = NSViewController::new(mtm);
        controller.setView(&NSView::new(mtm));
        controller
    };
    let split = NSSplitViewController::new(mtm);
    let sidebar = NSSplitViewItem::sidebarWithViewController(&pane());
    sidebar.setMinimumThickness(SIDEBAR_WIDTH);
    sidebar.setMaximumThickness(SIDEBAR_WIDTH);
    sidebar.setCanCollapseFromWindowResize(false);
    sidebar.setCollapsed(true);
    split.addSplitViewItem(&sidebar);
    split.addSplitViewItem(&NSSplitViewItem::splitViewItemWithViewController(&pane()));

    // The base: a heavy blur of what is behind the window, then most of the window's colour.
    let frost = NSVisualEffectView::new(mtm);
    frost.setMaterial(NSVisualEffectMaterial::UnderWindowBackground);
    frost.setBlendingMode(NSVisualEffectBlendingMode::BehindWindow);
    frost.setState(NSVisualEffectState::FollowsWindowActiveState);
    // A box, because its fill follows light and dark mode by itself.
    let density = NSBox::new(mtm);
    density.setBoxType(NSBoxType::Custom);
    density.setTitlePosition(NSTitlePosition::NoTitle);
    density.setBorderWidth(0.0);
    density.setFillColor(&NSColor::windowBackgroundColor());
    density.setAlphaValue(FROST_DENSITY);
    // Back to front; the web view stays on top.
    for layer in [&*frost as &NSView, &density, &split.view()] {
        layer.setFrame(content.bounds());
        layer.setAutoresizingMask(fill);
        content.addSubview_positioned_relativeTo(layer, NSWindowOrderingMode::Below, Some(&web));
    }

    let controller = ToolbarController::new(app.clone(), split.clone(), mtm);
    let toolbar =
        NSToolbar::initWithIdentifier(NSToolbar::alloc(mtm), &NSString::from_str("localTEX"));
    toolbar.setDelegate(Some(ProtocolObject::from_ref(&*controller)));
    toolbar.setDisplayMode(NSToolbarDisplayMode::IconOnly);
    toolbar.setAllowsUserCustomization(false);
    window.setToolbar(Some(&toolbar));
    window.setToolbarStyle(NSWindowToolbarStyle::Unified);
    window.setTitlebarSeparatorStyle(NSTitlebarSeparatorStyle::None);
    WINDOW.with(|cell| {
        cell.set(Window {
            window,
            split,
            sidebar,
            toolbar: controller,
            shown: RefCell::default(),
            picker: RefCell::default(),
        })
        .map_err(|_| "The window was already set up.")
    })?;
    show(app, Chrome::default());
    Ok(())
}

/// Brings the toolbar, title and menus in line with the interface. Main thread only.
fn show(app: &AppHandle, chrome: Chrome) {
    WINDOW.with(|cell| {
        let Some(parts) = cell.get() else { return };
        if parts.shown.replace(Some(chrome.clone())).as_ref() == Some(&chrome) {
            return;
        }
        let project = chrome.project.is_some();
        let window = &parts.window;
        window.setTitle(&NSString::from_str(
            chrome.project.as_deref().unwrap_or("localTEX"),
        ));
        window.setSubtitle(&NSString::from_str(&chrome.file));
        // The home screen carries its own large title.
        window.setTitleVisibility(if project {
            NSWindowTitleVisibility::Visible
        } else {
            NSWindowTitleVisibility::Hidden
        });
        // A dot in the close button, as in every Mac app with unsaved changes.
        window.setDocumentEdited(chrome.edited);
        // SAFETY: immutable string constants that AppKit exports.
        let appearance = match chrome.theme.as_deref() {
            Some("light") => NSAppearance::appearanceNamed(unsafe { NSAppearanceNameAqua }),
            Some("dark") => NSAppearance::appearanceNamed(unsafe { NSAppearanceNameDarkAqua }),
            _ => None,
        };
        window.setAppearance(appearance.as_deref());

        let open = chrome.sidebar;
        if parts.sidebar.isCollapsed() == open {
            // At once, like the page's own sidebar, so the two never drift apart.
            parts.sidebar.setCollapsed(!open);
            parts.split.splitView().layoutSubtreeIfNeeded();
        }

        parts.toolbar.each(|name, item| match name {
            "sidebar" | "home" => item.setHidden(!project),
            "setup" => {
                item.setHidden(chrome.setup.is_none());
                item.setTitle(&NSString::from_str(chrome.setup.as_deref().unwrap_or("")));
            }
            "mode" => {
                item.setHidden(!project);
                if let Some(group) = item.downcast_ref::<NSToolbarItemGroup>() {
                    group.setSelectedIndex(if chrome.write { 0 } else { 1 });
                }
            }
            "history" | "share" => item.setHidden(!project),
            "auto" => {
                item.setHidden(!project);
                // Filled while it is on; toggle groups would use the system's colour instead.
                let (style, tip) = if chrome.auto_compile {
                    (NSToolbarItemStyle::Prominent, "Auto compile is on: when a project opens, its files change or you pause typing. Click to turn it off")
                } else {
                    (NSToolbarItemStyle::Plain, "Auto compile is off. Click to turn it on")
                };
                item.setStyle(style);
                item.setToolTip(Some(&NSString::from_str(tip)));
            }
            "compile" => {
                item.setHidden(!project);
                let title = if chrome.building { "Stop" } else { "Compile" };
                item.setTitle(&NSString::from_str(title));
            }
            _ => {}
        });

        let Some(menu) = app.try_state::<MenuState>() else { return };
        for item in &menu.needs_project {
            let _ = item.set_enabled(project);
        }
        for item in &menu.pdf {
            let _ = item.set_enabled(project && chrome.has_pdf);
        }
        let _ = menu.stop.set_enabled(chrome.building);
        let _ = menu.auto.set_enabled(project);
        let _ = menu.auto.set_checked(chrome.auto_compile);
        let _ = menu.sidebar.set_enabled(project);
        let _ = menu.sidebar.set_text(if chrome.sidebar {
            "Hide Sidebar"
        } else {
            "Show Sidebar"
        });
        let _ = menu.layout.set_enabled(project);
        let _ = menu.layout.set_text(if chrome.write {
            "Review Beside the PDF"
        } else {
            "Write Without the PDF"
        });
    });
}

/// Opens the system's share menu for `file`, under the toolbar's Share button.
pub fn share(file: &Path) {
    WINDOW.with(|cell| {
        let Some(parts) = cell.get() else { return };
        let url = NSURL::fileURLWithPath(&NSString::from_str(&file.to_string_lossy()));
        let items: Retained<NSArray> =
            NSArray::from_slice(&[url.as_ref() as &AnyObject]);
        // SAFETY: a file URL is one of the items the picker accepts.
        let picker = unsafe {
            NSSharingServicePicker::initWithItems(NSSharingServicePicker::alloc(), &items)
        };
        let made = parts.toolbar.ivars().made.borrow();
        let button = made
            .iter()
            .find_map(|(name, item)| (name == "share").then(|| item.view())?);
        // In a narrow window the button can be in the toolbar's overflow menu.
        let anchor = button
            .filter(|view| view.window().is_some())
            .or_else(|| parts.window.contentView());
        if let Some(view) = anchor {
            picker.showRelativeToRect_ofView_preferredEdge(view.bounds(), &view, NSRectEdge::MinY);
        }
        parts.picker.replace(Some(picker));
    });
}

#[tauri::command]
pub fn set_chrome(app: AppHandle, chrome: Chrome) -> Result<()> {
    let handle = app.clone();
    app.run_on_main_thread(move || show(&handle, chrome))
        .map_err(|e| e.to_string())
}
