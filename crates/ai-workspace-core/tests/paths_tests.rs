//! Paths as the system writes them (spec 012, FR-005): Windows' `\\?\` prefix never reaches
//! what the app shows, stores or compares.

use ai_workspace_core::paths::{canonical, resolved_root, without_verbatim_prefix};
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

/// A workspace folder that does not exist yet keeps its missing part as written, under its
/// resolved parent, so the folder `init` creates is already in canonical form.
#[test]
fn a_missing_workspace_folder_is_resolved_under_its_nearest_existing_parent() {
    let temp = std::env::temp_dir();
    let missing = temp.join("ai-workspace-not-yet").join("AI-Workspace");
    assert_eq!(
        resolved_root(missing),
        canonical(&temp)
            .expect("the temp folder exists")
            .join("ai-workspace-not-yet")
            .join("AI-Workspace")
    );
}

#[test]
fn a_relative_workspace_folder_is_left_as_written() {
    assert_eq!(
        resolved_root(PathBuf::from("AI-Workspace")),
        PathBuf::from("AI-Workspace")
    );
}

/// On Linux a workspace folder reached through a symbolic link resolves to the real folder,
/// as granted paths do, so a grant inside it is recognised as inside the workspace.
#[cfg(unix)]
#[test]
fn a_workspace_folder_through_a_symbolic_link_resolves_to_the_real_folder() {
    let base = std::env::temp_dir().join(format!("ai-workspace-link-{}", std::process::id()));
    let real = base.join("real");
    std::fs::create_dir_all(&real).expect("folder");
    let link = base.join("link");
    let _ = std::fs::remove_file(&link);
    std::os::unix::fs::symlink(&real, &link).expect("symbolic link");
    assert_eq!(
        resolved_root(link.clone()),
        canonical(&real).expect("real folder")
    );
    assert_eq!(
        resolved_root(link.join("AI-Workspace")),
        canonical(&real).expect("real folder").join("AI-Workspace")
    );
    let _ = std::fs::remove_dir_all(&base);
}

/// On Windows the workspace folder takes the letter case the file system has, as granted
/// paths do.
#[cfg(windows)]
#[test]
fn a_workspace_folder_takes_the_letter_case_of_the_file_system() {
    let dir = std::env::temp_dir().join("ai-workspace-Root-Case");
    std::fs::create_dir_all(&dir).expect("folder");
    let upper = PathBuf::from(dir.to_string_lossy().to_uppercase());
    assert_eq!(resolved_root(upper), canonical(&dir).expect("as created"));
    let _ = std::fs::remove_dir_all(&dir);
}
