use crate::config::{Gpu, PodmanSettings, Runtime};
use crate::error::{AppError, Result};
use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader, Read};
use std::net::{SocketAddr, TcpStream};
use std::process::{Child, Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

const OLLAMA_PORT: u16 = 11434;
pub const OLLAMA_BASE_URL: &str = "http://127.0.0.1:11434";
/// How long to wait for Ollama to accept a chat request.
pub const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
/// How long to wait for each next piece of a streamed reply. Generous, because a large model
/// may first have to be loaded into memory; there is no limit on the whole answer (ADR-0013).
pub const PIECE_TIMEOUT: Duration = Duration::from_secs(300);
const SHOW_REQUEST_TIMEOUT: Duration = Duration::from_secs(10);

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

#[derive(Serialize)]
struct ChatRequest<'a> {
    model: &'a str,
    messages: &'a [ChatMessage],
    stream: bool,
    #[serde(skip_serializing_if = "ChatOptions::is_empty")]
    options: ChatOptions,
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

/// One line of a streamed chat reply.
/// The body Ollama sends with an error status.
#[derive(Deserialize)]
struct ErrorBody {
    error: String,
}

#[derive(Deserialize)]
struct ChatChunk {
    #[serde(default)]
    message: Option<ChatMessage>,
    #[serde(default)]
    done: bool,
    #[serde(default)]
    error: Option<String>,
    /// Why the reply ended, on the last piece: "stop", or "length" when the window was full.
    #[serde(default)]
    done_reason: Option<String>,
}

#[derive(Serialize)]
struct ShowRequest<'a> {
    model: &'a str,
}

#[derive(Deserialize)]
struct ShowResponse {
    #[serde(default)]
    system: Option<String>,
    #[serde(default)]
    parameters: Option<String>,
    #[serde(default)]
    modelfile: Option<String>,
    /// The model's metadata; `<arch>.context_length` is its largest window.
    #[serde(default)]
    model_info: Option<serde_json::Map<String, serde_json::Value>>,
}

#[derive(Deserialize)]
struct TagsResponse {
    #[serde(default)]
    models: Vec<TagEntry>,
}

