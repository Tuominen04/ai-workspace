use ai_workspace_core::error::AppError;
use ai_workspace_core::runtime::{ChatMessage, ChatOptions, RuntimeManager, ollama_answers_at};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::thread;

fn spawn_mock_server(response: String) -> String {
    spawn_recording_mock_server(response).0
}

/// Like [`spawn_mock_server`], also handing over the request it received, as text.
fn spawn_recording_mock_server(response: String) -> (String, std::sync::mpsc::Receiver<String>) {
    let (sender, receiver) = std::sync::mpsc::channel();
    let listener = TcpListener::bind("127.0.0.1:0").expect("mock listener should bind");
    let addr = listener
        .local_addr()
        .expect("mock listener should have a local addr");
    thread::spawn(move || {
        if let Ok((mut stream, _)) = listener.accept() {
            let request = read_request(&mut stream);
            let _ = sender.send(String::from_utf8_lossy(&request).to_string());
            let _ = stream.write_all(response.as_bytes());
            // Close the sending side and let the client finish, rather than dropping a socket
            // with unread data: Windows answers that with a reset, which the client sees as a
            // network error before it reads the answer.
            let _ = stream.shutdown(std::net::Shutdown::Write);
            let _ = stream.read(&mut [0u8; 1024]);
        }
    });
    (format!("http://{addr}"), receiver)
}

/// Reads a whole HTTP request: the headers, then `Content-Length` bytes of body.
fn read_request(stream: &mut std::net::TcpStream) -> Vec<u8> {
    let mut request = Vec::new();
    let mut buffer = [0u8; 4096];
    loop {
        let Ok(read) = stream.read(&mut buffer) else {
            return request;
        };
        if read == 0 {
            return request;
        }
        request.extend_from_slice(&buffer[..read]);
        let Some(end) = request.windows(4).position(|w| w == b"\r\n\r\n") else {
            continue;
        };
        let headers = String::from_utf8_lossy(&request[..end]).to_ascii_lowercase();
        let length = headers
            .lines()
            .find_map(|line| line.strip_prefix("content-length:"))
            .and_then(|value| value.trim().parse::<usize>().ok())
            .unwrap_or(0);
        if request.len() >= end + 4 + length {
            return request;
        }
    }
}

#[test]
fn send_chat_message_parses_successful_response() {
    let body = r#"{"model":"qwen3.6:latest","created_at":"now","message":{"role":"assistant","content":"hello there"},"done":true}"#;
    let response = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        body.len(),
        body
    );
    let base_url = spawn_mock_server(response);

    let runtime = RuntimeManager::new();
    let messages = vec![
        ChatMessage::system("workspace context".to_string()),
        ChatMessage::user("hi".to_string()),
    ];
    let reply = runtime
        .send_chat_message(&base_url, "qwen3.6:latest", &messages)
        .expect("chat request should succeed against the mock server");

    assert_eq!(reply.role, "assistant");
    assert_eq!(reply.content, "hello there");
}

#[test]
fn send_chat_message_maps_non_200_to_runtime_request_failed() {
    let response =
        "HTTP/1.1 500 Internal Server Error\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            .to_string();
    let base_url = spawn_mock_server(response);

    let runtime = RuntimeManager::new();
    let messages = vec![ChatMessage::system("workspace context".to_string())];
    let result = runtime.send_chat_message(&base_url, "qwen3.6:latest", &messages);

    assert!(matches!(result, Err(AppError::RuntimeRequestFailed(_))));
}

// Ollama says why in the body of an error answer; the message keeps it (it said only
// "status code 500" before, which hid a broken Ollama install on openSUSE).
#[test]
fn an_error_answer_keeps_ollamas_reason() {
    let body = r#"{"error":"error starting llama-server: llama-server binary not found"}"#;
    let response = format!(
        "HTTP/1.1 500 Internal Server Error\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        body.len(),
        body
    );
    let base_url = spawn_mock_server(response);
    let messages = vec![ChatMessage::user("hello".to_string())];
    let error = RuntimeManager::new()
        .send_chat_message(&base_url, "qwen3:1.7b", &messages)
        .expect_err("a 500 answer fails the request");

    assert!(matches!(error, AppError::RuntimeRequestFailed(_)));
    let text = error.to_string();
    assert!(
        text.contains("Ollama answered with error 500: error starting llama-server: llama-server binary not found"),
        "{text}"
    );
}

