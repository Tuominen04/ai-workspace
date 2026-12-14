//! The core's front-end API returns data instead of printing (ADR-0008).

use ai_workspace_core::paths::{RootSource, WorkspacePaths};
use ai_workspace_core::workspace::{Action, SuggestedFix};
use ai_workspace_core::{AppError, Engine, GatedOperation};
use std::time::{SystemTime, UNIX_EPOCH};

fn test_engine(name: &str) -> Engine {
    let unique = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("system clock should be after unix epoch")
        .as_nanos();
    let root = std::env::temp_dir().join(format!("ai-workspace-engine-{name}-{unique}"));
    Engine::at(WorkspacePaths::from_root(root), RootSource::Environment)
}

#[test]
fn create_and_search_return_their_results() {
    let engine = test_engine("create-search");
    engine.init().expect("init should succeed");

    let created = engine
        .create_project("Router", Some("Firewall notes"))
        .expect("project should be created");
    assert_eq!(created.project.name, "router");
    assert_eq!(created.metadata.description, "Firewall notes");

    std::fs::write(
        created.project.path.join("Knowledge").join("fw.md"),
        "# Firewall\nThe firewall blocks inbound traffic.\n",
    )
    .expect("test should write a knowledge file");

    let outcome = engine
        .search("firewall", Some("router"), 10)
        .expect("search should succeed");
    // The whole project is searched (ADR-0014), so the README holding the description
    // "Firewall notes" matches too; the knowledge note ranks first.
    assert_eq!(outcome.results.len(), 2);
    assert!(outcome.results[0].path.ends_with("fw.md"));
    assert!(outcome.results[1].path.ends_with("README.md"));

    let _ = std::fs::remove_dir_all(&engine.paths().root);
}

#[test]
fn a_refused_gated_operation_carries_the_validation_result() {
    let engine = test_engine("gate");
    engine.init().expect("init should succeed");
    let created = engine
        .create_project("Broken", None)
        .expect("project should be created");
    std::fs::write(created.project.path.join("project.toml"), "garbage = [")
        .expect("test should corrupt the project metadata");

    match engine.project_details("broken") {
        Err(AppError::ValidationGateBlocked { operation, result }) => {
            assert_eq!(operation, GatedOperation::ProjectShow);
            assert!(result.blocking_issue_count() >= 1);
        }
        other => panic!("expected the gate to refuse, got {other:?}"),
    }

    let _ = std::fs::remove_dir_all(&engine.paths().root);
}

#[test]
fn validation_fixes_name_actions_not_commands() {
    let engine = test_engine("fix");
    engine.init().expect("init should succeed");
    std::fs::remove_file(engine.paths().workspace_config_file())
        .expect("test should remove the workspace config");

    let result = engine.validate().expect("validate should return a result");
    let issue = result
        .workspace_issues
        .iter()
        .find(|issue| issue.code == "WS-CONFIG-MISSING")
        .expect("missing config should be reported");
    assert!(matches!(
        issue.suggested_fix,
        SuggestedFix::Run {
            action: Action::Init,
            ..
        }
    ));

    let _ = std::fs::remove_dir_all(&engine.paths().root);
}

#[test]
fn a_projects_model_is_set_cleared_and_checked() {
    let engine = test_engine("model");
    engine.init().expect("init should succeed");
    engine
        .create_project("Security", None)
        .expect("project should be created");

    let (_, metadata) = engine
        .set_project_model("security", Some("  sec  "))
        .expect("a model can be set");
    assert_eq!(metadata.model.as_deref(), Some("sec"));
    let (_, reread) = engine.project_details("security").expect("details load");
    assert_eq!(
        reread.model.as_deref(),
        Some("sec"),
        "it is saved in project.toml"
    );

    let (_, cleared) = engine
        .set_project_model("security", Some(""))
        .expect("blank clears it");
    assert_eq!(cleared.model, None);

    let refused = engine.set_project_model("security", Some("two words"));
    assert!(matches!(refused, Err(AppError::InvalidModelName(_))));

    let _ = std::fs::remove_dir_all(&engine.paths().root);
}

