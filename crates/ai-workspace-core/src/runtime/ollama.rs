//! Ollama: starting it (installed or in Podman), and its HTTP API.

use super::process::child_command;
#[cfg(windows)]
use super::process::windows_job;
use super::{
    CONNECT_TIMEOUT, ChatMessage, ChatOptions, ChatReply, ModelInfo, RuntimeManager, RuntimeStatus,
};
use crate::config::{Gpu, PodmanSettings, Runtime};
use crate::error::{AppError, Result};
use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader, Read};
use std::net::{SocketAddr, TcpStream};
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

const OLLAMA_PORT: u16 = 11434;

pub const OLLAMA_BASE_URL: &str = "http://127.0.0.1:11434";

const SHOW_REQUEST_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Serialize)]
struct ChatRequest<'a> {
    model: &'a str,
    messages: &'a [ChatMessage],
    stream: bool,
    #[serde(skip_serializing_if = "ChatOptions::is_empty")]
    options: ChatOptions,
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

/// [`RuntimeManager::stream_chat`] with the wait for each next piece given, so the tests can
/// show a long answer and a stalled one without waiting minutes.
pub(super) fn stream_chat_with_wait(
    base_url: &str,
    model: &str,
    messages: &[ChatMessage],
    options: ChatOptions,
    piece_timeout: Duration,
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

    // `timeout_per_read` restarts with each read from the connection, so a silent Ollama
    // is given up on while a long answer streams as long as it needs; nothing limits the
    // whole answer (ADR-0013).
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .proxy(None)
        .timeout_connect(Some(CONNECT_TIMEOUT))
        .timeout_per_read(Some(piece_timeout))
        .http_status_as_error(false)
        .build()
        .into();
    let response = agent
        .post(&format!("{base_url}/api/chat"))
        .header("Content-Type", "application/json")
        .send(&body_bytes[..])
        .map_err(request_failed)
        .and_then(|response| checked_status(model, response))?;

    let stalled = || {
        failed(format!(
            "Ollama sent nothing for {} seconds, so the request was stopped",
            piece_timeout.as_secs()
        ))
    };

    let mut content = String::new();
    let mut role = "assistant".to_string();
    for line in BufReader::new(response.into_body().into_reader()).lines() {
        let line = line.map_err(|e| {
            if timed_out(&e) {
                stalled()
            } else {
                failed(e.to_string())
            }
        })?;
        if line.trim().is_empty() {
            continue;
        }
        let chunk: ChatChunk = serde_json::from_str(&line).map_err(|e| failed(e.to_string()))?;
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

/// Whether a read from the connection ended because nothing arrived in time. Depending on
/// the system, the socket reports this as `TimedOut` or `WouldBlock`, and ureq may wrap its
/// own timeout error in the I/O error.
fn timed_out(error: &std::io::Error) -> bool {
    matches!(
        error.kind(),
        std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock
    ) || error
        .get_ref()
        .and_then(|inner| inner.downcast_ref::<ureq::Error>())
        .is_some_and(|inner| matches!(inner, ureq::Error::Timeout(_)))
}

/// A request to Ollama that got no answer: one it refused to connect means Ollama is not
/// running (any more).
fn request_failed(error: ureq::Error) -> AppError {
    match error {
        ureq::Error::ConnectionFailed => AppError::RuntimeNotAnswering,
        ureq::Error::Io(io) if io.kind() == std::io::ErrorKind::ConnectionRefused => {
            AppError::RuntimeNotAnswering
        }
        other => runtime_error(other),
    }
}

type Response = ureq::http::Response<ureq::Body>;

/// An answer with an error status as a failure: a 404 means Ollama does not have the model,
/// said plainly with the command that downloads it (a session using Podman puts in the
/// `podman exec` form).
fn checked_status(model: &str, response: Response) -> Result<Response> {
    if response.status().as_u16() == 404 {
        return Err(AppError::ModelNotInstalled {
            model: model.to_string(),
            pull_command: format!("ollama pull {model}"),
        });
    }
    ok_status(response)
}

/// Longest error body read from Ollama; its messages are a sentence or two.
const ERROR_BODY_LIMIT: u64 = 4096;

/// An answer with an error status as a failure. Ollama says why in the body
/// (`{"error": "..."}`), for example that it could not start the model; that reason is kept,
/// since the status code alone ("status code 500") tells the person nothing they can act on.
fn ok_status(response: Response) -> Result<Response> {
    let code = response.status().as_u16();
    if code < 400 {
        return Ok(response);
    }
    let url = response
        .extensions()
        .get::<ureq::http::Uri>()
        .map(ToString::to_string);
    let mut body = String::new();
    let _ = response
        .into_body()
        .into_reader()
        .take(ERROR_BODY_LIMIT)
        .read_to_string(&mut body);
    let reason = serde_json::from_str::<ErrorBody>(&body)
        .ok()
        .map(|parsed| parsed.error.trim().to_string())
        .filter(|reason| !reason.is_empty());
    Err(AppError::RuntimeRequestFailed(match (reason, url) {
        (Some(reason), _) => format!("Ollama answered with error {code}: {reason}"),
        (None, Some(url)) => format!("{url}: status code {code}"),
        (None, None) => format!("status code {code}"),
    }))
}

/// Any other failed request.
fn runtime_error(error: ureq::Error) -> AppError {
    AppError::RuntimeRequestFailed(error.to_string())
}

/// The command that downloads `model` into the Ollama the app started in Podman.
pub fn podman_model_pull_command(model: &str) -> String {
    format!("podman exec {PODMAN_NAME} ollama pull {model}")
}

/// Stops the container this app started.
pub(super) fn stop_container() {
    let _ = podman(&["stop", "--time", "5", PODMAN_NAME]);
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

/// The agent for requests to Ollama. It never uses a proxy: `HTTP_PROXY` and the like would
/// otherwise send requests for this computer, and the workspace text in them, to the proxy.
fn local_agent() -> ureq::Agent {
    ureq::Agent::config_builder().proxy(None).build().into()
}

/// Whether an Ollama at `base_url` answers an HTTP request, the only proof it is ready.
pub fn ollama_answers_at(base_url: &str) -> bool {
    local_agent()
        .get(&format!("{base_url}/api/version"))
        .config()
        .timeout_global(Some(Duration::from_secs(1)))
        .build()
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

impl RuntimeManager {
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
}

impl RuntimeManager {
    /// The models Ollama has installed (`GET /api/tags`), sorted by name.
    pub fn installed_models(&self, base_url: &str) -> Result<Vec<String>> {
        let response = local_agent()
            .get(&format!("{base_url}/api/tags"))
            .config()
            .timeout_global(Some(SHOW_REQUEST_TIMEOUT))
            .http_status_as_error(false)
            .build()
            .call()
            .map_err(runtime_error)?;
        let text = ok_status(response)?
            .into_body()
            .read_to_string()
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
        let response = local_agent()
            .post(&format!("{base_url}/api/show"))
            .header("Content-Type", "application/json")
            .config()
            .timeout_global(Some(SHOW_REQUEST_TIMEOUT))
            .http_status_as_error(false)
            .build()
            .send(&body[..])
            .map_err(request_failed)?;
        let text = checked_status(model, response)?
            .into_body()
            .read_to_string()
            .map_err(|error| AppError::RuntimeRequestFailed(error.to_string()))?;
        let parsed: ShowResponse = serde_json::from_str(&text)
            .map_err(|error| AppError::RuntimeRequestFailed(error.to_string()))?;
        Ok(ModelInfo::from_response(parsed))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::net::TcpListener;

    /// A server that answers one chat with `pieces`, waiting `gap` before each, then keeps the
    /// connection open (silent) for `linger` before closing it.
    fn slow_server(pieces: &'static [&'static str], gap: Duration, linger: Duration) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
        let addr = listener.local_addr().expect("addr");
        thread::spawn(move || {
            let Ok((mut stream, _)) = listener.accept() else {
                return;
            };
            let mut request = Vec::new();
            let mut buffer = [0u8; 4096];
            while !request.windows(4).any(|w| w == b"\r\n\r\n") {
                match stream.read(&mut buffer) {
                    Ok(0) | Err(_) => return,
                    Ok(read) => request.extend_from_slice(&buffer[..read]),
                }
            }
            let _ = stream.write_all(
                b"HTTP/1.1 200 OK\r\nContent-Type: application/x-ndjson\r\nConnection: close\r\n\r\n",
            );
            for piece in pieces {
                thread::sleep(gap);
                let _ = stream.write_all(format!("{piece}\n").as_bytes());
                let _ = stream.flush();
            }
            thread::sleep(linger);
        });
        format!("http://{addr}")
    }

    fn user() -> [ChatMessage; 1] {
        [ChatMessage::user("hi".to_string())]
    }

    #[test]
    fn a_long_answer_streams_past_the_wait_for_a_piece() {
        // Five pieces 300 ms apart: 1.5 s in all, three times the 500 ms wait for one piece.
        let base_url = slow_server(
            &[
                r#"{"message":{"role":"assistant","content":"One "},"done":false}"#,
                r#"{"message":{"role":"assistant","content":"two "},"done":false}"#,
                r#"{"message":{"role":"assistant","content":"three "},"done":false}"#,
                r#"{"message":{"role":"assistant","content":"four"},"done":false}"#,
                r#"{"message":{"role":"assistant","content":""},"done":true}"#,
            ],
            Duration::from_millis(300),
            Duration::ZERO,
        );
        let reply = stream_chat_with_wait(
            &base_url,
            "sec",
            &user(),
            ChatOptions::default(),
            Duration::from_millis(500),
            &mut |_| {},
        )
        .expect("a long answer should not time out");
        assert_eq!(reply.message.content, "One two three four");
    }

    #[test]
    fn a_stalled_answer_is_given_up_on() {
        // One piece, then silence far longer than the wait for the next one.
        let base_url = slow_server(
            &[r#"{"message":{"role":"assistant","content":"Half"},"done":false}"#],
            Duration::ZERO,
            Duration::from_secs(10),
        );
        let started = Instant::now();
        let mut pieces = Vec::new();
        let result = stream_chat_with_wait(
            &base_url,
            "sec",
            &user(),
            ChatOptions::default(),
            Duration::from_secs(1),
            &mut |piece| pieces.push(piece.to_string()),
        );
        assert!(
            started.elapsed() < Duration::from_secs(5),
            "waited for the whole silence"
        );
        assert_eq!(pieces, ["Half"]);
        match result {
            Err(AppError::RuntimeRequestFailed(reason)) => {
                assert!(reason.contains("sent nothing for 1 seconds"), "{reason}")
            }
            other => panic!("expected a failure, got {other:?}"),
        }
    }
}
