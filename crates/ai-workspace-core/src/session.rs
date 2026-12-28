//! `Session`: one interactive session in a project. It owns the project's
//! permission session, the local runtime and the chat history, and returns
//! replies as data; a front end does the prompting and rendering. See
//! ADR-0008.

use crate::config::{Runtime, load_workspace_config};
use crate::context::{ContextBudget, ContextSnapshot, build_context_snapshot_within};
use crate::engine::Engine;
use crate::error::{AppError, Result};
use crate::paths::WorkspacePaths;
use crate::runtime::{
    ChatMessage, ChatOptions, ModelInfo, OLLAMA_BASE_URL, RuntimeManager, RuntimeStatus,
    podman_model_pull_command,
};
use crate::workspace::{
    Project, ProjectMetadata, initialize_permission_session, inspect_project, resolve_model,
    terminate_permission_session,
};
use std::fmt;

/// Bytes of conversation sent with each message when the model's window is unknown.
const DEFAULT_HISTORY_BYTES: usize = 10_000;

/// The window a chat asks for when neither the project nor the model names one (ADR-0023).
pub const DEFAULT_WINDOW_TOKENS: u32 = 32_768;
/// The smallest window a chat asks for.
pub const MIN_WINDOW_TOKENS: u32 = 2_048;

/// The window a session runs its model with (ADR-0023): the project's `context_window`, else
/// the Modelfile's `num_ctx`, else [`DEFAULT_WINDOW_TOKENS`]; at least [`MIN_WINDOW_TOKENS`]
/// and never above the model's maximum when Ollama reports one.
pub fn session_window(project_window: Option<u32>, model: &ModelInfo) -> u32 {
    let wanted = project_window
        .filter(|tokens| *tokens > 0)
        .or(model.num_ctx)
        .unwrap_or(DEFAULT_WINDOW_TOKENS)
        .max(MIN_WINDOW_TOKENS);
    match model.max_window {
        Some(max) if max > 0 => wanted.min(max),
        _ => wanted,
    }
}

/// An open session. Close it with [`Session::close`]; dropping it without
/// closing still ends its permission session (temporary grants are revoked)
/// and stops a runtime it started, so a front end that fails half-way does not
/// leave either behind.
pub struct Session {
    paths: WorkspacePaths,
    project: Project,
    model: String,
    agent: AgentInstructions,
    budget: ContextBudget,
    /// The context the model was given most recently: built when the session opens, then
    /// rebuilt for each message (with the grants active at that moment).
    context: ContextSnapshot,
    /// What the first context was built for (the project's description), for a refresh before
    /// any message.
    initial_query: String,
    runtime_status: RuntimeStatus,
    /// How Ollama is started for this workspace, so a missing model's download command fits.
    runtime_kind: Runtime,
    history: Vec<ChatMessage>,
    /// Earlier exchanges left out of the last request because they no longer fit the window.
    left_out: usize,
    /// Whether the last reply stopped because the window was full (ADR-0023).
    cut_off: bool,
    closed: bool,
    // Declared last so it is dropped after the permission session is closed
    // in `Drop`, matching the order of `close`.
    runtime: RuntimeManager,
}

/// What a front end shows about a session: when it starts, and again after each message.
#[derive(Debug, Clone, Copy)]
pub struct SessionSummary<'a> {
    pub project: &'a Project,
    /// The context the model was given most recently: the one built for the start of the
    /// session until a message is sent, then the one built for the latest message.
    pub context: &'a ContextSnapshot,
    pub runtime: &'a RuntimeStatus,
    /// The model the session talks to.
    pub model: &'a str,
    /// Whether the model's own instructions are part of the system message.
    pub agent: &'a AgentInstructions,
}

/// The model's own `SYSTEM` instructions, as far as the session could tell (ADR-0012).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AgentInstructions {
    /// The model has instructions; they come first in every system message.
    Included(String),
    /// The model has no `SYSTEM` instructions; the context is the whole system message.
    NoneInModel,
    /// Ollama could not be asked (not running, or the request failed): the session goes on
    /// with the context alone. The reason, in words.
    Unknown(String),
}

impl AgentInstructions {
    pub fn text(&self) -> Option<&str> {
        match self {
            Self::Included(text) => Some(text),
            _ => None,
        }
    }
}

impl fmt::Display for AgentInstructions {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Included(_) => f.write_str("the model's own instructions are kept"),
            Self::NoneInModel => f.write_str("the model has no instructions of its own"),
            Self::Unknown(reason) => {
                write!(
                    f,
                    "the model's own instructions could not be read ({reason})"
                )
            }
        }
    }
}

