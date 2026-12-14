# Feature Specification: Context that fits (1.3)

**Feature Branch**: `[013-context-fit]`

**Created**: 2026-12-13

**Status**: Draft

**Input**: With a large model on a typical GPU, chat replies stop halfway and the project's own notes are missing from the context while Base notes fill it. Found: the app never tells Ollama how large a window to use, so Ollama uses its own default (4k tokens below 24 GiB of VRAM); the app reads the window only from a Modelfile's `num_ctx`, which most models do not set, so it shows "the model's window is unknown" and keeps the fixed 12,000-byte budget; a reply that stops because the window is full is shown as if it were complete; and the context is ordered by keyword match alone, so Base competes equally with the project. Decided with the maintainer: chats ask for a 32k-token window, never more than the model supports, adjustable per project; project notes come before Base; a project can leave out Base notes that do not apply. Decisions are recorded in ADR-0023, which amends point 4 of ADR-0012.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Replies that finish (Priority: P1)

Someone chats with a large model. The model gets a window large enough for the workspace text, the conversation and a long answer, and the context panel says how large it is.

**Why this priority**: A reply that stops halfway is the most visible failure, and the window decides everything else here.

**Independent Test**: With a model whose `/api/show` reports a `context_length` of 131072 and no `num_ctx`, open a session: the context panel says the budget comes from a 32768-token window, and every chat request carries `options.num_ctx = 32768`.

**Acceptance Scenarios**:

1. **Given** a model reporting `<arch>.context_length` in `/api/show`'s `model_info`, **When** a session opens, **Then** its window is 32768 tokens, or the model's maximum if that is smaller.
2. **Given** the project's `project.toml` sets `context_window = 8192`, **When** a session opens, **Then** the window is 8192 tokens (still never above the model's maximum).
3. **Given** the model's Modelfile sets `num_ctx` and the project sets no `context_window`, **When** a session opens, **Then** the Modelfile's value is used, never above the model's maximum: the agent's author chose it.
4. **Given** a window was chosen, **When** a message is sent or a session note is drafted, **Then** the request to Ollama carries that window as `options.num_ctx`, so Ollama really uses it.
5. **Given** Ollama cannot describe the model (`/api/show` fails), **When** a session opens, **Then** the session works as before: the fixed budget, no `num_ctx` sent, and the panel says the window is unknown.
6. **Given** a reply stops because the window is full (`done_reason` `length`) after some text, **When** it is shown, **Then** the text is kept and a note below it says the reply was cut off because the model's context window was full, in the desktop app and in the CLI.

---

### User Story 2 - The project first (Priority: P1)

The project's own notes reach the model before Base notes, with the project's README and `Knowledge/` first.

**Why this priority**: The project is what the person is working on; Base is background.

**Independent Test**: A workspace whose Base notes match the question better than the project's notes: the context still lists the project's README and Knowledge notes first, and Base notes fill only what room is left.

**Acceptance Scenarios**:

1. **Given** a question, **When** the context is built, **Then** sources are taken in tiers: the project's `README.md`, then its `Knowledge/`, then the rest of the project, then its `Session/` notes, then Base, then granted files; keyword relevance orders the notes within each tier.
2. **Given** the budget runs out, **When** a note does not fit, **Then** it is cut or left out as before (ADR-0012), so it is Base that is cut first.
3. **Given** a project with no README and an empty `Knowledge/`, **When** the context is built, **Then** the other tiers follow in order, nothing fails.

---

### User Story 3 - Leave out Base notes that do not apply (Priority: P2)

A project can leave out Base folders or notes that do not apply to it, so they never take room in its context or appear in its search.

**Why this priority**: Base is shared by every project; some of it is noise for a given one.

**Independent Test**: Set `base_exclude = ["Fedora"]` in a project's `project.toml`: no note under `Base/Fedora` appears in that project's context or search; other projects still see it.

**Acceptance Scenarios**:

1. **Given** `base_exclude` lists paths relative to `Base/` (a folder or a file), **When** the project's context or search is built, **Then** nothing under those paths is read.
2. **Given** the Overview tab of a project, **When** the person opens **Manage…** next to Base, **Then** a dialog over the blurred window, with focus inside it, shows Base as a tree of folders and Markdown notes, each with a checkbox (a folder partly left out shows as mixed); **Save** writes `base_exclude` in `project.toml` (a folder whose notes are all left out as one entry), and the next message uses it; **Cancel** or Escape changes nothing.
3. **Given** an entry that names nothing in Base, **When** the context is built, **Then** it leaves nothing out and nothing fails; an entry outside Base (absolute, or with `..`) is refused when saved.
4. **Given** a `project.toml` written by 1.0 (no `base_exclude`), **When** it is read, **Then** nothing is left out.

### Edge Cases

- A `context_window` below 2048 is raised to 2048, and one above the model's maximum is lowered to it.
- The project's own instructions in the model (`SYSTEM`) are long: they are subtracted from the workspace budget as before (ADR-0012).
- A larger window needs more memory: if Ollama cannot load the model at 32k, its error is shown as before, and the project's `context_window` can lower it.

## Requirements *(mandatory)*

- **FR-001**: The core reads the model's maximum window from `/api/show` (`model_info`, the key ending in `.context_length`) as well as the Modelfile's `num_ctx`.
- **FR-002**: A session's window is the project's `context_window`, else the Modelfile's `num_ctx`, else 32768, clamped to at least 2048 and at most the model's maximum when it is known.
- **FR-003**: Every chat request and note draft of a session with a known window sends `options.num_ctx` with it.
- **FR-004**: A reply ended by `done_reason` `length` is returned with a flag saying so; front ends show a note.
- **FR-005**: Context sources are taken in the tiers of User Story 2.
- **FR-006**: `base_exclude` in `project.toml` (default empty) is applied by `readable_sources`, so context and search agree (ADR-0014).
- **FR-007**: New `project.toml` keys have defaults; the 1.0 fixture reads unchanged (ADR-0016).
- **FR-008**: Nothing new is sent anywhere but the local runtime.

## Success Criteria

- **SC-001**: On the maintainer's machine, a question that was cut off before gets a complete answer, or a visible note saying it was cut off.
- **SC-002**: The project's README and Knowledge notes appear in the context list of every message whenever they fit the budget.
