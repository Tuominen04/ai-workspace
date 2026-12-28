use crate::error::{AppError, Result};
use serde::{Deserialize, Serialize};
use std::env;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

const AI_ROOT_NAME: &str = "AI-Workspace";

/// Environment variable that overrides every other way of choosing the
/// workspace folder. Mostly useful for testing against a scratch folder.
pub const WORKSPACE_ROOT_ENV: &str = "AI_WORKSPACE_HOME";

const USER_CONFIG_DIR_NAME: &str = "ai-workspace";
const USER_CONFIG_FILE_NAME: &str = "config.toml";
const GRANT_RECORD_FILE_NAME: &str = "grants.toml";

/// Where the workspace folder was chosen from, highest priority first.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RootSource {
    /// The `AI_WORKSPACE_HOME` environment variable.
    Environment,
    /// The `workspace_root` setting in the user's config file.
    UserConfig(PathBuf),
    /// Neither was set, so `~/AI-Workspace` is used.
    Default,
}

impl RootSource {
    pub fn describe(&self) -> String {
        match self {
            Self::Environment => format!("environment variable {WORKSPACE_ROOT_ENV}"),
            Self::UserConfig(path) => format!("user config file {}", path.display()),
            Self::Default => format!("default location ({})", platform::DEFAULT_ROOT_SHOWN),
        }
    }
}

/// The per-user settings file, `~/.config/ai-workspace/config.toml`. It lives
/// outside the workspace because the tool has to find it before it knows
/// where the workspace is.
#[derive(Debug, Default, Serialize, Deserialize)]
struct UserConfig {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    workspace_root: Option<String>,
}

#[derive(Debug, Clone)]
pub struct WorkspacePaths {
    pub root: PathBuf,
    pub base: PathBuf,
    pub projects: PathBuf,
    pub cache: PathBuf,
    pub logs: PathBuf,
    pub config: PathBuf,
    /// Where the temporary grants made on this computer are recorded (ADR-0026): next to the
    /// per-user settings file, so a copied project folder cannot bring a grant with it. With
    /// [`WorkspacePaths::from_root`] alone it is inside the workspace's `Config/`.
    pub grant_record: PathBuf,
}

impl WorkspacePaths {
    pub fn detect() -> Result<Self> {
        Ok(Self::detect_with_source()?.0)
    }

    /// Resolves the workspace folder and reports where the choice came from:
    /// the `AI_WORKSPACE_HOME` variable, else the user config file's
    /// `workspace_root`, else `~/AI-Workspace`.
    pub fn detect_with_source() -> Result<(Self, RootSource)> {
        if let Some(explicit_root) = env_root_override() {
            return Ok((
                Self::for_this_user(resolved_root(explicit_root))?,
                RootSource::Environment,
            ));
        }
        Self::detect_saved_with_source()
    }

    /// Resolves the workspace folder as if `AI_WORKSPACE_HOME` were not set:
    /// the user config file's `workspace_root`, else `~/AI-Workspace`. For a front end
    /// that has been asked to use the saved folder for the rest of its run.
    pub fn detect_saved_with_source() -> Result<(Self, RootSource)> {
        let config_file = user_config_file()?;
        if let Some(root) = read_user_root(&config_file)? {
            return Ok((
                Self::for_this_user(resolved_root(root))?,
                RootSource::UserConfig(config_file),
            ));
        }

        Ok((
            Self::for_this_user(resolved_root(home_dir()?.join(AI_ROOT_NAME)))?,
            RootSource::Default,
        ))
    }

    /// The layout of `root`, recording grants in the per-user settings folder.
    fn for_this_user(root: PathBuf) -> Result<Self> {
        let mut paths = Self::from_root(root);
        paths.grant_record = user_config_file()?.with_file_name(GRANT_RECORD_FILE_NAME);
        Ok(paths)
    }

    pub fn from_root(root: PathBuf) -> Self {
        Self {
            base: root.join("Base"),
            projects: root.join("Projects"),
            cache: root.join("Cache"),
            logs: root.join("Logs"),
            config: root.join("Config"),
            grant_record: root.join("Config").join(GRANT_RECORD_FILE_NAME),
            root,
        }
    }

    pub fn ensure_layout(&self) -> Result<()> {
        fs::create_dir_all(&self.root)?;
        fs::create_dir_all(&self.base)?;
        fs::create_dir_all(&self.projects)?;
        fs::create_dir_all(&self.cache)?;
        fs::create_dir_all(&self.logs)?;
        fs::create_dir_all(&self.config)?;

        for section in ["Common", "Identity", "Linux", "Fedora", "Development"] {
            fs::create_dir_all(self.base.join(section))?;
        }

        Ok(())
    }

