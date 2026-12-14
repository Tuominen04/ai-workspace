# Implementation Plan: Context that fits (1.3)

**Spec**: `specs/013-context-fit/spec.md` · **Decision**: ADR-0023

One pull request per area, in this order.

1. **The window** (User Story 1)
   - `runtime.rs`: `ModelInfo` gains `max_window` from `model_info`'s `*.context_length`; `ChatOptions { num_ctx }` sent as `options` on chat requests; `stream_chat` returns a `ChatReply` with `cut_off` set when `done_reason` is `length`. `send_chat_message`/`stream_chat_message` stay as they are for callers that need neither.
   - `workspace.rs`: `ProjectMetadata.context_window: Option<u32>` (serde default, not written when empty).
   - `session.rs`: `session_window` chooses the window (FR-002); the budget follows it; requests carry it; `last_reply_cut_off()`.
   - CLI `ui.rs` and the desktop (`ChatReply.cut_off` in `dto.rs`, a note in `ChatPanel.tsx`): show the cut-off note.
   - Tests: `runtime_tests.rs` (max window read, `options` sent, `length` flagged), `session` unit tests for the window choice, the 1.0 fixture still reads.
   - Docs: user guide (window, `context_window`), `docs/workspace-format.md`, `docs/context-builder.md`, CHANGELOG, ADR-0023.
2. **Project first** (User Story 2): `context.rs` orders by tier, then relevance; tests in `context_tests.rs`; user guide.
3. **Base exclusions** (User Story 3): `base_exclude` in `ProjectMetadata`, applied in `readable_sources`; `Engine::base_files` (the same scan as the context) and `Engine::set_base_exclusions` (gated, refuses entries outside Base) with desktop commands; a **Manage…** dialog on Overview with Base as a tree; tests; docs.