impl Session {
    /// Opens a session in `project`, which should come from
    /// [`Engine::projects`]: starts its permission session (default grants),
    /// builds the first context from the project's description, and starts or
    /// finds the local runtime.
    pub fn open(engine: &Engine, project: &Project) -> Result<Self> {
        let paths = engine.paths().clone();
        let _ = initialize_permission_session(&paths, project)?;

        let config = load_workspace_config(&paths)?;
        let (_, metadata) = inspect_project(&paths, &config, &project.name)?;
        let initial_query = initial_context_query(&metadata);
        let mut runtime = RuntimeManager::new();
        let runtime_status = runtime.ensure_runtime(config.runtime, &config.podman)?;

        let model = resolve_model(&config, &metadata);
        let (agent, window) = if runtime_status.running {
            match runtime.show_model(OLLAMA_BASE_URL, &model) {
                Ok(info) => (
                    match info.system.clone() {
                        Some(text) => AgentInstructions::Included(text),
                        None => AgentInstructions::NoneInModel,
                    },
                    Some(session_window(metadata.context_window, &info)),
                ),
                Err(error) => (
                    AgentInstructions::Unknown(for_runtime(error, config.runtime).to_string()),
                    None,
                ),
            }
        } else {
            (
                AgentInstructions::Unknown("no local runtime is running".to_string()),
                None,
            )
        };
        // The window decides how much workspace text fits (ADR-0012, ADR-0023); when Ollama
        // cannot describe the model, the fixed default is kept and no window is sent.
        let budget = match window {
            Some(tokens) => ContextBudget::for_window(tokens, agent.text().map_or(0, str::len)),
            None => ContextBudget::default(),
        };
        let initial_context =
            build_context_snapshot_within(&paths, Some(project), Some(&initial_query), budget)?;

        let history = vec![ChatMessage::system(
            initial_context.as_system_prompt_for(agent.text()),
        )];
        Ok(Self {
            model,
            agent,
            budget,
            paths,
            project: project.clone(),
            context: initial_context,
            initial_query,
            runtime_status,
            runtime_kind: config.runtime,
            history,
            left_out: 0,
            cut_off: false,
            closed: false,
            runtime,
        })
    }

    /// Builds the context again now, with the grants active at this moment, so a front end can
    /// show a grant or revoke straight away. It is built for `query` (the message about to be
    /// sent), else the last message sent, else the project's description, like the context the
    /// next message gets. On a failure the previous context is kept.
    pub fn refresh_context(&mut self, query: Option<&str>) -> Result<()> {
        let last_message = self
            .history
            .iter()
            .rev()
            .find(|m| m.role == "user")
            .map(|m| m.content.as_str());
        let query = query.or(last_message).unwrap_or(&self.initial_query);
        let context = build_context_snapshot_within(
            &self.paths,
            Some(&self.project),
            Some(query),
            self.budget,
        )?;
        self.history[0] = ChatMessage::system(context.as_system_prompt_for(self.agent.text()));
        self.context = context;
        Ok(())
    }

