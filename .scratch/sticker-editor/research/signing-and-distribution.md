# Signing and distributing public builds

Research for ticket `05-signing-and-distributing-builds`. Checked 2026-12-19 against current docs. Each claim links to the source it came from. Where I read Tauri's source code instead of its docs, the file is named.

## TL;DR: cheapest workable setup

| OS | Free setup (recommended for v1) | What users see | Paid upgrade |
|---|---|---|---|
| macOS | Ad-hoc sign (`signingIdentity: "-"`), no notarization. Build arm64 and x86_64 `.dmg` in CI. | First launch is blocked. The user approves it once in System Settings › Privacy & Security › **Open Anyway**. | Apple Developer Program, **US$99/year**: Developer ID certificate plus notarization, so the app opens with no warning. |
| Windows | Unsigned NSIS `-setup.exe` (and `.msi`) from CI. | SmartScreen shows "Windows protected your PC" and the user clicks **More info › Run anyway**. Windows 11 Smart App Control blocks unsigned apps outright. | Free: **SignPath Foundation** (OSS only, strict conditions). Paid: Azure Artifact Signing (~US$9.99/month, individuals in **US/Canada only**) or an OV certificate (US$150–300/year). None of these removes the warning straight away. |
| Linux | AppImage + `.deb` + `.rpm`, all made by one `tauri build` on `ubuntu-22.04`. Unsigned. | No OS-level warning. AppImage needs `chmod +x`. | Optional GPG signing of AppImage/RPM (free). Flatpak/Flathub is separate, manual work. |

All three are built and attached to a draft GitHub Release by **`tauri-apps/tauri-action@v1`** from one matrix workflow. Standard GitHub-hosted runners are free for public repos.

---

## macOS

### What happens to an unsigned or ad-hoc-signed app downloaded from GitHub