    pub fn base_knowledge_path(&self) -> &Path {
        &self.base
    }

    /// Whether this folder holds a workspace: its `Config/workspace.toml` exists. Only
    /// `Engine::init` creates one (issue #55).
    pub fn has_workspace(&self) -> bool {
        self.workspace_config_file().is_file()
    }

    pub fn workspace_config_file(&self) -> PathBuf {
        self.config.join("workspace.toml")
    }

    pub fn project_metadata_file(&self, project_root: &Path, metadata_filename: &str) -> PathBuf {
        project_root.join(metadata_filename)
    }

    pub fn project_permissions_file(&self, project_root: &Path) -> PathBuf {
        project_root.join("Session").join("permissions.toml")
    }
}

/// The folder named by `AI_WORKSPACE_HOME`, if that variable is set.
pub fn env_root_override() -> Option<PathBuf> {
    env::var_os(WORKSPACE_ROOT_ENV).map(PathBuf::from)
}

/// Path of the per-user settings file: on Linux `$XDG_CONFIG_HOME/ai-workspace/config.toml`
/// when that variable holds an absolute path, else `~/.config/ai-workspace/config.toml`; on
/// Windows `%APPDATA%\ai-workspace\config.toml`.
pub fn user_config_file() -> Result<PathBuf> {
    Ok(platform::user_config_dir()?
        .join(USER_CONFIG_DIR_NAME)
        .join(USER_CONFIG_FILE_NAME))
}

/// Reads `workspace_root` from the user config file. A missing file or a file
/// without the setting is not an error (`None`); an unreadable or malformed
/// file, or a relative path, is.
pub fn read_user_root(config_file: &Path) -> Result<Option<PathBuf>> {
    let invalid = |reason: String| AppError::ConfigInvalid {
        path: config_file.to_path_buf(),
        reason,
    };

    let text = match fs::read_to_string(config_file) {
        Ok(text) => text,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(invalid(error.to_string())),
    };
    let settings: UserConfig = toml::from_str(&text).map_err(|error| invalid(error.to_string()))?;

    let Some(root) = settings.workspace_root else {
        return Ok(None);
    };
    let root = PathBuf::from(root);
    if !root.is_absolute() {
        return Err(invalid(format!(
            "workspace_root must be an absolute path, got '{}'",
            root.display()
        )));
    }
    Ok(Some(root))
}

/// Saves `root` as the workspace folder in the user config file, creating the
/// file and its folder if needed. `root` must already be absolute.
pub fn write_user_root(config_file: &Path, root: &Path) -> Result<()> {
    let root = root.to_str().ok_or_else(|| {
        AppError::Message(format!(
            "workspace folder is not valid UTF-8: {}",
            root.display()
        ))
    })?;
    let body = toml::to_string(&UserConfig {
        workspace_root: Some(root.to_string()),
    })
    .map_err(|error| AppError::Message(format!("could not write user config: {error}")))?;

    if let Some(parent) = config_file.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(
        config_file,
        format!("# ai-workspace user settings, written by `ai-workspace config set-root`.\n{body}"),
    )?;
    Ok(())
}

/// Validates a folder the user wants as the workspace root: a leading `~` is
/// expanded, and the folder must exist and be a directory. Returns its
/// canonical absolute path.
pub fn canonical_workspace_root(input: &str) -> Result<PathBuf> {
    let reject = |reason: String| AppError::InvalidWorkspaceRoot {
        input: input.to_string(),
        reason,
    };

    let expanded = if input == "~" {
        home_dir()?
    } else if let Some(rest) = input
        .strip_prefix("~/")
        .or_else(|| input.strip_prefix(platform::HOME_PREFIX_ALT))
    {
        home_dir()?.join(rest)
    } else {
        PathBuf::from(input)
    };

    let canonical = canonical(&expanded).map_err(|_| {
        reject(format!(
            "it does not exist; create it first, for example with `{}`",
            platform::mkdir_example(input)
        ))
    })?;
    if !canonical.is_dir() {
        return Err(reject("it is not a directory".to_string()));
    }
    Ok(canonical)
}

pub fn canonical_local_existing_path(input: &str) -> Result<PathBuf> {
    let candidate = PathBuf::from(input);
    if !candidate.exists() {
        return Err(AppError::InvalidPermissionPath(input.to_string()));
    }

    canonical(&candidate).map_err(|_| AppError::InvalidPermissionPath(input.to_string()))
}

/// The canonical absolute form of an existing path, as the system shows it. On Windows,
/// `fs::canonicalize` adds the `\\?\` prefix (`\\?\C:\Users\…`); it is taken off again,
/// so paths are shown, stored and compared the way Windows writes them (spec 012, FR-005).
pub fn canonical(path: &Path) -> io::Result<PathBuf> {
    fs::canonicalize(path).map(without_verbatim_prefix)
}

