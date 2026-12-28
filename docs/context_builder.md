# Context builder

What the model is given with each message, built from the workspace's files. The model never
reads files itself: the app reads them, within the permissions and a size budget, and sends the
text with the message. The code is `crates/ai-workspace-core/src/context.rs`; search
(`search.rs`) reads exactly the same files.

## What is read (ADR-0014)

`context::readable_sources` defines it once, for both chat context and search:

- Markdown in all of `Base/` and in the whole selected project folder
  (`Knowledge/`, `Specs/`, `Resources/`, `Session/`, and the project's top
  level), three levels deep;
- the session's active temporary grants: a granted `.md` file, or the `.md`
  files in a granted folder, two levels deep, shown as "Granted".

The block list and the budget apply to all of it. A grant counts from the
next message and stops counting when it is revoked or the session ends.

## Which files come first

The context is rebuilt for every message, from all readable files, ordered by how well they
match what was asked (the same keyword scoring as **Search**). The first context, before
anything is asked, is built the same way from the project's description. Without any text to
match, the order is fixed: the project's files, then Base, then the project's `Session/`
notes, then granted files. Nothing is loaded "always": a file is in the context only while it
is among the most relevant ones that fit.

## Files that are never read (ADR-0012)

Context and search read only Markdown, and skip any file or folder whose name
looks like a secret, even inside granted folders: `*.key`, `*.pem`, `*.p12`,
`*.kdbx`, `id_rsa*`, `id_ed25519*`, `.env*`, and any name containing `secret`,
`password` or `token` (case-insensitive). A folder with such a name is not
entered at all. A session lists what it skipped (the CLI's summary, the
desktop chat's context list), so nothing disappears silently. The rule lives
in `looks_like_secret` in `workspace.rs`.

## How much fits (ADR-0012, ADR-0023)

A chat session chooses its context window and sends it to Ollama as
`options.num_ctx` with every request, so Ollama really runs the model with it
(without it, Ollama uses its own default, 4k tokens below 24 GiB of VRAM). The
window is the project's `context_window` in `project.toml`, else the model's
Modelfile `num_ctx`, else 32,768 tokens; at least 2,048 and never more than the
model's maximum, which Ollama reports as `<arch>.context_length` in `/api/show`.

Workspace text gets 1.5 bytes per window token, minus the model's own
instructions, and up to one source per 1,500 bytes (between 8 and 32). An
8,192-token window gets about 12 kB, a 32,768-token window about 48 kB. When
Ollama cannot describe the model, the window is unknown: no window is sent and
the fixed 12,000 bytes and 8 sources apply.

A project's `base_exclude` (in `project.toml`) leaves Base folders or files out
of its context and search: `readable_sources` drops them, so both agree.

Sources are taken in tiers (ADR-0023): the project's `README.md`, its
`Knowledge/`, the rest of the project, its `Session/` notes, Base, then granted
files. Within a tier, relevance to the message decides the order (path order
without a query). They are taken while they fit. The first one that does
not fit is cut at a line break, if at least 512 bytes of it fit, and the text
says so: `[truncated: N of M bytes shown]`. Smaller files later in the order can
still fit whole. Sessions show the budget and any cut file (the CLI summary,
the desktop chat's context list).

## The conversation

Each message also sends the conversation so far, after the workspace text. It gets about a
quarter of the model's window (one byte per `num_ctx` token; 10,000 bytes when the window is
unknown), leaving room for a long reply even with dense text. When it no longer fits, whole exchanges are left out from the
start: the newest message always goes, and the model never sees a reply without its question.
The desktop chat says how many earlier exchanges are no longer seen. A reply that stops
because the window filled up (`done_reason` `length`) keeps its text, and both front ends add a
note that it was cut off. A reply that comes back
empty (Ollama's answer when the window was full) is a failure with **Retry**, never an empty
answer.