- On Apple silicon, every executable must be signed before it can run, but there is "no specific identity requirement… a simple ad-hoc signature is sufficient." ([macOS Big Sur 11.0.1 Universal Apps release notes](https://developer.apple.com/documentation/macos-release-notes/macos-big-sur-11_0_1-universal-apps-release-notes))
- Tauri's GitHub pipeline guide recommends an ad-hoc identity when you have no Apple certificate, so that Apple Silicon builds downloaded from GitHub Releases aren't reported as **"damaged"**. ([Tauri: GitHub pipeline](https://v2.tauri.app/distribute/pipelines/github/))
- Ad-hoc signing is set with `"signingIdentity": "-"`. It does **not** stop macOS from requiring the user to allow the app in Privacy & Security. ([Tauri: macOS code signing](https://v2.tauri.app/distribute/sign/macos/))
- By default, Gatekeeper expects downloaded software to be "signed by the App Store or signed by a registered developer and notarized by Apple". It "requests user approval before opening downloaded software for the first time". Users "can override Gatekeeper policies to open any software unless restricted by a device management service." ([Apple Platform Security: Gatekeeper](https://support.apple.com/guide/security/gatekeeper-and-runtime-protection-sec5599b66df/web))
- Since macOS Sequoia, users can **no longer Control-click › Open** to bypass Gatekeeper for software that isn't signed correctly or notarized. They have to go to System Settings › Privacy & Security. ([Apple Developer News, 6 Aug 2024](https://developer.apple.com/news/?id=saqachfa))
- The user's steps: try to open the app, then go to System Settings › Privacy & Security, scroll down, and click **Open Anyway**. A warning appears again; clicking **Open** saves the app "as an exception to your security settings". ([Apple Support 102445](https://support.apple.com/en-us/102445))
- Apple doesn't say anything Tahoe-specific about this in what I found. The Open Anyway flow above is the current documented path.
- **Homebrew is not a way around this.** Homebrew 5.0.0 (Nov 2025) deprecated casks without code signing, said it would "disable all Homebrew/homebrew-cask casks that fail Gatekeeper checks in September 2026", and deprecated `--no-quarantine`. ([Homebrew 5.0.0](https://brew.sh/2025/11/12/homebrew-5.0.0/)) An un-notarized app can't ship as an official Homebrew cask. A self-hosted tap is still possible, but users still hit Gatekeeper.

### What notarization needs

- An Apple Developer account. Tauri: paid "(99$ per year)" or the free plan "(only for testing and development purposes)". With a free account "you will not be able to notarize your application and it will still show up as not verified." ([Tauri: macOS code signing](https://v2.tauri.app/distribute/sign/macos/))
- The Apple Developer Program costs "99 USD per membership year". Fee waivers are only for nonprofits, educational institutions and government entities, not individuals. ([Apple: What's included](https://developer.apple.com/programs/whats-included/))
- A **Developer ID Application** certificate, for shipping outside the App Store. "Only the Apple Developer `Account Holder` can create Developer ID Application certificates." Notarization is required when you use this certificate. ([Tauri: macOS code signing](https://v2.tauri.app/distribute/sign/macos/))
- Apple's notary service requires all of the following ([Apple: Notarizing macOS software before distribution](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution)):
  - code signing on **all** executables you distribute
  - a Developer ID certificate ("Don't use a Mac Distribution, ad hoc, Apple Developer, or local development certificate")
  - Hardened Runtime "for your app and command line targets"
  - a secure timestamp
  - no `com.apple.security.get-task-allow` entitlement

  `notarytool` replaced `altool` (altool uploads stopped on 1 Nov 2023). Scanning "usually takes less than an hour".
- Secure timestamps come only from `timestamp.apple.com`. Check one with `codesign -dvv` and look for a `Timestamp` value. ([Apple: Resolving common notarization issues](https://developer.apple.com/documentation/security/resolving-common-notarization-issues))
- Tauri's CI variables ([Tauri: macOS code signing](https://v2.tauri.app/distribute/sign/macos/)):
  - signing: `APPLE_CERTIFICATE` (base64 `.p12`), `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`
  - notarization, either App Store Connect API (`APPLE_API_ISSUER`, `APPLE_API_KEY`, `APPLE_API_KEY_PATH`) or Apple ID (`APPLE_ID`, `APPLE_PASSWORD` as an app-specific password, `APPLE_TEAM_ID`)
  - `--skip-stapling` is available

### How the Swift helper sidecar must be signed

- **Packaging.** The sidecar goes in `bundle.externalBin`. On disk it needs a `-$TARGET_TRIPLE` suffix (for example `binaries/sticker-helper-aarch64-apple-darwin`), and it's launched through the shell plugin's `sidecar()` with `shell:allow-execute` / `shell:allow-spawn` permissions. ([Tauri: Embedding external binaries](https://v2.tauri.app/develop/sidecar/))
- **Signing is automatic.** Tauri's bundler signs the sidecar for you. In `crates/tauri-bundler/src/bundle/macos/app.rs` (tauri `dev` branch), the copied external binaries are added to `sign_paths`. The bundler then signs them "first, per apple, signing must be done inside out", before signing the `.app`, with the same identity. That identity can be `-` (ad-hoc) or a Developer ID.
- **Hardened Runtime.** `crates/tauri-macos-sign/src/keychain.rs` runs `codesign --force -s <identity> [--options runtime] [--entitlements …]`. `hardenedRuntime` defaults to `true` ([Tauri config reference](https://v2.tauri.app/reference/config/)), so the helper gets Hardened Runtime as notarization requires.
- **Timestamp is not passed explicitly.** Tauri doesn't pass `--timestamp`. `man codesign` says that without it "a system-specific default behavior is invoked. This may result in some but not all code signatures being timestamped." If notarization ever fails on a missing timestamp, sign the helper yourself first with `codesign --options runtime --timestamp`. Either way, check both binaries with `codesign -dvv` after the first notarized build. *(My inference from the source and the man page, not a documented Tauri guarantee.)*
- **Configure the sidecar for macOS only.** Put `externalBin` in `tauri.macos.conf.json`, which is merged with JSON Merge Patch, so Windows and Linux builds don't look for a missing binary. ([Tauri: Configuration files](https://v2.tauri.app/develop/configuration-files/))
- **No extra entitlements needed (unverified).** Vision and VideoToolbox don't appear among the Hardened Runtime exception entitlements in Apple's notarization docs. I haven't confirmed this; check it when the helper first runs under Hardened Runtime.

---

## Windows

### SmartScreen and unsigned builds

- Code signing "is not required to execute your application on Windows". It is needed to avoid SmartScreen warnings on browser downloads. Windows 11 Smart App Control "blocks unknown unsigned apps even if they weren't downloaded from the browser." ([Tauri: Windows code signing](https://v2.tauri.app/distribute/sign/windows/))
- What users see when a download is **unsigned**: "Windows protected your PC". The user must choose "Run anyway", and enterprise policy can prevent this entirely. A **signed** file with no reputation still gets a warning, but it shows the verified publisher name. A self-signed certificate behaves like no signature. ([Microsoft Learn: SmartScreen reputation](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation))
- How reputation builds ([Microsoft Learn: SmartScreen reputation](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation)):
  - It comes from the publisher certificate and the file hash.
  - Unsigned files "must build reputation anew with every update".
  - It "can take several weeks and hundreds of clean installs".
  - There is no way to ask for a review for consumer endpoints.
- On Windows 11, Smart App Control "will block execution of unsigned files unless the file has a positive reputation". This is a hard block on machines where it's enabled. ([same page](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation))
- Since 2024, EV certificates no longer give instant SmartScreen reputation. ([Tauri: Windows code signing](https://v2.tauri.app/distribute/sign/windows/); [Microsoft Learn: Code signing options](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options))

### Cost of code signing ([Microsoft Learn: Code signing options](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options), updated Nov 2026)

| Option | Cost | Who can use it | SmartScreen |
|---|---|---|---|
| Microsoft Store, **MSIX** | Free (free individual developer account at storedeveloper.microsoft.com). Microsoft re-signs the package. | Worldwide | No warnings |
| Microsoft Store, MSI/EXE | You must sign with a cert from a Trusted Root CA yourself | Worldwide | No prompt during Store install |
| Azure **Artifact Signing** (formerly Trusted Signing) | ~US$9.99/month | Organizations: US, CA, EU, UK. **Individuals: US and Canada only** | Builds over time |
| OV certificate | US$150–300/year. Since June 2023 the key must be on an HSM or token. | Worldwide | Same as Artifact Signing |
| EV certificate | US$400+/year | Worldwide | Same as OV since 2024 |
| SignPath Foundation | Free for qualifying OSS | OSS projects | OV-level |
| Unsigned / self-signed | Free | — | Strong warning; Smart App Control blocks |

Notes on these options:

- **Artifact Signing eligibility.** Microsoft's own quickstart gives a longer organization country list (adds AU, NZ, JP, KR, SG, CH, NO, IL), but individuals are still US/Canada only. Individual validation:
  - uses an Azure billing account of type *Individual*
  - needs a government ID, checked through AU10TIX and Microsoft Authenticator
  - takes **1–30 business days**

  ([Microsoft Learn: Artifact Signing quickstart](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart)) Tauri signs with it through `signCommand` and `artifact-signing-cli`, using `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET` and `AZURE_TENANT_ID` as CI secrets. ([Tauri: Windows code signing](https://v2.tauri.app/distribute/sign/windows/))
- **SignPath Foundation conditions** ([SignPath Foundation terms](https://signpath.org/terms), marked draft):
  - an OSI-approved license with no commercial dual-licensing, and no proprietary components
  - the project is already released and actively maintained
  - every release is an automated build from the repo
  - MFA for all team members
  - defined Author, Reviewer and Approver roles, with manual approval of each release
  - a "Code signing policy" section on the project home page
  - a privacy policy that discloses any data transfers

  A one-person project can probably apply, but the roles and policy are paperwork. SignPath may reject at its discretion. Since the app has no network calls, the privacy section is easy.
- **Microsoft Store MSIX path.** This is the only fully free way to get no warning. But Tauri's documented Windows formats are MSI (WiX) and NSIS. Store submission is covered separately in [Tauri: Microsoft Store](https://v2.tauri.app/distribute/microsoft-store/). This is a distribution-channel decision beyond "GitHub Releases"; keep it as a v2 option.

### Installer formats

- Tauri builds `.msi` (WiX v3) and NSIS `-setup.exe`. "`.msi` installers can only be created on Windows." Cross-compiling NSIS from macOS or Linux is possible but "not tested as much", so use a Windows CI runner. ([Tauri: Windows installer](https://v2.tauri.app/distribute/windows-installer/))
- WebView2 mode `downloadBootstrapper` is the default. It adds 0 MB but needs internet at install time. WebView2 ships with Windows 10 (April 2018+) and Windows 11. ([same page](https://v2.tauri.app/distribute/windows-installer/))

---

## Linux

- **Formats Tauri can make.** Bundle `targets` can be `deb`, `rpm`, `appimage`, `pacman`, `nsis`, `msi`, `app`, `dmg` or `"all"`; the default is `"all"`. ([Tauri config reference](https://v2.tauri.app/reference/config/)) Distribution guides exist for Debian, RPM, AppImage, Flatpak, Snap and AUR. ([Tauri: Distribute](https://v2.tauri.app/distribute/))
- **`.deb`** comes straight out of `tauri build`. It declares `libwebkit2gtk-4.1-0` and `libgtk-3-0`. Build on the oldest distro you want to support; Ubuntu 22.04 or Debian 12 is suggested, because of glibc. ([Tauri: Debian](https://v2.tauri.app/distribute/debian/))
- **`.rpm`** comes straight out of `tauri build` on Linux, with Ubuntu 22.04 named as a suitable baseline. GPG signing through `TAURI_SIGNING_RPM_KEY` is optional. ([Tauri: RPM](https://v2.tauri.app/distribute/rpm/))
- **AppImage** comes straight out of `tauri build` (via `linuxdeploy`). It's self-contained and runs on many distros, but grows to 70+ MB. It can't be cross-compiled for ARM; use the free `ubuntu-22.04-arm` runners for public repos. ([Tauri: AppImage](https://v2.tauri.app/distribute/appimage/))
- **Flatpak is not produced by `tauri build`.** You write a separate `flatpak-builder` manifest that repackages the `.deb`, and Flathub publishing is a pull request to the Flathub repo plus review. ([Tauri: Flatpak](https://v2.tauri.app/distribute/flatpak/)) This is the most effort, so it goes in the v2 Parking Lot.
- **Signing is optional on Linux.** "Artifact signing is not required for your application to be deployed on Linux". AppImage GPG signing uses `SIGN=1`, `SIGN_KEY` and `APPIMAGETOOL_SIGN_PASSPHRASE`, but "AppImage does not validate the signature", so users would have to check it by hand. ([Tauri: Linux code signing](https://v2.tauri.app/distribute/sign/linux/))
- **Least effort:** ship AppImage + `.deb` + `.rpm`, unsigned, from one `ubuntu-22.04` job. All three come from the default `"all"` target with no extra config.

---

## GitHub Actions: the official three-OS workflow

Tauri's guide ([Tauri: GitHub pipeline](https://v2.tauri.app/distribute/pipelines/github/)) and the action's README ([tauri-apps/tauri-action](https://github.com/tauri-apps/tauri-action)) use **`tauri-apps/tauri-action@v1`**:

- **Matrix** (`fail-fast: false`):
  - `macos-latest` with `--target aarch64-apple-darwin`
  - `macos-latest` with `--target x86_64-apple-darwin`
  - `ubuntu-22.04`
  - optional `ubuntu-22.04-arm`, free on public repos
  - `windows-latest`
- **Linux step:** `apt-get install libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf xdg-utils`.
- **Toolchain:** `setup-node`, `dtolnay/rust-toolchain@stable` (both Apple targets on macOS), `swatinem/rust-cache`, then install the frontend dependencies.
- **Release:** `tauri-action` with `GITHUB_TOKEN` and `tagName: app-v__VERSION__`, `releaseName`, `releaseDraft: true`, `prerelease: false`, `args: ${{ matrix.args }}`. It creates the tag and a **draft** release and uploads every bundle.
- **Permissions:** the workflow needs `permissions: contents: write`. The repo's Actions settings must also allow "Read and write permissions" for the default token.

Additions this project needs:

1. **Swift helper build.** On the macOS legs, before `tauri-action`, compile the Swift helper for the leg's arch. Place it at `src-tauri/binaries/<name>-<target-triple>`, which `externalBin` needs. ([Tauri: sidecar](https://v2.tauri.app/develop/sidecar/))
2. **Ad-hoc signing.** Set `bundle.macOS.signingIdentity: "-"` in `tauri.macos.conf.json`. No secrets are needed.
3. **Paid Apple signing later (optional).** Add the `APPLE_*` secrets listed above as repo secrets and pass them as `env` to `tauri-action`. Tauri imports the cert into a temporary keychain when `APPLE_CERTIFICATE` and `APPLE_CERTIFICATE_PASSWORD` are set (`crates/tauri-bundler/src/bundle/macos/sign.rs`), and it only notarizes if notarization credentials are present.

**Cost of CI.** "The use of standard GitHub-hosted runners is free: In public repositories." Larger runners are billed. ([GitHub Docs: Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions))

---

## What the user must do by hand

**Free setup (v1):**
1. In repo Settings › Actions › General › Workflow permissions, choose **Read and write**. ([Tauri: GitHub pipeline](https://v2.tauri.app/distribute/pipelines/github/))
2. For each release, push the release trigger (a branch or `app-v*` tag), then review and **publish the draft release** on GitHub.
3. Write install notes in the README / release body:
   - **macOS:** open the app once, then System Settings › Privacy & Security › Open Anyway › Open.
   - **Windows:** SmartScreen › More info › Run anyway. Smart App Control may block it entirely.
   - **Linux:** `chmod +x` the AppImage, or install the `.deb` / `.rpm`.

**Paid macOS upgrade (no warning on macOS):**
1. Enrol in the Apple Developer Program (US$99/year, Account Holder).
2. On a Mac, create a CSR and download the **Developer ID Application** certificate, then export it as `.p12`.
3. Create an App Store Connect API key, or an app-specific password for your Apple ID.
4. Add `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY` and the notarization variables as GitHub secrets.

([Tauri: macOS code signing](https://v2.tauri.app/distribute/sign/macos/))

**Optional Windows signing:**
- **SignPath Foundation (free):** apply, add a "Code signing policy" section to the README, set up MFA and release approval.
- **Artifact Signing:** only if the user is in the US or Canada. Needs an Azure subscription, ID verification (1–30 business days) and ~US$9.99/month.
- **OV certificate:** US$150–300/year, hardware key.

In every case, warnings remain until reputation builds.

## Open points

- After the first notarized build, confirm that the Swift helper has a secure timestamp and Hardened Runtime (`codesign -dvv`). Tauri doesn't pass `--timestamp` explicitly.
- Whether to ship a universal macOS build (`universal-apple-darwin`, which needs a universal sidecar) or two per-arch DMGs. The official workflow does per-arch. Whether to ship Intel at all is a product call, not researched here.
- The Microsoft Store (MSIX) is the only free way to get no warning on Windows. That's a channel decision for later.
