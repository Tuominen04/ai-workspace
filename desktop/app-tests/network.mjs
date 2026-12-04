// Watches the app's network connections during the run (spec 011, "Network"): the app, and
// every process it starts (Ollama, Podman), must connect to nothing outside this machine.
// Twice a second it lists the open TCP and UDP connections (`ss`) of the processes under
// tauri-driver and keeps any whose other end is not on this machine. Sampling can miss a
// connection that opens and closes between two looks; the report says so.

import { execFile, execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";

const EVERY_MS = 500;

export function watchConnections() {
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
  const outside = new Map();

  async function look() {
    if (busy || root === null) return;
    busy = true;
    try {
      const pids = processesUnder(root);
      // Only tauri-driver itself: the app is not running between groups.
      if (pids.size <= 1) return;
      looks++;
      const listing = await new Promise((resolve) =>
        execFile("ss", ["-tunpH"], { encoding: "utf8" }, (error, stdout) => resolve(error ? "" : stdout)),
      );
      for (const line of listing.split("\n")) {
        const fields = line.trim().split(/\s+/);
        if (fields.length < 7) continue;
        const peer = fields[5];
        const owners = [...line.matchAll(/\("([^"]*)",pid=(\d+)/g)].filter(([, , pid]) => pids.has(Number(pid)));
        if (owners.length === 0 || onThisMachine(peer)) continue;
        for (const [, name] of owners) {
          const key = `${name} → ${peer}`;
          if (!outside.has(key)) outside.set(key, new Date().toISOString().slice(11, 19));
        }
      }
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
    /** Stops watching; returns the result for the report. */
    finish() {
      if (timer !== null) clearInterval(timer);
      timer = null;
      const name = "The app and what it starts connected only to this machine (connections sampled twice a second)";
      if (!available) return { name, status: "skipped", detail: "`ss` (iproute2) is not installed" };
      if (looks === 0) return { name, status: "failed", detail: "the app's processes were never seen running" };
      if (outside.size > 0) {
        const list = [...outside].map(([key, time]) => `${key} (${time} UTC)`).join("; ");
        return { name, status: "failed", detail: `connections outside this machine: ${list}` };
      }
      return { name, status: "passed" };
    },
  };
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
  const found = new Set([pid]);
  const queue = [pid];
  while (queue.length > 0) {
    for (const child of children.get(queue.shift()) ?? []) {
      if (!found.has(child)) {
        found.add(child);
        queue.push(child);
      }
    }
  }
  return found;
}

/** Whether an `ss` address (`127.0.0.1:11434`, `[::1]:80`, `*:*`) is on this machine. */
export function onThisMachine(address) {
  const host = address.replace(/:[^:\]]*$/, "").replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  return (
    host === "*" ||
    host === "0.0.0.0" ||
    host === "::" ||
    host === "::1" ||
    host.startsWith("127.") ||
    host.startsWith("::ffff:127.")
  );
}