#[derive(Deserialize)]
struct TagEntry {
    name: String,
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

impl ModelInfo {
    fn from_response(response: ShowResponse) -> Self {
        let system = response
            .system
            .or_else(|| {
                response
                    .modelfile
                    .as_deref()
                    .and_then(system_from_modelfile)
            })
            .map(|text| text.trim().to_string())
            .filter(|text| !text.is_empty());
        let num_ctx = response.parameters.as_deref().and_then(|parameters| {
            parameters.lines().find_map(|line| {
                let mut words = line.split_whitespace();
                match (words.next(), words.next()) {
                    (Some("num_ctx"), Some(value)) => value.parse().ok(),
                    _ => None,
                }
            })
        });
        let max_window = response.model_info.as_ref().and_then(|info| {
            info.iter().find_map(|(key, value)| {
                if key.ends_with(".context_length") {
                    value.as_u64().and_then(|tokens| u32::try_from(tokens).ok())
                } else {
                    None
                }
            })
        });
        Self {
            system,
            num_ctx,
            max_window,
        }
    }
}

/// The `SYSTEM` text of a Modelfile, for Ollama versions that report it only inside the
/// Modelfile. Handles `SYSTEM """…"""` (possibly spanning lines) and a one-line `SYSTEM text`.
fn system_from_modelfile(modelfile: &str) -> Option<String> {
    let start = modelfile
        .lines()
        .scan(0usize, |offset, line| {
            let here = *offset;
            *offset += line.len() + 1;
            Some((here, line))
        })
        .find(|(_, line)| {
            line.trim_start()
                .to_ascii_uppercase()
                .starts_with("SYSTEM ")
        })
        .map(|(offset, line)| offset + (line.len() - line.trim_start().len()) + "SYSTEM ".len())?;
    let rest = modelfile.get(start..)?.trim_start();
    if let Some(quoted) = rest.strip_prefix("\"\"\"") {
        return quoted.find("\"\"\"").map(|end| quoted[..end].to_string());
    }
    Some(
        rest.lines()
            .next()
            .unwrap_or_default()
            .trim_matches('"')
            .to_string(),
    )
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

/// The name of the container the app starts, and of the volume that keeps its models
/// (ADR-0016). The app only ever stops or removes a container with this name.
pub const PODMAN_NAME: &str = "ai-workspace-ollama";
/// How long a freshly started container gets to answer; the first start can be slow.
const CONTAINER_READY_TIMEOUT: Duration = Duration::from_secs(30);
/// How long an `ollama serve` the app started, or one already holding the port, may take to
/// answer.
const OLLAMA_READY_TIMEOUT: Duration = Duration::from_secs(10);

/// The arguments of `podman run` for the Ollama container: detached, removed when stopped,
/// never pulling, published on 127.0.0.1 only, models in a named volume, plus the GPU's
/// devices (ADR-0016).
pub fn podman_run_args(settings: &PodmanSettings) -> Vec<String> {
    let mut args: Vec<String> = [
        "run",
        "--detach",
        "--rm",
        "--pull=never",
        "--name",
        PODMAN_NAME,
        "--publish",
        "127.0.0.1:11434:11434",
        "--volume",
        "ai-workspace-ollama:/root/.ollama",
    ]
    .iter()
    .map(|arg| arg.to_string())
    .collect();
    // With a graphics card, SELinux labelling (on by default on Fedora) keeps the process in
    // the container from using the device, and Ollama falls back to the CPU without saying so;
    // NVIDIA documents turning labelling off for such a container (ADR-0016). Only this
    // container, only with a GPU: it still sees nothing of the computer but its model volume.
    if settings.gpu != Gpu::None {
        args.push("--security-opt=label=disable".into());
    }
    match settings.gpu {
        Gpu::None => {}
        Gpu::Nvidia => args.extend(["--device".into(), "nvidia.com/gpu=all".into()]),
        Gpu::Amd => args.extend([
            "--device".into(),
            "/dev/kfd".into(),
            "--device".into(),
            "/dev/dri".into(),
        ]),
    }
    // Ollama's own calls to ollama.com (model recommendations, cloud models) stay off (ADR-0019).
    args.extend(["--env".into(), format!("{NO_CLOUD_VAR}=1")]);
    args.push(settings.image().to_string());
    args
}

/// The environment variable that keeps Ollama from contacting ollama.com on its own; set to `1`
/// for every Ollama the app starts (ADR-0019).
pub const NO_CLOUD_VAR: &str = "OLLAMA_NO_CLOUD";

/// `ollama serve` as the app starts it: with cloud features off (ADR-0019), and handing on
/// nothing but the standard streams (`child_command`).
pub fn ollama_serve_command() -> Command {
    let mut command = child_command("ollama");
    command.arg("serve").env(NO_CLOUD_VAR, "1");
    command
}

/// The command a person runs once to download the image (the app never does).
pub fn podman_pull_command(settings: &PodmanSettings) -> String {
    format!("podman pull {}", settings.image())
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

    /// Starts the Ollama container unless something already answers. Never pulls: a missing
    /// image is reported with the command that downloads it.
    pub fn ensure_podman(&mut self, settings: &PodmanSettings) -> Result<RuntimeStatus> {
        // Something holds the port: use it once it answers (a container may still be starting).
        if is_ollama_running() {
            let mut status = already_running(Runtime::Podman);
            status.running = wait_for_ollama_ready(CONTAINER_READY_TIMEOUT);
            return Ok(status);
        }
        let not_running = |detail: String| RuntimeStatus {
            running: false,
            started_here: false,
            detail,
        };

        let image = settings.image();
        match podman(&["image", "exists", image]) {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                return Ok(not_running(
                    "Podman is not installed; session continues without a local runtime"
                        .to_string(),
                ));
            }
            Err(error) => return Err(error.into()),
            Ok(false) => {
                return Ok(not_running(format!(
                    "The Ollama image {image} is not downloaded. Download it once with: {}",
                    podman_pull_command(settings)
                )));
            }
            Ok(true) => {}
        }

        // A container of ours already running is still starting up: wait for it, leave it.
        if podman(&["container", "exists", PODMAN_NAME])? {
            if container_running()? {
                return Ok(RuntimeStatus {
                    running: wait_for_ollama_ready(CONTAINER_READY_TIMEOUT),
                    started_here: false,
                    detail: format!("Using the running {PODMAN_NAME} container"),
                });
            }
            // Left over and stopped (for example after a crash): only this one is removed.
            let _ = podman(&["rm", PODMAN_NAME]);
        }

        let output = child_command("podman")
            .args(podman_run_args(settings))
            .stdin(Stdio::null())
            .output()?;
        if !output.status.success() {
            return Ok(not_running(format!(
                "Podman could not start Ollama: {}",
                String::from_utf8_lossy(&output.stderr).trim()
            )));
        }
        self.container_started = true;
        Ok(RuntimeStatus {
            running: wait_for_ollama_ready(CONTAINER_READY_TIMEOUT),
            started_here: true,
            detail: format!("Started Ollama in the {PODMAN_NAME} container for this session"),
        })
    }

    pub fn ensure_ollama(&mut self) -> Result<RuntimeStatus> {
        if is_ollama_running() {
            let mut status = already_running(Runtime::Ollama);
            status.running = wait_for_ollama_ready(OLLAMA_READY_TIMEOUT);
            return Ok(status);
        }

        match ollama_serve_command()
            .stdin(Stdio::null())
            .stdout(Stdio::inherit())
            .stderr(Stdio::inherit())
            .spawn()
        {
            Ok(child) => {
                // If the job cannot be made, Ollama still runs and is stopped as on Linux;
                // only its model runners might outlive it.
                #[cfg(windows)]
                {
                    self.ollama_job = windows_job::Job::holding(&child).ok();
                }
                self.ollama = Some(child);
                Ok(RuntimeStatus {
                    running: wait_for_ollama_ready(OLLAMA_READY_TIMEOUT),
                    started_here: true,
                    detail: "Started Ollama for this session".to_string(),
                })
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(RuntimeStatus {
                running: false,
                started_here: false,
                detail: if cfg!(windows) {
                    "Ollama is not installed (get Ollama for Windows from ollama.com); session continues without a local runtime"
                } else {
                    "Ollama is not installed; session continues without a local runtime"
                }
                .to_string(),
            }),
            Err(error) => Err(error.into()),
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
        let failed = |reason: String| AppError::RuntimeRequestFailed(reason);
        let request_body = ChatRequest {
            model,
            messages,
            stream: true,
            options,
        };
        let body_bytes = serde_json::to_vec(&request_body).map_err(|e| failed(e.to_string()))?;

        let agent = ureq::AgentBuilder::new()
            .timeout_connect(CONNECT_TIMEOUT)
            .timeout_read(PIECE_TIMEOUT)
            .build();
        let response = agent
            .post(&format!("{base_url}/api/chat"))
            .set("Content-Type", "application/json")
            .send_bytes(&body_bytes)
            .map_err(|e| request_failed(model, e))?;

        let mut content = String::new();
        let mut role = "assistant".to_string();
        for line in BufReader::new(response.into_reader()).lines() {
            let line = line.map_err(|e| failed(e.to_string()))?;
            if line.trim().is_empty() {
                continue;
            }
            let chunk: ChatChunk =
                serde_json::from_str(&line).map_err(|e| failed(e.to_string()))?;
            if let Some(error) = chunk.error {
                return Err(failed(error));
            }
            if let Some(message) = chunk.message {
                role = message.role;
                if !message.content.is_empty() {
                    on_piece(&message.content);
                    content.push_str(&message.content);
                }
            }
            if chunk.done {
                // An empty answer is a failure, not a reply: shown as one, the chat would just
                // seem to stop (it happened when a long chat filled the model's window).
                if content.trim().is_empty() {
                    return Err(failed(match chunk.done_reason.as_deref() {
                        Some("length") => {
                            "the model's context window was full, so it had no room to answer"
                                .to_string()
                        }
                        _ => "the model returned an empty reply".to_string(),
                    }));
                }
                return Ok(ChatReply {
                    message: ChatMessage { role, content },
                    cut_off: chunk.done_reason.as_deref() == Some("length"),
                });
            }
        }
        Err(failed(
            "the runtime stopped before the reply was complete".to_string(),
        ))
    }
}

impl RuntimeManager {
    /// The models Ollama has installed (`GET /api/tags`), sorted by name.
    pub fn installed_models(&self, base_url: &str) -> Result<Vec<String>> {
        let text = ureq::get(&format!("{base_url}/api/tags"))
            .timeout(SHOW_REQUEST_TIMEOUT)
            .call()
            .map_err(runtime_error)?
            .into_string()
            .map_err(|error| AppError::RuntimeRequestFailed(error.to_string()))?;
        let parsed: TagsResponse = serde_json::from_str(&text)
            .map_err(|error| AppError::RuntimeRequestFailed(error.to_string()))?;
        let mut names: Vec<String> = parsed.models.into_iter().map(|model| model.name).collect();
        names.sort();
        Ok(names)
    }

    /// Asks Ollama about `model`: its own instructions and its context window.
    pub fn show_model(&self, base_url: &str, model: &str) -> Result<ModelInfo> {
        let body = serde_json::to_vec(&ShowRequest { model })
            .map_err(|error| AppError::RuntimeRequestFailed(error.to_string()))?;
        let text = ureq::post(&format!("{base_url}/api/show"))
            .set("Content-Type", "application/json")
            .timeout(SHOW_REQUEST_TIMEOUT)
            .send_bytes(&body)
            .map_err(|error| request_failed(model, error))?
            .into_string()
            .map_err(|error| AppError::RuntimeRequestFailed(error.to_string()))?;
        let parsed: ShowResponse = serde_json::from_str(&text)
            .map_err(|error| AppError::RuntimeRequestFailed(error.to_string()))?;
        Ok(ModelInfo::from_response(parsed))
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
            let _ = podman(&["stop", "--time", "5", PODMAN_NAME]);
        }
    }
}

/// A failed request to Ollama: a 404 means it does not have the model, said plainly with the
/// command that downloads it (a session using Podman puts in the `podman exec` form).
fn request_failed(model: &str, error: ureq::Error) -> AppError {
    match error {
        ureq::Error::Transport(transport)
            if transport.kind() == ureq::ErrorKind::ConnectionFailed =>
        {
            AppError::RuntimeNotAnswering
        }
        ureq::Error::Status(404, _) => AppError::ModelNotInstalled {
            model: model.to_string(),
            pull_command: format!("ollama pull {model}"),
        },
        other => runtime_error(other),
    }
}

/// Longest error body read from Ollama; its messages are a sentence or two.
const ERROR_BODY_LIMIT: u64 = 4096;

/// Any other failed request. When Ollama answers with an error status it says why in the body
/// (`{"error": "..."}`), for example that it could not start the model; that reason is kept,
/// since the status code alone ("status code 500") tells the person nothing they can act on.
fn runtime_error(error: ureq::Error) -> AppError {
    match error {
        ureq::Error::Status(code, response) => {
            let url = response.get_url().to_string();
            let mut body = String::new();
            let _ = response
                .into_reader()
                .take(ERROR_BODY_LIMIT)
                .read_to_string(&mut body);
            let reason = serde_json::from_str::<ErrorBody>(&body)
                .ok()
                .map(|parsed| parsed.error.trim().to_string())
                .filter(|reason| !reason.is_empty());
            AppError::RuntimeRequestFailed(match reason {
                Some(reason) => format!("Ollama answered with error {code}: {reason}"),
                None => format!("{url}: status code {code}"),
            })
        }
        other => AppError::RuntimeRequestFailed(other.to_string()),
    }
}

/// A command for a program the app starts (Ollama, Podman) that passes on only its standard
/// input, output and error. Without this, the child also inherits any file the app's process
/// holds open without close-on-exec: the desktop app's WebKitGTK keeps the graphics card's
/// render device open, so rootless Podman's network helper `pasta` received it, and SELinux
/// raised an alert for an access nothing needed.
pub fn child_command(program: &str) -> Command {
    #[allow(unused_mut)]
    let mut command = Command::new(program);
    // On Windows, a console program started from the desktop app would open a console window
    // of its own; CREATE_NO_WINDOW keeps it hidden (spec 012, FR-007). Windows passes a child
    // only the handles marked inheritable, which std limits to the standard streams (FR-009).
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        // SAFETY: the closure runs in the child, between fork and exec, and only makes system
        // calls that are safe there (close_range, fcntl); it allocates nothing and takes no
        // locks. It marks the inherited files close-on-exec rather than closing them, so the
        // pipe std uses to report a failed exec keeps working.
        unsafe {
            command.pre_exec(|| {
                mark_inherited_files_close_on_exec();
                Ok(())
            });
        }
    }
    command
}

/// Marks every file descriptor above standard error close-on-exec.
#[cfg(unix)]
fn mark_inherited_files_close_on_exec() {
    // One call on Linux 5.11 and later: close_range(3, max, CLOSE_RANGE_CLOEXEC).
    #[cfg(target_os = "linux")]
    {
        const CLOSE_RANGE_CLOEXEC: libc::c_uint = 1 << 2;
        // SAFETY: a plain system call with no pointers.
        let marked =
            unsafe { libc::syscall(libc::SYS_close_range, 3u32, u32::MAX, CLOSE_RANGE_CLOEXEC) }
                == 0;
        if marked {
            return;
        }
    }
    // Older kernels: one descriptor at a time, up to a limit far above what the app opens.
    for fd in 3..4096 {
        // SAFETY: fcntl on a descriptor number; one that is not open just returns an error.
        unsafe {
            let flags = libc::fcntl(fd, libc::F_GETFD);
            if flags >= 0 && flags & libc::FD_CLOEXEC == 0 {
                libc::fcntl(fd, libc::F_SETFD, flags | libc::FD_CLOEXEC);
            }
        }
    }
}

/// The command that downloads `model` into the Ollama the app started in Podman.
pub fn podman_model_pull_command(model: &str) -> String {
    format!("podman exec {PODMAN_NAME} ollama pull {model}")
}

/// Runs a `podman` subcommand quietly and says whether it succeeded.
fn podman(args: &[&str]) -> std::io::Result<bool> {
    child_command("podman")
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|status| status.success())
}

