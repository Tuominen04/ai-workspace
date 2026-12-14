import { useCallback, useEffect, useRef, useState, type FormEvent, type MouseEvent } from "react";

import {
  engine,
  type ProjectDetails,
  type ProjectMoved,
  type ProjectRenamed,
  type ProjectSummary,
  type WorkspaceStatus,
} from "../lib/engine";
import { failureOf, type FailureInfo } from "../lib/failure";
import { applyTheme, isTheme, savedTheme, THEMES, themeLabel, type Theme } from "../lib/theme";
import type { Loaded } from "../lib/useLoad";
import { renameHint } from "../lib/words";
import { Failure } from "./Failure";
import { TextEditor } from "./InlineText";

type Props = {
  status: Loaded<WorkspaceStatus>;
  selected: string | null;
  /** The project with an open chat session, marked with a dot. */
  sessionProject: string | null;
  /** The selected archived project, if one is. */
  selectedArchived: string | null;
  /** Whether the sidebar shows the archived projects instead of the projects. */
  showArchived: boolean;
  onShowArchived: (show: boolean) => void;
  onSelect: (project: string | null) => void;
  onSelectArchived: (project: string) => void;
  onRefresh: () => void;
  /** A project was created: read the workspace again and select it. */
  onCreated: (project: string) => void;
  onArchived: (moved: ProjectMoved) => void;
  onRestored: (moved: ProjectMoved) => void;
  onCloned: (clone: ProjectDetails) => void;
  /** Asks to delete a project (or an archived one); the confirmation is the app's. */
  onDelete: (name: string, archived: boolean) => void;
  /** A project was renamed in place. */
  onRenamed: (renamed: ProjectRenamed) => void;
};

/** A right-click menu open on one project, at the pointer. */
type Menu = { x: number; y: number; name: string; archived: boolean };

/** The whole workspace and its projects, or the archived projects. Choosing one scopes the
 * panels to it; the workspace folder itself is shown in the whole workspace's Overview. A
 * project's right-click menu archives it; an archived project's restores it (ADR-0015). */
export function Sidebar({
  status,
  selected,
  sessionProject,
  selectedArchived,
  showArchived,
  onShowArchived,
  onSelect,
  onSelectArchived,
  onRefresh,
  onCreated,
  onArchived,
  onRestored,
  onCloned,
  onDelete,
  onRenamed,
}: Props) {
  const [menu, setMenu] = useState<Menu | null>(null);
  // The project whose name is a text box right now (spec 014).
  const [editing, setEditing] = useState<string | null>(null);
  const [failure, setFailure] = useState<FailureInfo | null>(null);
  const dismissFailure = useCallback(() => setFailure(null), []);

  function openMenu(event: MouseEvent, name: string, archived: boolean) {
    event.preventDefault();
    setFailure(null);
    // From the keyboard (context-menu key, Shift+F10) there is no pointer: use the item.
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    // The ⋯ button opens the menu under itself, as from the keyboard.
    const fromButton = (event.currentTarget as HTMLElement).classList.contains("item-more");
    const fromPointer = !fromButton && (event.clientX !== 0 || event.clientY !== 0);
    setMenu({
      x: fromPointer ? event.clientX : box.left + 16,
      y: fromPointer ? event.clientY : box.bottom,
      name,
      archived,
    });
  }

  async function run<T>(action: () => Promise<T>, done: (result: T) => void) {
    setMenu(null);
    try {
      done(await action());
    } catch (thrown) {
      setFailure(failureOf(thrown));
    }
  }

  const archivedCount = status.state === "ready" ? status.value.archived.length : 0;

  return (
    <aside className="sidebar">
      <header>
        <h1>AI Workspace</h1>
        <button type="button" className="quiet" onClick={onRefresh} title="Read the workspace again">
          Refresh
        </button>
      </header>

      {status.state === "loading" && <p className="muted">Reading the workspace…</p>}
      {status.state === "failed" && <Failure message={status.message} kind={status.kind} />}
      {status.state === "ready" && !showArchived && (
        <>
          <nav aria-label="Projects">
            <button
              type="button"
              className={selected === null && selectedArchived === null ? "item active" : "item"}
              onClick={() => onSelect(null)}
              title={status.value.root}
            >
              Whole workspace
            </button>
            <div className="label projects-label">Projects</div>
            {status.value.projects.map((project) =>
              editing === project.name ? (
                <div key={project.name} className="item-row editing">
                  <TextEditor
                    value={project.display_name}
                    label="Project name"
                    hint={(draft) => renameHint(project.name, draft)}
                    onSave={async (next) => onRenamed(await engine.project.rename(project.name, next))}
                    onDone={() => setEditing(null)}
                  />
                </div>
              ) : (
                <ProjectItem
                  key={project.name}
                  project={project}
                  active={selected === project.name}
                  session={project.name === sessionProject}
                  onSelect={() => onSelect(project.name)}
                  onRename={() => setEditing(project.name)}
                  onMenu={(event) => openMenu(event, project.name, false)}
                />
              ),
            )}
            {status.value.projects.length === 0 && (
              <p className="muted small">
                {status.value.initialized ? "No projects yet." : "No workspace in this folder yet."}
              </p>
            )}
          </nav>
          {status.value.initialized && <NewProject onCreated={onCreated} />}
        </>
      )}
      {status.state === "ready" && showArchived && (
        <nav aria-label="Archived projects">
          <button type="button" className="quiet back" onClick={() => onShowArchived(false)}>
            ← Projects
          </button>
          <div className="label projects-label">Archived</div>
          {status.value.archived.map((project) => (
            <ProjectItem
              key={project.name}
              project={project}
              active={selectedArchived === project.name}
              session={false}
              onSelect={() => onSelectArchived(project.name)}
              onMenu={(event) => openMenu(event, project.name, true)}
            />
          ))}
          {status.value.archived.length === 0 && <p className="muted small">No archived projects.</p>}
        </nav>
      )}

      {failure && <Failure message={failure.message} kind={failure.kind} onDismiss={dismissFailure} />}
      {menu && (
        <ProjectMenu
          menu={menu}
          onClose={() => setMenu(null)}
          onArchive={() => void run(() => engine.project.archive(menu.name), onArchived)}
          onClone={() => void run(() => engine.project.clone(menu.name), onCloned)}
          onDelete={() => {
            setMenu(null);
            onDelete(menu.name, menu.archived);
          }}
          onRename={() => {
            setMenu(null);
            setEditing(menu.name);
          }}
          onRestore={() => void run(() => engine.project.restore(menu.name), onRestored)}
        />
      )}

      <div className="sidebar-foot">
        {status.state === "ready" && !showArchived && archivedCount > 0 && (
          <button type="button" className="item archived-toggle" onClick={() => onShowArchived(true)}>
            Archived ({archivedCount})
          </button>
        )}
        <ThemePicker />
      </div>
    </aside>
  );
}

