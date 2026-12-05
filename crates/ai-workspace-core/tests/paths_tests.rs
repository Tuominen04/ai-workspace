//! Paths as the system writes them (spec 012, FR-005): Windows' `\\?\` prefix never reaches
//! what the app shows, stores or compares.

use ai_workspace_core::paths::{canonical, without_verbatim_prefix};
use std::path::PathBuf;

#[test]
fn the_verbatim_prefix_comes_off_drive_and_network_paths() {
    let cases = [
        (r"\\?\C:\Users\anna\AI", r"C:\Users\anna\AI"),
        (r"\\?\UNC\server\share\notes", r"\\server\share\notes"),
    ];
    for (given, shown) in cases {
        assert_eq!(
            without_verbatim_prefix(PathBuf::from(given)),
            PathBuf::from(shown)
        );
    }
}

#[test]
fn other_paths_are_left_as_they_are() {
    for path in [
        "/home/anna/AI",
        r"C:\Users\anna\AI",
        r"\\server\share",
        // A verbatim path that is neither a drive nor a network share keeps its prefix.
        r"\\?\Volume{0b1c}\notes",
    ] {
        assert_eq!(
            without_verbatim_prefix(PathBuf::from(path)),
            PathBuf::from(path)
        );
    }
}

#[test]
fn a_canonical_path_is_absolute_and_has_no_verbatim_prefix() {
    let dir = std::env::temp_dir();
    let found = canonical(&dir).expect("the temp folder exists");
    assert!(found.is_absolute());
    assert!(!found.to_string_lossy().starts_with(r"\\?\"), "{found:?}");
}

/// On Windows, two spellings of one folder that differ only in letter case are the same
/// canonical path, so a grant stays idempotent (spec 012, User Story 2).
#[cfg(windows)]
#[test]
fn letter_case_does_not_make_a_different_canonical_path() {
    let dir = std::env::temp_dir().join("ai-workspace-Case-Test");
    std::fs::create_dir_all(&dir).expect("folder");
    let upper = PathBuf::from(dir.to_string_lossy().to_uppercase());
    assert_eq!(
        canonical(&dir).expect("as created"),
        canonical(&upper).expect("upper case")
    );
    let _ = std::fs::remove_dir_all(&dir);
}
