//! Runs the real command the way people and assistants do.

use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::process::{Child, Command, Stdio};

struct Running(Child);

impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn start(args: &[&str]) -> Running {
    let mut command = Command::new(env!("CARGO_BIN_EXE_truebore"));
    Running(command.args(args).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap())
}

#[test]
fn an_assistant_can_fire_and_compare() {
    let mut server = start(&["mcp"]);
    let mut input = server.0.stdin.take().unwrap();
    let mut output = BufReader::new(server.0.stdout.take().unwrap()).lines();
    let mut ask = |id: u64, method: &str, params: Value| -> Value {
        writeln!(input, "{}", json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params })).unwrap();
        serde_json::from_str(&output.next().unwrap().unwrap()).unwrap()
    };

    let hello = json!({ "protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": { "name": "test", "version": "0" } });
    assert_eq!(ask(1, "initialize", hello)["result"]["serverInfo"]["name"], "truebore");
    assert_eq!(ask(2, "tools/list", json!({}))["result"]["tools"].as_array().unwrap().len(), 6);

    let shot = |shot: u64| json!({ "seed": 1, "barrel": 1, "shot": shot });
    let fired = ask(3, "tools/call", json!({ "name": "fire_bullet", "arguments": shot(1) }));
    assert_eq!(fired["result"]["structuredContent"]["lands"].as_array().unwrap().len(), 6);
    assert_eq!(fired["result"]["content"][1]["mimeType"], "image/png");

    let pair = json!({ "first": shot(1), "second": shot(2) });
    let compared = ask(4, "tools/call", json!({ "name": "compare_bullets", "arguments": pair }));
    assert_eq!(compared["result"]["structuredContent"]["same_barrel"], true);
    assert!(compared["result"]["structuredContent"]["similarity"].is_number());

    let bad = json!({ "seed": 1, "barrel": 1, "settings": { "mark_height": 99 } });
    let refused = ask(5, "tools/call", json!({ "name": "make_barrel", "arguments": bad }));
    assert!(refused["error"]["message"].as_str().unwrap().contains("must be between"));

    let colt = json!({ "seed": 1, "barrel": 1, "shot": 1, "gun": "colt-1911" });
    let pair = json!({ "first": shot(1), "second": colt });
    let compared = ask(6, "tools/call", json!({ "name": "compare_bullets", "arguments": pair }));
    let answer = &compared["result"]["structuredContent"];
    assert_eq!((&answer["same_class"], &answer["same_barrel"]), (&json!(false), &json!(false)));
    assert!(answer.get("similarity").is_none());
}

#[test]
fn the_web_api_answers() {
    let mut server = start(&["serve", "--addr", "127.0.0.1:0"]);
    let mut line = String::new();
    BufReader::new(server.0.stdout.take().unwrap()).read_line(&mut line).unwrap();
    let address = line.trim().rsplit("http://").next().unwrap().to_string();
    let get = |path: &str| -> (String, Vec<u8>) {
        let mut stream = TcpStream::connect(&address).unwrap();
        write!(stream, "GET {path} HTTP/1.1\r\nHost: {address}\r\nConnection: close\r\n\r\n").unwrap();
        let mut reply = Vec::new();
        stream.read_to_end(&mut reply).unwrap();
        let split = reply.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
        (String::from_utf8_lossy(&reply[..split]).into(), reply[split + 4..].to_vec())
    };

    let (head, body) = get("/v1/bullets/1/1/1?mark_height=2");
    assert!(head.starts_with("HTTP/1.1 200"), "{head}");
    assert_eq!(serde_json::from_slice::<Value>(&body).unwrap()["simulated"], true);
    assert!(get("/v1/bullets/1/1/1/image.png").1.starts_with(b"\x89PNG"));
    assert!(get("/v1/bullets/1/1/1/lands/6/scan.x3p").1.starts_with(b"PK"));
    assert!(get("/v1/bullets/1/1/1/lands/7").0.starts_with("HTTP/1.1 404"));
    assert!(get("/v1/bullets/1/1/1/lands/9/scan.x3p?gun=hi-point-c").1.starts_with(b"PK"));
    for bad in ["mark_height=99", "mark_height=deep", "gun=musket"] {
        assert!(get(&format!("/v1/barrels/1/1?{bad}")).0.starts_with("HTTP/1.1 400"), "{bad}");
    }
    assert!(get("/v1/barrels/1/0").0.starts_with("HTTP/1.1 400"), "barrels are numbered from 1");
}

#[test]
fn firing_never_overwrites() {
    let folder = std::env::temp_dir().join(format!("truebore-test-{}", std::process::id()));
    let fire = || {
        let mut command = Command::new(env!("CARGO_BIN_EXE_truebore"));
        command
            .args(["fire", "--gun", "sw-5904", "--barrels", "1", "--shots", "1", "--out"])
            .arg(&folder)
            .output()
            .unwrap()
    };
    assert!(fire().status.success());
    assert!(folder.join("SIMULATED-barrel001-shot01/land5.x3p").exists());
    let table = std::fs::read_to_string(folder.join("lands.csv")).unwrap();
    let rows: Vec<Vec<&str>> = table.lines().map(|line| line.split(',').collect()).collect();
    assert_eq!(rows.len(), 6);
    assert!(rows.iter().all(|row| row.len() == rows[0].len()));
    assert!(!fire().status.success(), "a folder with files in it must be refused");
    std::fs::remove_dir_all(folder).unwrap();
}
