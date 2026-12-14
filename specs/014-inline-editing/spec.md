# Feature Specification: Edit a project in place (1.3)

**Feature Branch**: `[014-inline-editing]`

**Created**: 2026-12-14

**Status**: Draft

**Input**: The maintainer, reviewing the project Overview: the description cannot be changed; the sidebar shows folder names (`lineageos-motorola-g30`) instead of the project names; and renaming goes through a dialog. Asked for: edit the name and the description in place (hover shows an outline and an edit icon; double-click or the icon turns it into a text box, no popup), "Rename" and "Delete" without the dots, display names in the sidebar, a ⋯ button on hover for a sidebar project's menu, and double-click to rename there too. Builds on ADR-0015 (project management); no new decision is needed beyond the description becoming editable.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Rename in place (Priority: P1)

**Acceptance Scenarios**:

1. **Given** a project's Overview, **When** the pointer is over its name, **Then** the name shows a text-box outline and an edit (✎) button.
2. **Given** that, **When** the name is double-clicked, the ✎ button is pressed, or **Rename** is chosen, **Then** the name becomes a text box holding the current name, selected; Enter or leaving the box saves, Escape cancels. Saving renames as before (ADR-0015 point 7): the folder follows the name, an open chat in the project is ended first, and a hint under the box says which folder the name becomes.
3. **Given** a refused name (taken folder, reserved or invalid name), **When** it is saved, **Then** the message shows under the box and the box stays open.
4. **Given** the sidebar, **When** a project is double-clicked or **Rename** is chosen from its menu, **Then** its name becomes a text box there, with the same keys and rules.

### User Story 2 - Change the description (Priority: P1)

1. **Given** a project's Overview, **When** the pointer is over its description, **Then** it shows the same outline and ✎ button; editing works as for the name (Shift+Enter for a new line).
2. **Given** a new description is saved, **Then** `description` in `project.toml` changes; `README.md`, the person's own file after creation, is not touched. The next chat session starts its first context from the new description.
3. The change is gated by validation like the project's model.

### User Story 3 - The sidebar names projects as they are called (Priority: P2)

1. **Given** projects in the sidebar, **Then** each shows its display name (`LineageOS Motorola G30`), and the folder name when `project.toml` cannot be read.
2. **Given** the pointer is over a project (or it has focus), **Then** a ⋯ button shows; pressing it opens the project's menu (Rename, Clone, Archive, Delete; Restore and Delete for an archived project), the same as a right-click.
3. **Given** a project is selected, **Then** the Chat, Search and Permissions tabs and the Base and Delete dialogs name it by its display name too (`Start a session in Commands Only`); only paths keep the folder name.
4. Buttons and menu items that act at once or edit in place carry no "…": **Rename**, **Delete** (still confirmed in a dialog, since it moves the project to the Trash).

## Requirements *(mandatory)*

- **FR-001**: `Engine::set_project_description` sets `description` in `project.toml`: trimmed, at most 2000 characters, no control characters other than line breaks.
- **FR-002**: The workspace status lists each project with its display name, and every view names a project by it (`desktop/src/lib/projectNames.ts`).
- **FR-003**: The rename dialog is replaced by editing in place; renaming itself is unchanged.
- **FR-004**: Everything is reachable from the keyboard: the ✎ and ⋯ buttons take focus, Enter and Escape work in the text box.