/// The workspace folder in the same canonical form as granted paths, so the default grants
/// (Base and the project) and the Context Builder compare like with like: on Windows the long
/// form of an 8.3 short name such as `C:\Users\ABCDEF~1\…` from `%TEMP%`, and the true letter
/// case; on Linux with symbolic links resolved. A folder that does not exist yet (before
/// `init`) keeps its missing part as written under its nearest existing parent, which is
/// resolved. A relative path is left as it is, as is one whose parents cannot be resolved.
pub fn resolved_root(root: PathBuf) -> PathBuf {
    if !root.is_absolute() {
        return root;
    }
    let mut missing = Vec::new();
    let mut existing = root.as_path();
    loop {
        if let Ok(found) = canonical(existing) {
            return missing
                .iter()
                .rev()
                .fold(found, |path, part| path.join(part));
        }
        match (existing.parent(), existing.file_name()) {
            (Some(parent), Some(name)) => {
                missing.push(name.to_owned());
                existing = parent;
            }
            _ => return root,
        }
    }
}

/// Takes Windows' `\\?\` prefix off a path: `\\?\C:\x` becomes `C:\x` and
/// `\\?\UNC\server\share` becomes `\\server\share`. Any other path is returned as it is,
/// so this does nothing on Linux.
pub fn without_verbatim_prefix(path: PathBuf) -> PathBuf {
    let Some(text) = path.to_str() else {
        return path;
    };
    if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{rest}"));
    }
    match text.strip_prefix(r"\\?\") {
        Some(rest) if rest.as_bytes().get(1) == Some(&b':') => PathBuf::from(rest),
        _ => path,
    }
}

use platform::home_dir;

/// Where deleted projects go, as the system names it: "Trash", or "Recycle Bin" on Windows.
pub const TRASH_NAME: &str = platform::TRASH_NAME;

/// Where the operating system keeps a user's folders. Every platform
/// difference in folder lookup lives here, so supporting another system means
/// changing this module only: Linux (XDG) and Windows (ADR-0008, ADR-0020).
mod platform {
    use crate::error::{AppError, Result};
    use std::env;
    use std::path::PathBuf;

    /// Where deleted files go, as the system names it: the desktop Trash, or Windows'
    /// Recycle Bin (spec 012).
    #[cfg(not(windows))]
    pub(super) const TRASH_NAME: &str = "Trash";
    #[cfg(windows)]
    pub(super) const TRASH_NAME: &str = "Recycle Bin";

    /// The default workspace folder as the person knows it, for messages.
    #[cfg(not(windows))]
    pub(super) const DEFAULT_ROOT_SHOWN: &str = "~/AI-Workspace";
    #[cfg(windows)]
    pub(super) const DEFAULT_ROOT_SHOWN: &str = r"%USERPROFILE%\AI-Workspace";

    /// Besides `~/`, the other way to start a path at the home folder (`~\` on Windows).
    #[cfg(not(windows))]
    pub(super) const HOME_PREFIX_ALT: &str = "~/";
    #[cfg(windows)]
    pub(super) const HOME_PREFIX_ALT: &str = r"~\";

    /// A command that creates `folder`, for the message when a chosen folder does not exist.
    pub(super) fn mkdir_example(folder: &str) -> String {
        if cfg!(windows) {
            format!("mkdir \"{folder}\"")
        } else {
            format!("mkdir -p '{folder}'")
        }
    }

    /// The user's home folder: `HOME` on Linux, `USERPROFILE` on Windows.
    pub(super) fn home_dir() -> Result<PathBuf> {
        let variable = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
        env::var_os(variable)
            .map(PathBuf::from)
            .filter(|dir| !dir.as_os_str().is_empty())
            .ok_or(AppError::MissingHome)
    }

    /// The folder for per-user settings. On Linux, `$XDG_CONFIG_HOME` when that is an
    /// absolute path, else `~/.config`. On Windows, `%APPDATA%` (normally
    /// `C:\Users\<name>\AppData\Roaming`), else `AppData\Roaming` in the home folder.
    pub(super) fn user_config_dir() -> Result<PathBuf> {
        let (variable, fallback): (&str, &[&str]) = if cfg!(windows) {
            ("APPDATA", &["AppData", "Roaming"])
        } else {
            ("XDG_CONFIG_HOME", &[".config"])
        };
        match env::var_os(variable).map(PathBuf::from) {
            Some(dir) if dir.is_absolute() => Ok(dir),
            _ => Ok(fallback
                .iter()
                .fold(home_dir()?, |dir, part| dir.join(part))),
        }
    }
}
