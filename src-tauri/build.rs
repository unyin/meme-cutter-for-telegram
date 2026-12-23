fn main() {
    // By the target, not the machine that builds.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        macos_helper::build();
    }
    tauri_build::build()
}

/// Compiles the Swift helper (spec 14.1), so that `tauri dev`, `cargo test` and CI all have it without a step of
/// their own. Tauri takes it from `binaries/` as a sidecar, under a name that ends in the target.
mod macos_helper {
    use std::path::Path;
    use std::process::Command;

    const SOURCE: &str = "helper/macos/sticker-helper.swift";

    pub fn build() {
        println!("cargo:rerun-if-changed={SOURCE}");
        let target = std::env::var("TARGET").unwrap();
        let sidecar = format!("binaries/sticker-helper-{target}");
        // Deleted by hand, it is built again.
        println!("cargo:rerun-if-changed={sidecar}");
        // For the tests, which run it without the app.
        println!("cargo:rustc-env=STICKER_HELPER={sidecar}");
        let out = std::env::var("OUT_DIR").unwrap();
        // Universal in every build, so that an Intel Mac's app and an Apple silicon one's hold the same helper.
        let slices = ["arm64", "x86_64"].map(|arch| {
            let slice = Path::new(&out).join(format!("sticker-helper-{arch}"));
            run(Command::new("swiftc").args(["-O", "-target", &format!("{arch}-apple-macos14"), SOURCE, "-o"]).arg(&slice));
            slice
        });
        let built = Path::new(&out).join("sticker-helper");
        run(Command::new("lipo").arg("-create").args(&slices).arg("-output").arg(&built));
        // Left alone when nothing changed, so that `tauri dev` has nothing new to pick up.
        let new = std::fs::read(&built).unwrap();
        if std::fs::read(&sidecar).ok().as_ref() != Some(&new) {
            std::fs::create_dir_all("binaries").unwrap();
            let _ = std::fs::remove_file(&sidecar);
            std::fs::copy(&built, &sidecar).unwrap();
        }
    }

    fn run(command: &mut Command) {
        let status = command.status().unwrap_or_else(|e| panic!("{command:?}: {e}. The Command Line Tools are needed: xcode-select --install"));
        assert!(status.success(), "{command:?} failed");
    }
}