fn container_running() -> std::io::Result<bool> {
    let output = child_command("podman")
        .args(["inspect", "--format", "{{.State.Running}}", PODMAN_NAME])
        .stdin(Stdio::null())
        .output()?;
    Ok(output.status.success() && String::from_utf8_lossy(&output.stdout).trim() == "true")
}

/// Something already answers on 127.0.0.1:11434 and is used as it is. Says which: the app's
/// own container (left running, for example started by hand), or another Ollama, which with
/// `runtime = "podman"` means the container is not what answers.
fn already_running(runtime: Runtime) -> RuntimeStatus {
    // Without Podman, or with no such container, it is not the app's container.
    let ours = container_running().unwrap_or(false);
    let detail = match (ours, runtime) {
        (true, _) => format!(
            "Using Ollama in the {PODMAN_NAME} container, which was already running (it is left running)"
        ),
        (false, Runtime::Podman) => "Using an Ollama already running on 127.0.0.1:11434, not the app's Podman container; stop it to use the container".to_string(),
        (false, Runtime::Ollama) => "Ollama is already running on 127.0.0.1:11434".to_string(),
    };
    RuntimeStatus {
        running: true,
        started_here: false,
        detail,
    }
}

fn ollama_addr() -> SocketAddr {
    SocketAddr::from(([127, 0, 0, 1], OLLAMA_PORT))
}

