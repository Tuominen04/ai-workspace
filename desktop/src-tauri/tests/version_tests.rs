//! `ai-workspace --version` prints the version and exits, without opening the window (issue #140).

use std::process::Command;

const CONFIG: &str = include_str!("../tauri.conf.json");

/// Runs the app with `arg` and no display, so a window could not open on Linux anyway.
fn output_of(arg: &str) -> (Option<i32>, String) {
    let output = Command::new(env!("CARGO_BIN_EXE_ai-workspace-desktop"))
        .arg(arg)
        .env_remove("DISPLAY")
        .env_remove("WAYLAND_DISPLAY")
        .output()
        .expect("the app should start");
    let text = String::from_utf8(output.stdout).expect("the version line should be UTF-8");
    (output.status.code(), text)
}

#[test]
fn each_version_option_prints_the_command_and_version() {
    let expected = format!("ai-workspace {}", env!("CARGO_PKG_VERSION"));
    for arg in ["--version", "-V", "-v"] {
        let (code, text) = output_of(arg);
        assert_eq!(code, Some(0), "{arg}");
        assert_eq!(text.trim_end(), expected, "{arg}");
        assert_eq!(text.lines().count(), 1, "{arg} prints one line");
    }
}

#[test]
fn the_printed_name_is_the_installed_command() {
    assert!(CONFIG.contains(r#""mainBinaryName": "ai-workspace""#));
}
