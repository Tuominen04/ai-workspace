//! A temporary grant counts only on the computer where it was made (ADR-0026).

use ai_workspace_core::Engine;
use ai_workspace_core::context::readable_sources;
use ai_workspace_core::paths::{RootSource, WorkspacePaths};
use ai_workspace_core::workspace::{PermissionStatus, PermissionViewOptions};
use std::fs;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

fn engine_at(root: &Path) -> Engine {
    let engine = Engine::at(
        WorkspacePaths::from_root(root.to_path_buf()),
        RootSource::Environment,
    );
    engine.init().expect("init");
    engine
}

fn reads(engine: &Engine, project: &ai_workspace_core::workspace::Project, name: &str) -> bool {
    readable_sources(engine.paths(), Some(project))
        .expect("sources")
        .sources
        .iter()
        .any(|(_, path)| path.ends_with(name))
}

#[test]
fn a_copied_project_folder_brings_no_grant_until_it_is_granted_again() {
    let unique = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("clock")
        .as_nanos();
    let top = std::env::temp_dir().join(format!("ai-workspace-grant-record-{unique}"));
    let outside = top.join("outside");
    fs::create_dir_all(&outside).expect("folder");
    fs::write(outside.join("private.md"), "# Private").expect("file");
    let granted = outside.to_str().expect("path");

    let theirs = engine_at(&top.join("theirs"));
    let their_project = theirs
        .create_project("Shared", None)
        .expect("project")
        .project;
    theirs.grant(Some("shared"), granted).expect("grant");
    assert!(reads(&theirs, &their_project, "private.md"));

    let mine = engine_at(&top.join("mine"));
    let my_project = mine
        .create_project("Shared", None)
        .expect("project")
        .project;
    fs::create_dir_all(my_project.path.join("Session")).expect("folder");
    fs::copy(
        theirs.paths().project_permissions_file(&their_project.path),
        mine.paths().project_permissions_file(&my_project.path),
    )
    .expect("copy");

    assert!(!reads(&mine, &my_project, "private.md"));
    let options = PermissionViewOptions {
        filter: Some("outside".to_string()),
        page: 1,
        page_size: 10,
    };
    let (_, page) = mine.permissions(Some("shared"), options).expect("view");
    assert_eq!(page.entries.len(), 1, "still listed");
    assert_eq!(page.entries[0].status, PermissionStatus::Unavailable);
    assert!(
        !reads(&mine, &my_project, "private.md"),
        "viewing grants nothing"
    );

    mine.grant(Some("shared"), granted).expect("grant");
    assert!(reads(&mine, &my_project, "private.md"));

    mine.revoke(Some("shared"), granted).expect("revoke");
    assert!(!reads(&mine, &my_project, "private.md"));
    let _ = fs::remove_dir_all(&top);
}