// Without a readable reason the message still names the status, as before.
#[test]
fn an_error_answer_without_a_reason_names_the_status() {
    let response =
        "HTTP/1.1 500 Internal Server Error\r\nContent-Type: text/plain\r\nContent-Length: 4\r\nConnection: close\r\n\r\noops"
            .to_string();
    let base_url = spawn_mock_server(response);
    let messages = vec![ChatMessage::user("hello".to_string())];
    let text = RuntimeManager::new()
        .send_chat_message(&base_url, "qwen3:1.7b", &messages)
        .expect_err("a 500 answer fails the request")
        .to_string();

    assert!(text.contains("status code 500"), "{text}");
}

#[test]
fn send_chat_message_maps_malformed_body_to_runtime_request_failed() {
    let body = "not json";
    let response = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        body.len(),
        body
    );
    let base_url = spawn_mock_server(response);

    let runtime = RuntimeManager::new();
    let messages = vec![ChatMessage::system("workspace context".to_string())];
    let result = runtime.send_chat_message(&base_url, "qwen3.6:latest", &messages);

    assert!(matches!(result, Err(AppError::RuntimeRequestFailed(_))));
}

fn ok_json(body: &str) -> String {
    format!(
        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        body.len(),
        body
    )
}

#[test]
fn show_model_reads_the_models_instructions_and_context_window() {
    let body = r#"{"system":"You are a security advisor.\nNever weaken a firewall.","parameters":"temperature 0.3\nnum_ctx 8192","modelfile":"FROM qwen"}"#;
    let base_url = spawn_mock_server(ok_json(body));
    let info = RuntimeManager::new()
        .show_model(&base_url, "sec")
        .expect("show should succeed against the mock server");
    assert_eq!(
        info.system.as_deref(),
        Some("You are a security advisor.\nNever weaken a firewall.")
    );
    assert_eq!(info.num_ctx, Some(8192));
    assert_eq!(info.max_window, None, "no model_info was sent");
}

#[test]
fn show_model_reads_the_models_largest_window_from_model_info() {
    let body = r#"{"parameters":"temperature 0.3","model_info":{"general.architecture":"gemma3","gemma3.context_length":131072,"gemma3.embedding_length":5376}}"#;
    let base_url = spawn_mock_server(ok_json(body));
    let info = RuntimeManager::new()
        .show_model(&base_url, "big")
        .expect("show should succeed");
    assert_eq!(info.max_window, Some(131_072));
    assert_eq!(info.num_ctx, None);
}

