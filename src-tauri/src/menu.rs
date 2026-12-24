//! The menu bar: Tauri's default menu plus the app's own commands and the View settings (spec 5.2, 10, 11).
//! The webview owns the Recipe, so it carries out the commands; the menu only names them.

use serde::Serialize;
use tauri::menu::{AboutMetadata, CheckMenuItem, IsMenuItem, Menu, MenuEvent, MenuItem, MenuItemKind, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Manager, Wry};
use ts_rs::TS;

use crate::settings::{self, ScrollZoom, Settings, SNAP_DISTANCES};

/// Sent to the webview as the `menu` event.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum MenuCommand {
    Open,
    Save,
    Undo,
    Redo,
    RotateLeft,
    RotateRight,
    FlipHorizontal,
    FlipVertical,
    ZoomFit,
    ZoomActual,
    ZoomIn,
    ZoomOut,
}

use MenuCommand::*;

/// Edit › Paste stays the system item: it reaches the webview as a normal paste, which handles text boxes
/// and images alike. The arrow keys, Enter and Esc are not here either: a menu would take them away from
/// the text boxes.
const COMMANDS: [(MenuCommand, &str, Option<&str>); 12] = [
    (Open, "Open…", Some("CmdOrCtrl+O")),
    (Save, "Save…", Some("CmdOrCtrl+S")),
    (Undo, "Undo", Some("CmdOrCtrl+Z")),
    (Redo, "Redo", Some("CmdOrCtrl+Shift+Z")),
    (RotateLeft, "Rotate Left", Some("CmdOrCtrl+L")),
    (RotateRight, "Rotate Right", Some("CmdOrCtrl+R")),
    (FlipHorizontal, "Flip Horizontal", None),
    (FlipVertical, "Flip Vertical", None),
    (ZoomFit, "Zoom to Fit", Some("CmdOrCtrl+0")),
    (ZoomActual, "Actual Size", Some("CmdOrCtrl+1")),
    (ZoomIn, "Zoom In", Some("CmdOrCtrl+=")),
    (ZoomOut, "Zoom Out", Some("CmdOrCtrl+-")),
];

const SCROLL_ZOOMS: [(ScrollZoom, &str); 2] = [(ScrollZoom::Automatic, "Automatic"), (ScrollZoom::Manual, "Manual")];

/// The View settings' items, kept to move their check marks.
struct Choices {
    scroll_zoom: Vec<(ScrollZoom, CheckMenuItem<Wry>)>,
    snap_distance: Vec<(u32, CheckMenuItem<Wry>)>,
}

impl Choices {
    fn show(&self, settings: Settings) -> tauri::Result<()> {
        for (value, item) in &self.scroll_zoom {
            item.set_checked(*value == settings.scroll_zoom)?;
        }
        for (value, item) in &self.snap_distance {
            item.set_checked(*value == settings.snap_distance)?;
        }
        Ok(())
    }
}

fn command_item(app: &AppHandle, wanted: MenuCommand) -> tauri::Result<MenuItem<Wry>> {
    let (command, text, keys) = COMMANDS.iter().find(|(c, ..)| *c == wanted).expect("every command is in the list");
    MenuItem::with_id(app, format!("{command:?}"), text, true, *keys)
}

fn command_items(app: &AppHandle, commands: &[MenuCommand]) -> tauri::Result<Vec<MenuItem<Wry>>> {
    commands.iter().map(|c| command_item(app, *c)).collect()
}

fn as_items<T: IsMenuItem<Wry>>(items: &[T]) -> Vec<&dyn IsMenuItem<Wry>> {
    items.iter().map(|i| i as &dyn IsMenuItem<Wry>).collect()
}

