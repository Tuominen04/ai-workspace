// Watches the app's network connections during the run (spec 011, "Network"): the app, and
// every process it starts (Ollama, Podman), must connect to nothing outside this machine.
// Twice a second it lists the open TCP and UDP connections (`ss`) of the processes under
// tauri-driver, and those inside the app's Ollama container (which Podman runs outside the
// app's process tree, in a network of its own), and keeps any whose other end is not on this
// machine, with the check that was running. Sampling can miss a connection that opens and
// closes between two looks; the report says so.
//
// On Windows (spec 012) one PowerShell stays running for the whole run and lists, about once
// a second, the processes (Get-CimInstance Win32_Process) and the TCP connections
// (Get-NetTCPConnection) with the process that owns each. Windows does not record the other
// end of a UDP socket, so there only TCP is watched; there is no container to look into.

import { execFile, execFileSync, spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { createInterface } from "node:readline";
import { WINDOWS } from "./platform.mjs";

const EVERY_MS = 500;
const CONTAINER = "ai-workspace-ollama";
// Ollama's port in the container: connections to it are the app's requests coming in.
const OLLAMA_PORT = "11434";

export function watchConnections() {
  if (WINDOWS) return watchOnWindows();
  let available = true;
  try {
    execFileSync("sh", ["-c", "command -v ss"], { stdio: "ignore" });
  } catch {
    available = false;
  }
  let root = null;
  let timer = null;
  let busy = false;
  let looks = 0;
  let during = "";
  const outside = new Map();
  const note = (who, peer) => {
    const key = `${who} → ${peer}`;
    if (!outside.has(key)) outside.set(key, `${new Date().toISOString().slice(11, 19)} UTC${during ? `, during "${during}"` : ""}`);
  };

  async function look() {
    if (busy || root === null) return;
    busy = true;
    try {
      const pids = processesUnder(root);
      // Only tauri-driver itself: the app is not running between groups.
      if (pids.size <= 1) return;
      looks++;
      const listing = await run("ss", ["-tunpH"]);
      for (const line of listing.split("\n")) {
        const fields = line.trim().split(/\s+/);
        if (fields.length < 7) continue;
        const peer = fields[5];
        const owners = [...line.matchAll(/\("([^"]*)",pid=(\d+)/g)].filter(([, , pid]) => pids.has(Number(pid)));
        if (owners.length === 0 || onThisMachine(peer)) continue;
        for (const [, name] of owners) note(name, peer);
      }
      for (const peer of await containerPeers()) note(`the ${CONTAINER} container`, peer);
    } finally {
      busy = false;
    }
  }

  return {
    /** Watches the processes under `pid` (tauri-driver, which starts the app) from now on. */
    follow(pid) {
      root = pid;
      if (available && timer === null) timer = setInterval(look, EVERY_MS);
    },
    /** Names the check now running, for the report. */
    during(name) {
      during = name;
    },
    /** Stops watching; returns the result for the report. */
    finish() {
      if (timer !== null) clearInterval(timer);
      timer = null;
      const name = "The app and what it starts connected only to this machine (connections sampled twice a second)";
      if (!available) return { name, status: "skipped", detail: "`ss` (iproute2) is not installed" };
      if (looks === 0) return { name, status: "failed", detail: "the app's processes were never seen running" };
      if (outside.size > 0) {
        const list = [...outside].map(([key, when]) => `${key} (${when})`).join("; ");
        return { name, status: "failed", detail: `connections outside this machine: ${list}` };
      }
      return { name, status: "passed" };
    },
  };
}

/**
 * The Windows watch: the same interface and report as on Linux. A look counts once the app's
 * webview (msedgewebview2.exe) runs under tauri-driver, so the time between groups is not
 * counted.
 */
function watchOnWindows() {
  const script = `
    while ($true) {
      $processes = @(Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.Name)" })
      $tcp = @(Get-NetTCPConnection -ErrorAction SilentlyContinue | ForEach-Object { "$($_.OwningProcess) $($_.RemotePort) $($_.RemoteAddress)" })
      $line = ConvertTo-Json -Compress -InputObject @{ p = $processes; t = $tcp }
      try { [Console]::Out.WriteLine($line); [Console]::Out.Flush() } catch { exit }
      Start-Sleep -Milliseconds ${EVERY_MS}
    }`;
  let root = null;
  let child = null;
  let looks = 0;
  let during = "";
  const outside = new Map();
  // Host names Windows looked up for the outside addresses (its DNS cache), found while the
  // entry is still cached: "150.171.27.11" → "www.bing.com".
  const hosts = new Map();
  const nameOf = (address) => {
    if (hosts.has(address)) return;
    hosts.set(address, "");
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", "Get-DnsClientCache | Where-Object Data -eq $env:AIW_ADDRESS | Select-Object -ExpandProperty Entry -Unique"],
      { encoding: "utf8", timeout: 15_000, windowsHide: true, env: { ...process.env, AIW_ADDRESS: address } },
      (error, stdout) => {
        const names = error ? [] : stdout.split(/\r?\n/).map((name) => name.trim()).filter(Boolean);
        if (names.length > 0) hosts.set(address, names.join(", "));
      },
    );
  };

  function look(line) {
    if (root === null) return;
    let sample;
    try {
      sample = JSON.parse(line);
    } catch {
      return;
    }
    const children = new Map();
    const names = new Map();
    // "pid parent name" and "pid port address": strings, as Windows PowerShell's JSON can
    // mangle nested arrays.
    for (const entry of sample.p ?? []) {
      const [pid, parent] = String(entry).split(" ", 2).map(Number);
      const name = String(entry).split(" ").slice(2).join(" ");
      names.set(pid, name);
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent).push(pid);
    }
    const pids = descendants(root, children);
    if (![...pids].some((pid) => /^msedgewebview2\.exe$/i.test(names.get(pid) ?? ""))) return;
    looks++;
    for (const entry of sample.t ?? []) {
      const [pid, port, address] = String(entry).split(" ");
      if (!pids.has(Number(pid))) continue;
      const peer = String(address).includes(":") ? `[${address}]:${port}` : `${address}:${port}`;
      if (onThisMachine(peer)) continue;
      const key = `${names.get(Number(pid)) ?? `pid ${pid}`} → ${peer}`;
      if (!outside.has(key)) {
        outside.set(key, { address, when: `${new Date().toISOString().slice(11, 19)} UTC${during ? `, during "${during}"` : ""}` });
        nameOf(address);
      }
    }
  }

  return {
    follow(pid) {
      root = pid;
      if (child !== null) return;
      child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
        stdio: ["ignore", "pipe", "ignore"],
        windowsHide: true,
      });
      child.on("error", () => {
        child = null;
      });
      createInterface({ input: child.stdout }).on("line", look);
    },
    during(name) {
      during = name;
    },
    finish() {
      if (child !== null) child.kill();
      child = null;
      const name = "The app and what it starts connected only to this machine (TCP connections, sampled about once a second)";
      if (looks === 0) return { name, status: "failed", detail: "the app's processes were never seen running (is PowerShell available?)" };
      if (outside.size > 0) {
        const list = [...outside]
          .map(([key, { address, when }]) => `${key}${hosts.get(address) ? ` (${hosts.get(address)})` : ""} (${when})`)
          .join("; ");
        return { name, status: "failed", detail: `connections outside this machine: ${list}` };
      }
      return { name, status: "passed" };
    },
  };
}