/** The right-click menu: Rename, Clone, Archive and Delete for a project; Restore and Delete
 * for an archived one. Closes on a
 * choice, a click elsewhere, Escape or scrolling. */
function ProjectMenu({
  menu,
  onClose,
  onArchive,
  onClone,
  onRestore,
  onDelete,
  onRename,
}: {
  menu: Menu;
  onClose: () => void;
  onArchive: () => void;
  onClone: () => void;
  onRestore: () => void;
  onDelete: () => void;
  onRename: () => void;
}) {
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    first.current?.focus();
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key !== "Escape") return;
      if (event.type === "mousedown" && (event.target as Element).closest?.(".context-menu")) return;
      onClose();
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    document.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
      document.removeEventListener("scroll", close, true);
    };
  }, [onClose]);

  return (
    <div
      className="context-menu"
      role="menu"
      aria-label={`Actions for ${menu.name}`}
      style={{ left: menu.x, top: menu.y }}
    >
      {menu.archived ? (
        <button type="button" role="menuitem" ref={first} onClick={onRestore}>
          Restore
        </button>
      ) : (
        <>
          <button type="button" role="menuitem" ref={first} onClick={onRename}>
            Rename
          </button>
          <button type="button" role="menuitem" onClick={onClone}>
            Clone
          </button>
          <button type="button" role="menuitem" onClick={onArchive}>
            Archive
          </button>
        </>
      )}
      <button type="button" role="menuitem" className="danger-item" onClick={onDelete}>
        Delete
      </button>
    </div>
  );
}

/** System, Light or Dark. Takes effect at once and is remembered on this computer. */
function ThemePicker() {
  const [theme, setTheme] = useState<Theme>(savedTheme);
  return (
    <label className="theme muted small">
      Theme
      <select
        value={theme}
        onChange={(event) => {
          const next = event.target.value;
          if (!isTheme(next)) return;
          applyTheme(next);
          setTheme(next);
        }}
      >
        {THEMES.map((option) => (
          <option key={option} value={option}>
            {themeLabel(option)}
          </option>
        ))}
      </select>
    </label>
  );
}

/** "New project": a name and an optional description, created in the workspace. */
function NewProject({ onCreated }: { onCreated: (project: string) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<FailureInfo | null>(null);
  const dismissFailure = useCallback(() => setFailure(null), []);

  if (!open) {
    return (
      <button type="button" className="quiet new-project" onClick={() => setOpen(true)}>
        + New project
      </button>
    );
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    if (name.trim() === "") return;
    setBusy(true);
    setFailure(null);
    try {
      const created = await engine.project.create(name, description);
      setOpen(false);
      setName("");
      setDescription("");
      onCreated(created.name);
    } catch (thrown) {
      setFailure(failureOf(thrown));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="new-project-form" onSubmit={create} aria-label="New project">
      <div className="label">New project</div>
      <input
        value={name}
        onChange={(event) => setName(event.target.value)}
        placeholder="Name"
        aria-label="Project name"
        autoFocus
      />
      <input
        value={description}
        onChange={(event) => setDescription(event.target.value)}
        placeholder="Description (optional)"
        aria-label="Project description"
      />
      <div className="row">
        <button type="submit" disabled={busy || name.trim() === ""}>
          {busy ? "Creating…" : "Create"}
        </button>
        <button type="button" className="quiet" onClick={() => setOpen(false)} disabled={busy}>
          Cancel
        </button>
      </div>
      {failure && <Failure message={failure.message} kind={failure.kind} onDismiss={dismissFailure} />}
    </form>
  );
}

/**
 * One project in the list: its display name, selecting it on click; double-click renames it in
 * place (archived projects are not renamed); the ⋯ button, shown on hover or focus, opens the
 * same menu as a right-click (spec 014).
 */
function ProjectItem({
  project,
  active,
  session,
  onSelect,
  onRename,
  onMenu,
}: {
  project: ProjectSummary;
  active: boolean;
  session: boolean;
  onSelect: () => void;
  onRename?: () => void;
  onMenu: (event: MouseEvent) => void;
}) {
  return (
    <div className={active ? "item-row active" : "item-row"} onContextMenu={onMenu}>
      <button
        type="button"
        className={active ? "item active" : "item"}
        onClick={onSelect}
        onDoubleClick={onRename}
        title={`${project.display_name} (${project.path})`}
      >
        {project.display_name}
        {session && <span className="dot" aria-label="session open" />}
      </button>
      <button
        type="button"
        className="item-more"
        aria-label={`More for ${project.display_name}`}
        title="More"
        onClick={onMenu}
      >
        ⋯
      </button>
    </div>
  );
}