/// Builds the menu bar, sets it, and shows the saved settings in it.
pub fn install(app: &AppHandle) -> tauri::Result<()> {
    let menu = Menu::default(app)?;
    let submenu = |title: &str| -> tauri::Result<Option<Submenu<Wry>>> {
        for item in menu.items()? {
            if let MenuItemKind::Submenu(s) = item
                && s.text()? == title
            {
                return Ok(Some(s));
            }
        }
        Ok(None)
    };
    let separator = || PredefinedMenuItem::separator(app);

    // The app's short name everywhere, but its full name in the About box (spec 1). In Tauri's default menu,
    // About is the first item of that submenu, which is why `remove_at(0)` takes it out.
    let info = app.package_info();
    if let Some(about_menu) = submenu(if cfg!(target_os = "macos") { &info.name } else { "Help" })? {
        about_menu.remove_at(0)?;
        let about = AboutMetadata { name: Some("Meme Cutter for Telegram".into()), version: Some(info.version.to_string()), ..Default::default() };
        about_menu.prepend(&PredefinedMenuItem::about(app, Some(&format!("About {}", info.name)), Some(about))?)?;
    }

    // Some systems' default menu has no File or View.
    let file = match submenu("File")? {
        Some(file) => file,
        None => {
            let file = Submenu::new(app, "File", true)?;
            menu.prepend(&file)?;
            file
        }
    };
    file.prepend_items(&as_items(&command_items(app, &[Open, Save])?))?;

    if let Some(edit) = submenu("Edit")? {
        // The system Undo and Redo only know text; the webview decides which of the two is meant.
        for _ in 0..2 {
            edit.remove_at(0)?;
        }
        edit.prepend_items(&as_items(&command_items(app, &[Undo, Redo])?))?;
    }

    let image = Submenu::with_items(app, "Image", true, &as_items(&command_items(app, &[RotateLeft, RotateRight, FlipHorizontal, FlipVertical])?))?;
    let after_edit = menu.items()?.iter().position(|i| matches!(i, MenuItemKind::Submenu(s) if s.text().is_ok_and(|t| t == "Edit"))).map_or(0, |i| i + 1);
    menu.insert(&image, after_edit)?;

    let view = match submenu("View")? {
        Some(view) => view,
        None => {
            let view = Submenu::new(app, "View", true)?;
            menu.insert(&view, after_edit + 1)?;
            view
        }
    };
    let choices = Choices {
        scroll_zoom: SCROLL_ZOOMS
            .iter()
            .map(|(v, text)| Ok((*v, CheckMenuItem::with_id(app, format!("scroll-zoom-{v:?}"), text, true, false, None::<&str>)?)))
            .collect::<tauri::Result<_>>()?,
        snap_distance: SNAP_DISTANCES
            .iter()
            .map(|v| Ok((*v, CheckMenuItem::with_id(app, format!("snap-distance-{v}"), format!("{v} px"), true, false, None::<&str>)?)))
            .collect::<tauri::Result<_>>()?,
    };
    let scroll_zoom = Submenu::new(app, "Scroll Zoom", true)?;
    for (_, item) in &choices.scroll_zoom {
        scroll_zoom.append(item)?;
    }
    let snap_distance = Submenu::new(app, "Snap Distance", true)?;
    for (_, item) in &choices.snap_distance {
        snap_distance.append(item)?;
    }
    view.prepend_items(&[&separator()?, &scroll_zoom, &snap_distance, &separator()?])?;
    view.prepend_items(&as_items(&command_items(app, &[ZoomFit, ZoomActual, ZoomIn, ZoomOut])?))?;

    choices.show(settings::load(app))?;
    app.manage(choices);
    app.set_menu(menu)?;
    Ok(())
}

pub fn on_event(app: &AppHandle, event: &MenuEvent) {
    let id = event.id().as_ref();
    if let Some((command, ..)) = COMMANDS.iter().find(|(c, ..)| format!("{c:?}") == id) {
        let _ = app.emit("menu", command);
        return;
    }
    let choices = app.state::<Choices>();
    let mut settings = settings::load(app);
    if let Some((value, _)) = choices.scroll_zoom.iter().find(|(_, item)| item.id() == id) {
        settings.scroll_zoom = *value;
    } else if let Some((value, _)) = choices.snap_distance.iter().find(|(_, item)| item.id() == id) {
        settings.snap_distance = *value;
    } else {
        return;
    }
    // The choice counts for this session even if it can't be saved.
    if let Err(e) = settings::save(app, settings) {
        eprintln!("could not save the settings: {e}");
    }
    // Also puts back the check mark when the active choice is clicked again.
    let _ = choices.show(settings);
    let _ = app.emit("settings", settings);
}
