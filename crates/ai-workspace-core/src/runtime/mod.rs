//! The local runtime the chat runs on. This module holds what a session uses, whichever
//! runtime answers; `ollama` talks to Ollama, and `process` starts programs (ADR-0028).

mod ollama;
mod process;

use crate::config::{PodmanSettings, Runtime};
use crate::error::{AppError, Result};
use serde::{Deserialize, Serialize};
use std::process::Child;
use std::time::Duration;

pub use ollama::{
    NO_CLOUD_VAR, OLLAMA_BASE_URL, PODMAN_NAME, ollama_answers_at, ollama_serve_command,
    podman_model_pull_command, podman_pull_command, podman_run_args,
};
pub use process::child_command;
#[cfg(windows)]
pub use process::windows_job;

/// How long to wait for Ollama to accept a chat request.
pub const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);

/// How long to wait for each next piece of a streamed reply. Generous, because a large model
/// may first have to be loaded into memory; there is no limit on the whole answer (ADR-0013).
pub const PIECE_TIMEOUT: Duration = Duration::from_secs(300);

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
}

impl ChatMessage {
    pub fn system(content: String) -> Self {
        Self {
            role: "system".to_string(),
            content,
        }
    }

    pub fn user(content: String) -> Self {
        Self {
            role: "user".to_string(),
            content,
        }
    }
}

/// Options sent with a chat request (Ollama's `options`). Empty options are not sent, so the
/// model's own settings apply.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
pub struct ChatOptions {
    /// The context window to run the model with, in tokens (ADR-0023).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub num_ctx: Option<u32>,
}

impl ChatOptions {
    fn is_empty(&self) -> bool {
        self.num_ctx.is_none()
    }
}

/// A whole chat reply, and whether it ended early because the window was full.
#[derive(Debug, Clone)]
pub struct ChatReply {
    pub message: ChatMessage,
    /// `true` when Ollama stopped the reply because the context window was full
    /// (`done_reason` `length`), so the text ends mid-answer (ADR-0023).
    pub cut_off: bool,
}

/// What Ollama says about a model (`POST /api/show`), as far as a session needs it.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ModelInfo {
    /// The model's own `SYSTEM` instructions from its Modelfile, if it has any.
    pub system: Option<String>,
    /// The model's context window in tokens (`num_ctx`), if its Modelfile sets one.
    pub num_ctx: Option<u32>,
    /// The largest window the model supports, in tokens (`<arch>.context_length` in
    /// `model_info`), if Ollama reports it.
    pub max_window: Option<u32>,
}

#[derive(Debug, Clone)]
pub struct RuntimeStatus {
    pub running: bool,
    pub started_here: bool,
    pub detail: String,
}

pub struct RuntimeManager {
    ollama: Option<Child>,
    /// On Windows, the job object holding the Ollama this manager started: closing it stops
    /// `ollama serve` and every model runner it started (spec 012, FR-007).
    #[cfg(windows)]
    ollama_job: Option<windows_job::Job>,
    /// Set when this manager started the Podman container, so it stops it again.
    container_started: bool,
}

impl Default for RuntimeManager {
    fn default() -> Self {
        Self::new()
    }
}

impl RuntimeManager {
    pub fn new() -> Self {
        Self {
            ollama: None,
            #[cfg(windows)]
            ollama_job: None,
            container_started: false,
        }
    }

    /// Makes sure Ollama answers on 127.0.0.1:11434: uses whatever already does, else starts
    /// it the way `runtime` says (ADR-0016).
    pub fn ensure_runtime(
        &mut self,
        runtime: Runtime,
        podman: &PodmanSettings,
    ) -> Result<RuntimeStatus> {
        match runtime {
            Runtime::Ollama => self.ensure_ollama(),
            // Podman needs a virtual machine on Windows; the app does not manage one (ADR-0020).
            Runtime::Podman if cfg!(windows) => Err(AppError::PodmanNotSupported),
            Runtime::Podman => self.ensure_podman(podman),
        }
    }

    /// Sends a chat and returns the whole reply. Streams underneath (ADR-0013), so it has the
    /// same timeouts as [`Self::stream_chat_message`]; the pieces are simply not shown.
    pub fn send_chat_message(
        &self,
        base_url: &str,
        model: &str,
        messages: &[ChatMessage],
    ) -> Result<ChatMessage> {
        self.stream_chat_message(base_url, model, messages, &mut |_| {})
    }

    /// Sends a chat with `stream: true` and calls `on_piece` with each piece of the reply as
    /// Ollama writes it, then returns the whole reply. Waits up to [`CONNECT_TIMEOUT`] to
    /// connect and up to [`PIECE_TIMEOUT`] for each next piece, with no limit on the whole
    /// answer. A stream that carries an `error`, or ends without `done`, fails the request.
    pub fn stream_chat_message(
        &self,
        base_url: &str,
        model: &str,
        messages: &[ChatMessage],
        on_piece: &mut dyn FnMut(&str),
    ) -> Result<ChatMessage> {
        self.stream_chat(base_url, model, messages, ChatOptions::default(), on_piece)
            .map(|reply| reply.message)
    }

    /// Like [`Self::stream_chat_message`], sending `options` with the request and returning
    /// whether the reply was cut off because the window was full.
    pub fn stream_chat(
        &self,
        base_url: &str,
        model: &str,
        messages: &[ChatMessage],
        options: ChatOptions,
        on_piece: &mut dyn FnMut(&str),
    ) -> Result<ChatReply> {
        ollama::stream_chat_with_wait(base_url, model, messages, options, PIECE_TIMEOUT, on_piece)
    }
}

impl Drop for RuntimeManager {
    fn drop(&mut self) {
        // The job first: it stops Ollama's model runners along with `ollama serve`.
        #[cfg(windows)]
        drop(self.ollama_job.take());
        if let Some(mut child) = self.ollama.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        // Only the container this manager started; `--rm` removes it once stopped. The
        // volume, and so the downloaded models, stays.
        if self.container_started {
            self.container_started = false;
            ollama::stop_container();
        }
    }
}