#[test]
fn a_chat_sends_the_window_as_num_ctx() {
    let (base_url, request) = spawn_recording_mock_server(ndjson(&[
        r#"{"message":{"role":"assistant","content":"ok"},"done":true,"done_reason":"stop"}"#,
    ]));
    let reply = RuntimeManager::new()
        .stream_chat(
            &base_url,
            "big",
            &[ChatMessage::user("hi".to_string())],
            ChatOptions {
                num_ctx: Some(32_768),
            },
            &mut |_| {},
        )
        .expect("the chat should succeed");
    assert!(!reply.cut_off);
    let request = request.recv().expect("the request should be recorded");
    assert!(
        request.contains(r#""options":{"num_ctx":32768}"#),
        "{request}"
    );
}

#[test]
fn a_chat_without_a_window_sends_no_options() {
    let (base_url, request) = spawn_recording_mock_server(ndjson(&[
        r#"{"message":{"role":"assistant","content":"ok"},"done":true}"#,
    ]));
    RuntimeManager::new()
        .send_chat_message(&base_url, "big", &[ChatMessage::user("hi".to_string())])
        .expect("the chat should succeed");
    let request = request.recv().expect("the request should be recorded");
    assert!(!request.contains("options"), "{request}");
}

#[test]
fn a_reply_stopped_by_a_full_window_keeps_its_text_and_says_so() {
    let base_url = spawn_mock_server(ndjson(&[
        r#"{"message":{"role":"assistant","content":"The first half of an"},"done":false}"#,
        r#"{"message":{"role":"assistant","content":""},"done":true,"done_reason":"length"}"#,
    ]));
    let reply = RuntimeManager::new()
        .stream_chat(
            &base_url,
            "big",
            &[ChatMessage::user("hi".to_string())],
            ChatOptions::default(),
            &mut |_| {},
        )
        .expect("a cut-off reply is still a reply");
    assert_eq!(reply.message.content, "The first half of an");
    assert!(reply.cut_off);
}

#[test]
fn show_model_falls_back_to_the_system_line_in_the_modelfile() {
    let body = r#"{"parameters":"temperature 0.3","modelfile":"FROM qwen3.8:27b\nPARAMETER temperature 0.3\nSYSTEM \"\"\"\nKeep Fedora hardened.\nExplain every change.\n\"\"\"\n"}"#;
    let base_url = spawn_mock_server(ok_json(body));
    let info = RuntimeManager::new()
        .show_model(&base_url, "sec")
        .expect("show should succeed");
    assert_eq!(
        info.system.as_deref(),
        Some("Keep Fedora hardened.\nExplain every change.")
    );
    assert_eq!(info.num_ctx, None, "no num_ctx parameter was set");
}

#[test]
fn show_model_reports_a_model_without_instructions() {
    let base_url = spawn_mock_server(ok_json(r#"{"modelfile":"FROM qwen3.6"}"#));
    let info = RuntimeManager::new()
        .show_model(&base_url, "plain")
        .expect("show should succeed");
    assert_eq!(info.system, None);
}

#[test]
fn show_model_maps_an_unknown_model_to_model_not_installed() {
    // Was a generic RuntimeRequestFailed ("status code 404") until #42.
    let response =
        "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_string();
    let base_url = spawn_mock_server(response);
    let result = RuntimeManager::new().show_model(&base_url, "missing");
    assert!(matches!(
        result,
        Err(AppError::ModelNotInstalled { ref model, .. }) if model == "missing"
    ));
}

#[test]
fn other_http_errors_stay_runtime_request_failed() {
    let response =
        "HTTP/1.1 500 Internal Server Error\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            .to_string();
    let base_url = spawn_mock_server(response);
    let result = RuntimeManager::new().show_model(&base_url, "sec");
    assert!(matches!(result, Err(AppError::RuntimeRequestFailed(_))));
}

#[test]
fn installed_models_lists_names_sorted() {
    let body = r#"{"models":[{"name":"sec:latest","size":1},{"name":"qwen3.6:latest","size":2}]}"#;
    let base_url = spawn_mock_server(ok_json(body));
    let names = RuntimeManager::new()
        .installed_models(&base_url)
        .expect("tags should succeed");
    assert_eq!(names, ["qwen3.6:latest", "sec:latest"]);
}

fn ndjson(lines: &[&str]) -> String {
    let body = lines.join("\n") + "\n";
    format!(
        "HTTP/1.1 200 OK\r\nContent-Type: application/x-ndjson\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        body.len(),
        body
    )
}

#[test]
fn a_streamed_reply_arrives_in_pieces_and_is_assembled() {
    let base_url = spawn_mock_server(ndjson(&[
        r###"{"message":{"role":"assistant","content":"## My "},"done":false}"###,
        r#"{"message":{"role":"assistant","content":"Rules"},"done":false}"#,
        r#"{"message":{"role":"assistant","content":"\n1. Exact commands"},"done":false}"#,
        r#"{"message":{"role":"assistant","content":""},"done":true,"total_duration":1}"#,
    ]));
    let mut pieces = Vec::new();
    let reply = RuntimeManager::new()
        .stream_chat_message(
            &base_url,
            "sec",
            &[ChatMessage::user("rules?".to_string())],
            &mut |piece| pieces.push(piece.to_string()),
        )
        .expect("the stream should complete");
    assert_eq!(pieces, ["## My ", "Rules", "\n1. Exact commands"]);
    assert_eq!(reply.content, "## My Rules\n1. Exact commands");
    assert_eq!(reply.role, "assistant");
}

#[test]
fn an_error_in_the_stream_fails_the_request() {
    let base_url = spawn_mock_server(ndjson(&[
        r#"{"message":{"role":"assistant","content":"Half"},"done":false}"#,
        r#"{"error":"model ran out of memory"}"#,
    ]));
    let result = RuntimeManager::new().stream_chat_message(
        &base_url,
        "sec",
        &[ChatMessage::user("hi".to_string())],
        &mut |_| {},
    );
    match result {
        Err(AppError::RuntimeRequestFailed(reason)) => assert!(reason.contains("out of memory")),
        other => panic!("expected a failure, got {other:?}"),
    }
}

#[test]
fn a_stream_that_stops_before_done_fails_the_request() {
    let base_url = spawn_mock_server(ndjson(&[
        r#"{"message":{"role":"assistant","content":"Half an answ"},"done":false}"#,
    ]));
    let result = RuntimeManager::new().send_chat_message(
        &base_url,
        "sec",
        &[ChatMessage::user("hi".to_string())],
    );
    assert!(matches!(result, Err(AppError::RuntimeRequestFailed(_))));
}

fn ndjson_response(lines: &[&str]) -> String {
    let body = lines.join("\n");
    format!(
        "HTTP/1.1 200 OK\r\nContent-Type: application/x-ndjson\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        body.len(),
        body
    )
}

#[test]
fn an_empty_reply_is_a_failure_that_says_the_window_was_full() {
    // What Ollama sends when the conversation fills the window: no text, done_reason "length".
    let base_url = spawn_mock_server(ndjson_response(&[
        r#"{"message":{"role":"assistant","content":""},"done":false}"#,
        r#"{"message":{"role":"assistant","content":""},"done":true,"done_reason":"length"}"#,
    ]));
    let messages = vec![ChatMessage::user("hi".to_string())];
    match RuntimeManager::new().send_chat_message(&base_url, "sec", &messages) {
        Err(AppError::RuntimeRequestFailed(reason)) => {
            assert!(reason.contains("context window was full"), "{reason}")
        }
        other => panic!("expected a failure, got {other:?}"),
    }
}

#[test]
fn an_empty_reply_for_another_reason_is_a_failure_too() {
    let base_url = spawn_mock_server(ndjson_response(&[
        r#"{"message":{"role":"assistant","content":"  "},"done":true,"done_reason":"stop"}"#,
    ]));
    let messages = vec![ChatMessage::user("hi".to_string())];
    match RuntimeManager::new().send_chat_message(&base_url, "sec", &messages) {
        Err(AppError::RuntimeRequestFailed(reason)) => {
            assert!(reason.contains("empty reply"), "{reason}")
        }
        other => panic!("expected a failure, got {other:?}"),
    }
}

#[test]
fn a_missing_model_is_said_plainly_with_the_download_command() {
    // What Ollama answers for a model it does not have.
    let body = r#"{"error":"model 'qwen3.6:latest' not found"}"#;
    let not_found = format!(
        "HTTP/1.1 404 Not Found\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        body.len(),
        body
    );
    let messages = vec![ChatMessage::user("hi".to_string())];
    let chat = RuntimeManager::new().send_chat_message(
        &spawn_mock_server(not_found.clone()),
        "qwen3.6:latest",
        &messages,
    );
    match chat {
        Err(AppError::ModelNotInstalled {
            model,
            pull_command,
        }) => {
            assert_eq!(model, "qwen3.6:latest");
            assert_eq!(pull_command, "ollama pull qwen3.6:latest");
        }
        other => panic!("expected ModelNotInstalled, got {other:?}"),
    }

    let show = RuntimeManager::new().show_model(&spawn_mock_server(not_found), "qwen3.6:latest");
    let message = show.expect_err("a missing model").to_string();
    assert!(
        message.starts_with("the model 'qwen3.6:latest' is not installed in Ollama")
            && !message.contains("404"),
        "{message}"
    );
}

#[test]
fn a_port_that_only_accepts_is_not_a_ready_ollama() {
    // What rootless Podman's published port does before Ollama inside listens: the connection
    // is accepted, then reset without an answer.
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
    let addr = listener.local_addr().expect("addr");
    thread::spawn(move || {
        for stream in listener.incoming().take(3) {
            drop(stream);
        }
    });
    assert!(!ollama_answers_at(&format!("http://{addr}")));
}

#[test]
fn an_ollama_that_answers_is_ready() {
    let base_url = spawn_mock_server(ok_json(r#"{"version":"0.12.0"}"#));
    assert!(ollama_answers_at(&base_url));
}

#[test]
fn an_ollama_that_was_stopped_is_said_plainly() {
    // A port nothing listens on any more, as after stopping Ollama during a session.
    let closed = {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
        listener.local_addr().expect("addr")
    };
    let messages = vec![ChatMessage::user("hi".to_string())];
    let result =
        RuntimeManager::new().send_chat_message(&format!("http://{closed}"), "sec", &messages);
    match result {
        Err(error @ AppError::RuntimeNotAnswering) => {
            let text = error.to_string();
            assert!(
                text.starts_with("Ollama stopped answering") && text.contains("start it again"),
                "{text}"
            );
            assert!(!text.contains("os error"), "{text}");
        }
        other => panic!("expected RuntimeNotAnswering, got {other:?}"),
    }
}

// A program the app starts (Ollama, Podman) must not inherit files the app holds open: the
// desktop app's WebKitGTK keeps the graphics card's render device open without close-on-exec,
// and on Fedora SELinux raised an alert when rootless Podman's `pasta` received it.
#[cfg(target_os = "linux")]
#[test]
fn programs_the_app_starts_inherit_only_the_standard_streams() {
    use ai_workspace_core::runtime::child_command;
    use std::os::fd::AsRawFd;
    use std::process::Command;

    let file = std::fs::File::open(env!("CARGO_MANIFEST_PATH")).expect("open a file");
    let fd = file.as_raw_fd();
    // As a library does that opens a file without close-on-exec.
    // SAFETY: fcntl on a descriptor this test owns.
    assert_eq!(unsafe { libc::fcntl(fd, libc::F_SETFD, 0) }, 0);
    let probe = format!("test -e /proc/self/fd/{fd} && echo inherited || echo not-inherited");

    let plain = Command::new("sh")
        .args(["-c", &probe])
        .output()
        .expect("run sh");
    assert_eq!(
        String::from_utf8_lossy(&plain.stdout).trim(),
        "inherited",
        "the test's file should leak to a plain Command"
    );

    let started = child_command("sh")
        .args(["-c", &probe])
        .output()
        .expect("run sh");
    assert_eq!(
        String::from_utf8_lossy(&started.stdout).trim(),
        "not-inherited"
    );

    // A program that does not exist still fails to start, as before (std's exec-error pipe works).
    assert!(
        child_command("ai-workspace-no-such-program")
            .output()
            .is_err()
    );
}

#[test]
fn the_ollama_the_app_starts_has_cloud_features_off() {
    use ai_workspace_core::runtime::{NO_CLOUD_VAR, ollama_serve_command};
    use std::ffi::OsStr;

    let command = ollama_serve_command();
    assert_eq!(command.get_program(), "ollama");
    assert_eq!(command.get_args().collect::<Vec<_>>(), ["serve"]);
    assert_eq!(NO_CLOUD_VAR, "OLLAMA_NO_CLOUD");
    assert!(
        command
            .get_envs()
            .any(|(name, value)| name == NO_CLOUD_VAR && value == Some(OsStr::new("1"))),
        "OLLAMA_NO_CLOUD=1 is not set for ollama serve"
    );
}

// Ollama in Podman needs a virtual machine on Windows, which the app does not manage; a session
// there says so instead of starting (spec 012, FR-008).
#[cfg(windows)]
#[test]
fn podman_is_refused_on_windows_with_the_setting_named() {
    use ai_workspace_core::config::{PodmanSettings, Runtime};

    let error = RuntimeManager::new()
        .ensure_runtime(Runtime::Podman, &PodmanSettings::default())
        .expect_err("Podman is not used on Windows");
    assert!(matches!(error, AppError::PodmanNotSupported));
    let text = error.to_string();
    assert!(text.contains("runtime = \"ollama\""), "{text}");
    assert!(text.contains("Config/workspace.toml"), "{text}");
}

// Closing the job the app puts its Ollama in ends the processes in it, so Ollama's model
// runners do not outlive the session (spec 012, FR-007).
#[cfg(windows)]
#[test]
fn closing_the_job_ends_the_process_in_it() {
    use ai_workspace_core::runtime::{child_command, windows_job::Job};
    use std::time::{Duration, Instant};

    // A process that would run for half a minute, and starts one of its own (ping).
    let mut child = child_command("cmd")
        .args(["/c", "ping -n 30 127.0.0.1 >nul"])
        .spawn()
        .expect("start cmd");
    let job = Job::holding(&child).expect("a job holds the process");
    assert!(child.try_wait().expect("status").is_none(), "still running");

    drop(job);
    let deadline = Instant::now() + Duration::from_secs(10);
    while child.try_wait().expect("status").is_none() {
        assert!(Instant::now() < deadline, "the process outlived its job");
        std::thread::sleep(Duration::from_millis(100));
    }
}

/// The desktop keeps the open session behind a `Mutex` in Tauri's state and uses it from
/// command threads, so the session and the runtime it owns must be `Send` on every system;
/// a raw Windows handle in the runtime once broke that (spec 012). Checked when compiling.
#[test]
fn the_runtime_and_the_session_can_move_between_threads() {
    fn movable<T: Send>() {}
    movable::<RuntimeManager>();
    movable::<ai_workspace_core::Session>();
}