#[test]
fn reading_a_folder_without_a_workspace_creates_nothing() {
    // Issue #55: only init turns a folder into a workspace.
    let engine = test_engine("no-auto-init");
    let root = engine.paths().root.clone();
    std::fs::create_dir_all(&root).expect("an empty folder");
    assert!(!engine.is_initialized());

    assert!(matches!(engine.projects(), Err(AppError::ConfigMissing(_))));
    assert!(matches!(
        engine.archived_projects(),
        Err(AppError::ConfigMissing(_))
    ));
    assert!(matches!(engine.config(), Err(AppError::ConfigMissing(_))));
    assert!(matches!(
        engine.search("firewall", None, 5),
        Err(AppError::ConfigMissing(_))
    ));
    assert!(matches!(
        engine.create_project("Router", None),
        Err(AppError::ConfigMissing(_))
    ));
    let validation = engine.validate().expect("validate never refuses");
    assert!(!validation.valid, "a missing workspace is reported");
    let left: Vec<_> = std::fs::read_dir(&root).expect("readable").collect();
    assert!(left.is_empty(), "nothing was created: {left:?}");

    engine.init().expect("init creates it");
    assert!(engine.is_initialized());
    assert!(engine.projects().expect("now readable").is_empty());

    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn a_project_can_leave_base_folders_out_of_its_context_and_search() {
    use ai_workspace_core::context::build_context_snapshot;

    let engine = test_engine("base-exclude");
    engine.init().expect("init should succeed");
    let fedora = engine.paths().base.join("Fedora");
    std::fs::create_dir_all(&fedora).expect("Base/Fedora");
    std::fs::write(
        fedora.join("dnf.md"),
        "# dnf\nFirewall packages for Fedora.\n",
    )
    .expect("note");
    let common = engine.paths().base.join("Common");
    std::fs::create_dir_all(&common).expect("Base/Common");
    std::fs::write(common.join("fw.md"), "# Firewall basics\n").expect("note");

    let router = engine
        .create_project("Router", None)
        .expect("project")
        .project;
    let other = engine
        .create_project("Other", None)
        .expect("project")
        .project;
    let files = engine.base_files().expect("files");
    assert!(files.contains(&"Fedora/dnf.md".to_string()), "{files:?}");
    assert!(files.contains(&"Common/fw.md".to_string()), "{files:?}");

    let (_, metadata) = engine
        .set_base_exclusions("router", &["Fedora/".to_string(), "Fedora".to_string()])
        .expect("exclusions should be saved");
    assert_eq!(
        metadata.base_exclude,
        ["Fedora"],
        "stored once, without a trailing /"
    );
    let (_, reread) = engine.project_details("router").expect("details");
    assert_eq!(reread.base_exclude, ["Fedora"]);

    let found = |project: &str| {
        engine
            .search("firewall", Some(project), 20)
            .expect("search")
            .results
            .iter()
            .any(|result| result.path.ends_with("dnf.md"))
    };
    assert!(!found("router"), "the excluded folder is not searched");
    assert!(found("other"), "other projects still see it");

    let context =
        build_context_snapshot(engine.paths(), Some(&router), Some("firewall")).expect("context");
    assert!(!context.base_files.iter().any(|p| p.ends_with("dnf.md")));
    assert!(context.base_files.iter().any(|p| p.ends_with("fw.md")));
    let context =
        build_context_snapshot(engine.paths(), Some(&other), Some("firewall")).expect("context");
    assert!(context.base_files.iter().any(|p| p.ends_with("dnf.md")));

    engine
        .set_base_exclusions("router", &["Common/fw.md".to_string()])
        .expect("a single file can be left out");
    assert!(found("router"), "the rest of Base is read again");
    let context =
        build_context_snapshot(engine.paths(), Some(&router), Some("firewall")).expect("context");
    assert!(!context.base_files.iter().any(|p| p.ends_with("fw.md")));

    engine
        .set_base_exclusions("router", &[])
        .expect("clearing should work");
    assert!(found("router"), "an empty list leaves nothing out");
}

#[test]
fn base_exclusions_must_stay_inside_base() {
    let engine = test_engine("base-exclude-bad");
    engine.init().expect("init should succeed");
    engine.create_project("Router", None).expect("project");
    for bad in ["../Projects", "/etc", "", "C:\\Users", "Fedora/../.."] {
        let result = engine.set_base_exclusions("router", &[bad.to_string()]);
        assert!(result.is_err(), "'{bad}' should be refused");
    }
    let (_, metadata) = engine.project_details("router").expect("details");
    assert!(metadata.base_exclude.is_empty(), "nothing was saved");
}

#[test]
fn a_projects_description_can_be_changed_and_its_display_name_read() {
    let engine = test_engine("description");
    engine.init().expect("init should succeed");
    let created = engine
        .create_project("LineageOS Motorola G30", Some("Phone notes"))
        .expect("project");
    let readme = created.project.path.join("README.md");
    let readme_before = std::fs::read_to_string(&readme).expect("README");

    let (_, metadata) = engine
        .set_project_description(
            "lineageos-motorola-g30",
            "  Flashing and\r\nrecovery notes  ",
        )
        .expect("description should be saved");
    assert_eq!(metadata.description, "Flashing and\nrecovery notes");
    let (_, reread) = engine
        .project_details("lineageos-motorola-g30")
        .expect("details");
    assert_eq!(reread.description, "Flashing and\nrecovery notes");
    assert_eq!(
        std::fs::read_to_string(&readme).expect("README"),
        readme_before,
        "README.md is the person's file and is not rewritten"
    );

    assert_eq!(
        engine.display_name(&created.project).as_deref(),
        Some("LineageOS Motorola G30")
    );

    let too_long = "x".repeat(2001);
    assert!(
        engine
            .set_project_description("lineageos-motorola-g30", &too_long)
            .is_err()
    );
    assert!(
        engine
            .set_project_description("lineageos-motorola-g30", "bell\u{7}")
            .is_err(),
        "control characters are refused"
    );
}

#[test]
fn a_project_with_an_unreadable_file_has_no_display_name() {
    let engine = test_engine("display-name-broken");
    engine.init().expect("init should succeed");
    let created = engine.create_project("Router", None).expect("project");
    std::fs::write(created.project.path.join("project.toml"), "not = [toml").expect("break it");
    assert_eq!(engine.display_name(&created.project), None);
}
