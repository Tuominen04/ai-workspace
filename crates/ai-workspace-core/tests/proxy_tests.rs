//! Requests to Ollama stay on this computer: proxy settings in the environment are ignored.

use ai_workspace_core::runtime::{RuntimeManager, ollama_answers_at};
use std::io::ErrorKind;
use std::net::TcpListener;
use std::process::Command;

/// Set for the copy of this test binary that runs with the proxy variables.
const CHILD: &str = "AIW_PROXY_TEST_CHILD";

#[test]
fn requests_to_ollama_ignore_the_proxy_variables() {
    if std::env::var_os(CHILD).is_some() {
        // Nothing listens here; only where the requests go matters.
        let ollama = "http://127.0.0.1:1";
        let runtime = RuntimeManager::new();
        assert!(!ollama_answers_at(ollama));
        assert!(runtime.installed_models(ollama).is_err());
        assert!(runtime.show_model(ollama, "model").is_err());
        assert!(runtime.send_chat_message(ollama, "model", &[]).is_err());
        return;
    }

    // Environment variables are read by the process, so the requests are made in a child.
    let proxy = TcpListener::bind("127.0.0.1:0").expect("bind");
    proxy.set_nonblocking(true).expect("nonblocking");
    let address = format!("http://{}", proxy.local_addr().expect("address"));
    let mut child = Command::new(std::env::current_exe().expect("test binary"));
    child
        .args(["--exact", "requests_to_ollama_ignore_the_proxy_variables"])
        .env(CHILD, "1")
        .env_remove("NO_PROXY")
        .env_remove("no_proxy");
    for name in ["HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy"] {
        child.env(name, &address);
    }

    let mut running = child.spawn().expect("child");
    // A proxy that is used gets a connection and no answer, so look while the child runs.
    let reached_proxy = loop {
        match proxy.accept() {
            Ok(_) => break true,
            Err(error) if error.kind() == ErrorKind::WouldBlock => {}
            Err(error) => panic!("accept: {error}"),
        }
        if let Some(status) = running.try_wait().expect("wait") {
            assert!(status.success(), "the child's checks failed");
            break proxy.accept().is_ok();
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
    };
    if reached_proxy {
        let _ = running.kill();
    }
    let _ = running.wait();

    assert!(!reached_proxy, "a request to Ollama went to the proxy");
}