/// Whether something holds Ollama's port. Not proof that Ollama answers: rootless Podman opens
/// the published port as soon as the container starts, before Ollama inside listens.
fn is_ollama_running() -> bool {
    TcpStream::connect_timeout(&ollama_addr(), Duration::from_millis(200)).is_ok()
}

/// Whether an Ollama at `base_url` answers an HTTP request, the only proof it is ready.
pub fn ollama_answers_at(base_url: &str) -> bool {
    ureq::get(&format!("{base_url}/api/version"))
        .timeout(Duration::from_secs(1))
        .call()
        .is_ok()
}

/// Waits until Ollama answers, or `timeout` passes; returns whether it answers.
fn wait_for_ollama_ready(timeout: Duration) -> bool {
    let started = Instant::now();
    loop {
        if ollama_answers_at(OLLAMA_BASE_URL) {
            return true;
        }
        if started.elapsed() >= timeout {
            return false;
        }
        thread::sleep(Duration::from_millis(200));
    }
}

/// A Windows job object that ends every process in it when it is closed (spec 012, FR-007).
#[cfg(windows)]
pub mod windows_job {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use std::process::Child;
    use windows_sys::Win32::Foundation::HANDLE;
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectExtendedLimitInformation,
        SetInformationJobObject,
    };

    /// A job object that ends every process in it when dropped: with KILL_ON_JOB_CLOSE,
    /// closing the last handle to the job ends them. An `OwnedHandle`, so the job (and the
    /// `RuntimeManager` and `Session` holding it) can move between threads, as the desktop's
    /// commands need, and the handle is closed exactly once.
    pub struct Job(OwnedHandle);

    impl Job {
        /// A new job holding `child`; processes `child` starts later join it too.
        pub fn holding(child: &Child) -> std::io::Result<Self> {
            // SAFETY: plain Win32 calls on a handle this function owns from the moment it is
            // created (closed by `OwnedHandle`, also on the error paths below) and on the
            // child's own process handle.
            unsafe {
                let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
                if handle.is_null() {
                    return Err(std::io::Error::last_os_error());
                }
                let job = Job(OwnedHandle::from_raw_handle(handle));
                let raw = job.0.as_raw_handle() as HANDLE;
                let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
                limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                if SetInformationJobObject(
                    raw,
                    JobObjectExtendedLimitInformation,
                    (&raw const limits).cast(),
                    std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                ) == 0
                {
                    return Err(std::io::Error::last_os_error());
                }
                if AssignProcessToJobObject(raw, child.as_raw_handle() as HANDLE) == 0 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(job)
            }
        }
    }
}