/** `pid` and every process under it, given each process's children. */
function descendants(pid, children) {
  const found = new Set([pid]);
  const queue = [pid];
  while (queue.length > 0) {
    for (const next of children.get(queue.shift()) ?? []) {
      if (!found.has(next)) {
        found.add(next);
        queue.push(next);
      }
    }
  }
  return found;
}

/** The other ends of the connections the app's Ollama container opened, when it runs. */
async function containerPeers() {
  const pid = (await run("podman", ["inspect", "--format", "{{.State.Pid}}", CONTAINER])).trim();
  if (!/^[1-9]\d*$/.test(pid)) return [];
  // Its network is its own: enter it to list it. Rootless Podman owns it in its user namespace.
  const enter = ["nsenter", "--target", pid, "--net", "ss", "-tunH"];
  const listing = process.getuid() === 0 ? await run(enter[0], enter.slice(1)) : await run("podman", ["unshare", ...enter]);
  const peers = [];
  for (const line of listing.split("\n")) {
    const fields = line.trim().split(/\s+/);
    if (fields.length < 6) continue;
    const [local, peer] = [fields[4], fields[5]];
    // Requests coming in to Ollama are the app's; only connections Ollama opens count.
    if (local.endsWith(`:${OLLAMA_PORT}`) || onThisMachine(peer)) continue;
    peers.push(peer);
  }
  return peers;
}

/** Runs a program; its output, or "" when it fails or is missing. */
function run(program, args) {
  return new Promise((resolve) =>
    execFile(program, args, { encoding: "utf8", timeout: 5000 }, (error, stdout) => resolve(error ? "" : stdout)),
  );
}

/** `pid` and every process descended from it, read from /proc. */
function processesUnder(pid) {
  const children = new Map();
  for (const entry of readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) continue;
    let stat;
    try {
      stat = readFileSync(`/proc/${entry}/stat`, "utf8");
    } catch {
      continue; // Gone since the listing.
    }
    // The name is in parentheses and may hold spaces; the parent's pid is the 2nd field after it.
    const parent = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(Number(entry));
  }
  return descendants(pid, children);
}

/**
 * Whether an `ss` address (`127.0.0.1:11434`, `[::1]:80`, `*:*`) is on this machine: a loopback
 * address, or one of this machine's own addresses (`own`). Rootless Podman's network (pasta)
 * gives the container the machine's own address, so the app's requests to the container's
 * Ollama can show up there with that address.
 */
export function onThisMachine(address, own = ownAddresses()) {
  const host = address.replace(/:[^:\]]*$/, "").replace(/^\[|\]$/g, "").replace(/%.*$/, "").replace(/^::ffff:/, "");
  return (
    host === "*" ||
    host === "0.0.0.0" ||
    host === "::" ||
    host === "::1" ||
    host.startsWith("127.") ||
    own.has(host)
  );
}

/** This machine's own addresses, from its network interfaces. */
function ownAddresses() {
  const found = new Set();
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) found.add(entry.address.replace(/%.*$/, ""));
  }
  return found;
}
