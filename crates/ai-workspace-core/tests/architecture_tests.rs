//! Rules from CLAUDE.md that the compiler and clippy cannot hold on their own.

use std::fs;
use std::path::{Path, PathBuf};

fn rust_files(dir: &Path) -> Vec<PathBuf> {
    let mut files = Vec::new();
    for entry in fs::read_dir(dir).expect("source folder") {
        let path = entry.expect("source entry").path();
        if path.is_dir() {
            files.extend(rust_files(&path));
        } else if path.extension().is_some_and(|ext| ext == "rs") {
            files.push(path);
        }
    }
    files
}

/// Lines of code that reach the filesystem module; comments are not code.
fn filesystem_uses(path: &Path) -> Vec<String> {
    let source = fs::read_to_string(path).expect("source file");
    source
        .lines()
        .enumerate()
        .filter(|(_, line)| {
            let code = line.split("//").next().unwrap_or_default();
            // `fs::` also matches `std::fs::`; `fs,` and `fs}` match grouped imports.
            code.contains("fs::")
                || (code.contains("std::{") && (code.contains("fs,") || code.contains("fs}")))
                || code.contains("use std::fs")
                || code.contains("File::")
        })
        .map(|(index, line)| format!("{}:{}: {}", path.display(), index + 1, line.trim()))
        .collect()
}

#[test]
fn filesystem_access_stays_out_of_orchestration_and_front_ends() {
    let core = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut files: Vec<PathBuf> = ["engine.rs", "session.rs"]
        .iter()
        .map(|name| core.join(name))
        .collect();
    files.extend(rust_files(&core.join("runtime")));
    files.extend(rust_files(&core.join("../../ai-workspace-cli/src")));

    let found: Vec<String> = files
        .iter()
        .flat_map(|path| filesystem_uses(path))
        .collect();

    assert!(
        found.is_empty(),
        "move filesystem access into paths.rs, workspace.rs or config.rs:\n{}",
        found.join("\n")
    );
}

#[test]
fn a_filesystem_use_is_noticed() {
    let paths_rs = Path::new(env!("CARGO_MANIFEST_DIR")).join("src/paths.rs");

    assert!(!filesystem_uses(&paths_rs).is_empty());
}
