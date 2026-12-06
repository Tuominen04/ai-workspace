//! The window's WebView2 arguments keep the webview off the network (ADR-0022, FR-015 of spec
//! 012). They take effect only on Windows, but the configuration is checked everywhere.

const CONFIG: &str = include_str!("../tauri.conf.json");

fn browser_args() -> &'static str {
    let key = "\"additionalBrowserArgs\": \"";
    let start = CONFIG
        .find(key)
        .map(|at| at + key.len())
        .expect("the window should set additionalBrowserArgs");
    let rest = &CONFIG[start..];
    let end = rest
        .find("\"\n")
        .or_else(|| rest.find("\",\n"))
        .expect("additionalBrowserArgs should end on its line");
    &rest[..end]
}

#[test]
fn webview2_background_requests_are_turned_off() {
    let args = browser_args();
    for switch in [
        "--disable-background-networking",
        "--disable-component-update",
        r#"--host-resolver-rules=\"MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE *.localhost\""#,
    ] {
        assert!(args.contains(switch), "missing {switch} in {args}");
    }
}

#[test]
fn tauris_default_webview2_arguments_are_kept() {
    let args = browser_args();
    for switch in [
        "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection",
        "--autoplay-policy=no-user-gesture-required",
    ] {
        assert!(args.contains(switch), "missing {switch} in {args}");
    }
}