    pub fn summary(&self) -> SessionSummary<'_> {
        SessionSummary {
            project: &self.project,
            context: &self.context,
            runtime: &self.runtime_status,
            model: &self.model,
            agent: &self.agent,
        }
    }

    /// How many messages the person has sent and had answered.
    pub fn exchanges(&self) -> usize {
        self.history
            .iter()
            .filter(|m| m.role == "assistant")
            .count()
    }

    /// Asks the model to draft a short note about this session for later sessions (ADR-0012).
    /// The request is not added to the history. The note is only text: saving it is a
    /// separate, explicit step ([`Engine::save_session_note`]).
    pub fn draft_note(&self) -> Result<String> {
        if !self.can_chat() {
            return Err(AppError::RuntimeRequestFailed(
                "no local runtime is running".to_string(),
            ));
        }
        if self.exchanges() == 0 {
            return Err(AppError::Message(
                "there is nothing to note yet: no message has been answered".to_string(),
            ));
        }
        let mut history = self.history.clone();
        history.push(ChatMessage::user(NOTE_REQUEST.to_string()));
        let (messages, _) = self.messages_to_send(&history);
        let reply = self
            .runtime
            .stream_chat(
                OLLAMA_BASE_URL,
                &self.model,
                &messages,
                self.chat_options(),
                &mut |_| {},
            )
            .map_err(|error| for_runtime(error, self.runtime_kind))?;
        Ok(reply.message.content.trim().to_string())
    }

    /// Whether the last reply stopped mid-answer because the model's window was full
    /// (ADR-0023). Its text is still the reply; a front end shows a note with it.
    pub fn last_reply_cut_off(&self) -> bool {
        self.cut_off
    }

    /// What every request of this session sends with it: the window, when it is known.
    fn chat_options(&self) -> ChatOptions {
        ChatOptions {
            num_ctx: self.budget.window_tokens,
        }
    }

    /// How many earlier exchanges the last message left out because the conversation no
    /// longer fits the model's window; 0 while everything fits.
    pub fn left_out_exchanges(&self) -> usize {
        self.left_out
    }

    /// Bytes of conversation (the person's messages and the replies) sent with each message:
    /// one byte per window token, about a quarter of the window, next to the workspace text
    /// (`ContextBudget`, 1.5 bytes per token), so even dense text leaves room for a long reply.
    fn history_budget(&self) -> usize {
        match self.budget.window_tokens {
            Some(tokens) => tokens as usize,
            None => DEFAULT_HISTORY_BYTES,
        }
    }

    fn messages_to_send(&self, history: &[ChatMessage]) -> (Vec<ChatMessage>, usize) {
        recent_messages(history, self.history_budget())
    }

    /// `true` when a runtime is available, so [`Session::send`] can be used.
    pub fn can_chat(&self) -> bool {
        self.runtime_status.running
    }

    /// Sends one user message and returns the model's reply. The context is
    /// rebuilt for this message first (if that fails, the previous context is
    /// kept). On an error the message is dropped from the history, so the
    /// user can simply try again.
    pub fn send(&mut self, message: &str) -> Result<String> {
        self.send_streaming(message, &mut |_| {})
    }

    /// Like [`Session::send`], calling `on_piece` with each piece of the reply as the model
    /// writes it (ADR-0013). On an error the pieces already passed on are not part of any reply:
    /// the message is dropped from the history, as with `send`.
    pub fn send_streaming(
        &mut self,
        message: &str,
        on_piece: &mut dyn FnMut(&str),
    ) -> Result<String> {
        if !self.can_chat() {
            return Err(AppError::RuntimeRequestFailed(
                "no local runtime is running".to_string(),
            ));
        }

        if let Ok(context) = build_context_snapshot_within(
            &self.paths,
            Some(&self.project),
            Some(message),
            self.budget,
        ) {
            self.history[0] = ChatMessage::system(context.as_system_prompt_for(self.agent.text()));
            self.context = context;
        }

        self.history.push(ChatMessage::user(message.to_string()));
        let (messages, left_out) = self.messages_to_send(&self.history);

        match self.runtime.stream_chat(
            OLLAMA_BASE_URL,
            &self.model,
            &messages,
            self.chat_options(),
            on_piece,
        ) {
            Ok(reply) => {
                let content = reply.message.content.clone();
                self.history.push(reply.message);
                self.left_out = left_out;
                self.cut_off = reply.cut_off;
                Ok(content)
            }
            Err(error) => {
                self.history.pop();
                Err(for_runtime(error, self.runtime_kind))
            }
        }
    }

    /// Ends the session: revokes its temporary grants and returns how many
    /// there were, then stops a runtime the session started.
    pub fn close(mut self) -> Result<usize> {
        self.closed = true;
        terminate_permission_session(&self.paths, &self.project)
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        if !self.closed {
            let _ = terminate_permission_session(&self.paths, &self.project);
        }
    }
}

/// What the model is asked when drafting a session note.
const NOTE_REQUEST: &str = "Write a short Markdown note about this session for future sessions in this project. Start with a level-one heading naming the topic. Then list, as bullet points: what was discussed, what was decided or changed, open questions, and what to keep in mind next time. Use only what was actually said here. Write only the note.";

/// The implicit query used to build the very first context, before the user
/// has asked anything. Falls back to the project's display name only in the
/// unlikely case its description is empty. See
/// `specs/006-filesystem-search/research.md` Decision 4 and
/// `contracts/context-builder-integration.md` (the fix for finding I1).
fn initial_context_query(metadata: &ProjectMetadata) -> String {
    let description = metadata.description.trim();
    if description.is_empty() {
        metadata.display_name.clone()
    } else {
        description.to_string()
    }
}

/// The messages for the next request: the system message, then the most recent exchanges whose
/// text fits `budget` bytes, always including the last message. Whole exchanges are dropped
/// from the start, so the model never sees a reply without its question. Returns them with how
/// many exchanges were left out.
fn recent_messages(history: &[ChatMessage], budget: usize) -> (Vec<ChatMessage>, usize) {
    let Some((system, rest)) = history.split_first() else {
        return (Vec::new(), 0);
    };
    let mut start = rest.len();
    let mut used = 0;
    while start > 0 {
        let size = rest[start - 1].content.len();
        let is_last = start == rest.len();
        if !is_last && used + size > budget {
            break;
        }
        used += size;
        start -= 1;
    }
    // Begin on a question, not on a reply whose question no longer fits.
    while start < rest.len().saturating_sub(1) && rest[start].role != "user" {
        start += 1;
    }
    let left_out = rest[..start]
        .iter()
        .filter(|m| m.role == "assistant")
        .count();
    let mut messages = Vec::with_capacity(rest.len() - start + 1);
    messages.push(system.clone());
    messages.extend_from_slice(&rest[start..]);
    (messages, left_out)
}

