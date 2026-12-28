# Meme Cutter for Telegram

<img src="src-tauri/icons/128x128@2x.png" width="128" alt="Meme Cutter icon: a white sticker being cut from paper with a craft knife">

A desktop app that turns a meme into a Telegram sticker or pack icon. Drop an image in, take the suggested result or adjust it, and save a file that Telegram's [@stickers](https://t.me/stickers) bot accepts.

- **The right size every time**: a sticker's longest side is exactly 512 px and the file is at most 512 KB; a pack icon is 100×100 px and at most 128 KB. Saves as WebP or PNG.
- **Opens** JPEG, PNG, WebP, GIF, BMP and TIFF, by dropping, pasting or **Open…**. From an animation you pick one frame; the result is always a still image.
- **Edit**: crop, resize, move with snapping, rotate, flip, undo.
- **Remove background**, with captions kept if you like (macOS 14 or later).
- **Enhance**: enlarges small images with Apple's on-device AI (macOS 26 or later).

Everything happens on your computer: no account and no tracking. The app goes online only if macOS still has to download Apple's Enhance model, once.

## Install

Download the file for your system (version 0.1.0). Every version is on the [Releases page](https://github.com/unyin/meme-cutter-for-telegram/releases).

| System | Download |
|---|---|
| Mac with Apple silicon (M1 or later) | [Meme.Cutter_0.1.0_aarch64.dmg](https://github.com/unyin/meme-cutter-for-telegram/releases/download/v0.1.0/Meme.Cutter_0.1.0_aarch64.dmg) |
| Mac with Intel | [Meme.Cutter_0.1.0_x64.dmg](https://github.com/unyin/meme-cutter-for-telegram/releases/download/v0.1.0/Meme.Cutter_0.1.0_x64.dmg) |
| Windows | [Meme.Cutter_0.1.0_x64-setup.exe](https://github.com/unyin/meme-cutter-for-telegram/releases/download/v0.1.0/Meme.Cutter_0.1.0_x64-setup.exe) (or [.msi](https://github.com/unyin/meme-cutter-for-telegram/releases/download/v0.1.0/Meme.Cutter_0.1.0_x64_en-US.msi)) |
| Linux | [.AppImage](https://github.com/unyin/meme-cutter-for-telegram/releases/download/v0.1.0/Meme.Cutter_0.1.0_amd64.AppImage), [.deb](https://github.com/unyin/meme-cutter-for-telegram/releases/download/v0.1.0/Meme.Cutter_0.1.0_amd64.deb) or [.rpm](https://github.com/unyin/meme-cutter-for-telegram/releases/download/v0.1.0/Meme.Cutter-0.1.0-1.x86_64.rpm) |

The app is developed and tested on a Mac with Apple silicon. The other builds are made automatically and are untested.

Remove background and Enhance use Apple's on-device tools, so on Windows and Linux they are shown but switched off.

There is no paid certificate behind these builds, so your system warns you the first time you open the app.

### First open on a Mac

1. Open the `.dmg` and drag **Meme Cutter** to **Applications**.
2. Open **Meme Cutter**. macOS says that it can't check the app: click **Done**.
3. Open **System Settings › Privacy & Security**, scroll down to **Security** and click **Open Anyway** next to Meme Cutter.
4. Confirm with **Open Anyway** and your password.

macOS asks once for each version you install.

### First open on Windows

1. Run the installer.
2. If a blue SmartScreen window appears, click **More info**, then **Run anyway**.

If Smart App Control is on, Windows may block the app with no way to allow it.

### First open on Linux

- **AppImage**: make it executable (`chmod +x Meme*.AppImage`), then run it.
- **.deb**: `sudo apt install ./Meme*.deb`
- **.rpm**: `sudo dnf install ./Meme*.rpm`

## Use

1. Drop a meme on the window, paste it, or click **Open…**.
2. Choose **Sticker** or **Pack Icon** at the top. The app shows a suggested result.
3. Click **Save…** if it's right. Otherwise click **Adjust** to change it, or **Manual** to start from the untouched image.
4. Send the saved file to [@stickers](https://t.me/stickers) as a file, not as a photo.

| Keys (Ctrl instead of Cmd on Windows and Linux) | Action |
|---|---|
| Cmd+O / Cmd+V / Cmd+S | Open / paste / save |
| Cmd+Z / Shift+Cmd+Z | Undo / redo |
| Cmd+L / Cmd+R | Rotate left / right |
| Arrow keys / Shift+Arrow keys | Move the image by 1 px / 10 px |
| Enter / Esc | Apply / cancel a crop |
| Cmd+0 / Cmd+1 / Cmd+= / Cmd+− | Zoom: fit / 100% / in / out |

## Build it yourself

You need [Bun](https://bun.sh), [Rust](https://rustup.rs) and Tauri's [prerequisites](https://v2.tauri.app/start/prerequisites/) for your system (on a Mac, the Command Line Tools: `xcode-select --install`).

```sh
bun install
bun tauri dev      # run it while developing
bun run test       # all tests
bun tauri build    # make the installers, in src-tauri/target/release/bundle
```

For a release, raise `version` in `src-tauri/tauri.conf.json`, then run the **Release** workflow under **Actions** on GitHub. It puts the builds in a draft release to publish by hand. To build the same version again, delete its draft first. Once it is published, change the version in the download links under **Install**.

The Mac tools live in a small separate program. [`src-tauri/helper/CONTRACT.md`](src-tauri/helper/CONTRACT.md) describes it for anyone who wants to add them on another system.

## License

[MIT](LICENSE). The libraries used are listed in [LIBRARIES.md](LIBRARIES.md).
