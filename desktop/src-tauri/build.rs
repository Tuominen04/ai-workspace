use std::path::Path;
use std::process::Command;

fn main() {
    // The commit the Overview shows after the version (`dto.rs`). Without git or a repository
    // it stays unset, and the version is shown alone.
    if let Some(commit) = git(&["rev-parse", "--short=7", "HEAD"]) {
        println!("cargo:rustc-env=AIW_COMMIT={commit}");
    }
    // Git appends to this log on every commit and checkout, so the commit stays current. Asked
    // from git because a worktree keeps it elsewhere.
    if let Some(log) = git(&["rev-parse", "--git-path", "logs/HEAD"])
        && Path::new(&log).exists()
    {
        println!("cargo:rerun-if-changed={log}");
    }

    tauri_build::build()
}

/// What git prints for `args`, or `None` if it cannot answer.
fn git(args: &[&str]) -> Option<String> {
    let output = Command::new("git").args(args).output().ok()?;
    let text = String::from_utf8(output.stdout).ok()?.trim().to_string();
    (output.status.success() && !text.is_empty()).then_some(text)
}