#[cfg(test)]
mod recent_messages_tests {
    use super::*;

    fn chat(exchanges: usize, size: usize) -> Vec<ChatMessage> {
        let mut history = vec![ChatMessage::system("workspace notes".to_string())];
        for n in 0..exchanges {
            history.push(ChatMessage::user(format!("q{n}:{}", "x".repeat(size))));
            history.push(ChatMessage {
                role: "assistant".to_string(),
                content: format!("a{n}:{}", "y".repeat(size)),
            });
        }
        history
    }

    #[test]
    fn everything_is_sent_while_it_fits() {
        let mut history = chat(3, 10);
        history.push(ChatMessage::user("next".to_string()));
        let (messages, left_out) = recent_messages(&history, 10_000);
        assert_eq!(messages.len(), history.len());
        assert_eq!(left_out, 0);
    }

    #[test]
    fn the_oldest_exchanges_are_left_out_whole() {
        // Each exchange is about 2 x 1000 bytes; a 4500-byte budget keeps two of them.
        let mut history = chat(5, 1000);
        history.push(ChatMessage::user("next".to_string()));
        let (messages, left_out) = recent_messages(&history, 4500);
        assert_eq!(
            messages[0].role, "system",
            "the workspace notes always come first"
        );
        assert_eq!(messages[1].role, "user", "it starts on a question");
        assert!(
            messages[1].content.starts_with("q3:"),
            "{}",
            messages[1].content
        );
        assert_eq!(messages.last().map(|m| m.content.as_str()), Some("next"));
        assert_eq!(left_out, 3);
    }

    #[test]
    fn the_new_message_is_sent_even_when_it_alone_is_too_long() {
        let mut history = chat(2, 10);
        history.push(ChatMessage::user("z".repeat(50_000)));
        let (messages, left_out) = recent_messages(&history, 1000);
        assert_eq!(messages.len(), 2, "system and the new message");
        assert_eq!(left_out, 2);
    }
}

/// A missing model's download command, for the runtime in use: with Podman, the model goes into
/// the container the app runs (ADR-0016).
fn for_runtime(error: AppError, runtime: Runtime) -> AppError {
    match (error, runtime) {
        (AppError::ModelNotInstalled { model, .. }, Runtime::Podman) => {
            let pull_command = podman_model_pull_command(&model);
            AppError::ModelNotInstalled {
                model,
                pull_command,
            }
        }
        (error, _) => error,
    }
}

#[cfg(test)]
mod for_runtime_tests {
    use super::*;

    fn missing() -> AppError {
        AppError::ModelNotInstalled {
            model: "qwen3:8b".to_string(),
            pull_command: "ollama pull qwen3:8b".to_string(),
        }
    }

    #[test]
    fn the_installed_ollama_keeps_its_own_command() {
        let message = for_runtime(missing(), Runtime::Ollama).to_string();
        assert!(message.contains("`ollama pull qwen3:8b`"), "{message}");
    }

    #[test]
    fn podman_gets_the_command_for_its_container() {
        let message = for_runtime(missing(), Runtime::Podman).to_string();
        assert!(
            message.contains("`podman exec ai-workspace-ollama ollama pull qwen3:8b`"),
            "{message}"
        );
        assert!(message.starts_with("the model 'qwen3:8b' is not installed in Ollama"));
    }

    #[test]
    fn other_errors_pass_through() {
        let other = for_runtime(
            AppError::RuntimeRequestFailed("timed out".to_string()),
            Runtime::Podman,
        );
        assert!(matches!(other, AppError::RuntimeRequestFailed(_)));
    }
}

#[cfg(test)]
mod session_window_tests {
    use super::*;

    fn model(num_ctx: Option<u32>, max_window: Option<u32>) -> ModelInfo {
        ModelInfo {
            system: None,
            num_ctx,
            max_window,
        }
    }

    #[test]
    fn the_default_is_32k_within_the_models_maximum() {
        assert_eq!(session_window(None, &model(None, Some(131_072))), 32_768);
        assert_eq!(session_window(None, &model(None, Some(8_192))), 8_192);
        assert_eq!(session_window(None, &model(None, None)), 32_768);
    }

    #[test]
    fn the_project_comes_before_the_modelfile() {
        assert_eq!(
            session_window(Some(16_384), &model(Some(4_096), Some(131_072))),
            16_384
        );
        assert_eq!(
            session_window(None, &model(Some(4_096), Some(131_072))),
            4_096
        );
    }

    #[test]
    fn a_window_is_never_above_the_maximum_or_tiny() {
        assert_eq!(
            session_window(Some(200_000), &model(None, Some(131_072))),
            131_072
        );
        assert_eq!(session_window(Some(100), &model(None, None)), 2_048);
        assert_eq!(session_window(Some(0), &model(None, None)), 32_768);
    }
}
