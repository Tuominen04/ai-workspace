import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import {
  buildTree,
  entriesFor,
  filesUnder,
  isExcluded,
  type BaseFolder,
} from "../lib/baseTree";
import { engine, type ProjectDetails } from "../lib/engine";
import { failureOf, type FailureInfo } from "../lib/failure";
import { useShownName } from "../lib/projectNames";
import { useLoad } from "../lib/useLoad";
import { Failure } from "./Failure";

type Props = {
  /** The project's folder name. */
  project: string;
  /** Its `base_exclude` entries now. */
  excluded: string[];
  onSaved: (details: ProjectDetails) => void;
  onCancel: () => void;
};

/**
 * Which Base notes a project reads (ADR-0023): Base as a tree of folders and Markdown files,
 * each with a checkbox. Nothing is saved until Save; Escape or Cancel leaves it as it was.
 * The window behind is blurred and focus stays inside until the dialog closes.
 */
export function BaseDialog({ project, excluded, onSaved, onCancel }: Props) {
  const shown = useShownName();
  const [files] = useLoad(() => engine.workspace.baseFiles(), project);
  const dialog = useRef<HTMLDivElement>(null);

  // Focus moves in, stays in (Tab and Shift+Tab wrap around), and goes back where it was.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const focusable = () =>
      Array.from(
        dialog.current?.querySelectorAll<HTMLElement>(
          "button, input, [tabindex='0']",
        ) ?? [],
      ).filter((element) => !element.hasAttribute("disabled"));
    focusable()[0]?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCancel();
        return;
      }
      if (event.key !== "Tab") return;
      const all = focusable();
      const first = all[0];
      const last = all[all.length - 1];
      if (!first || !last) return;
      const inside = dialog.current?.contains(document.activeElement) ?? false;
      if (event.shiftKey && (document.activeElement === first || !inside)) {
        event.preventDefault();
        last.focus();
      } else if (
        !event.shiftKey &&
        (document.activeElement === last || !inside)
      ) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      before?.focus();
    };
  }, [onCancel]);

  // Once the files arrive, move focus to the tree rather than leaving it on Cancel.
  useEffect(() => {
    if (files.state === "ready")
      dialog.current?.querySelector<HTMLElement>(".base-tree input")?.focus();
  }, [files.state]);

  // On the page itself, so no ancestor can clip or offset the overlay.
  return createPortal(
    <div className="overlay blurred">
      <div
        ref={dialog}
        className="dialog wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="base-title"
      >
        <h2 id="base-title">Base notes for {shown(project)}</h2>
        <p className="muted small">
          Unchecked notes and folders are left out of this project's chats and
          search. Other projects still read them.
        </p>
        {files.state === "loading" && <p className="muted">Reading Base…</p>}
        {files.state === "failed" && (
          <Failure message={files.message} kind={files.kind} />
        )}
        {files.state === "ready" ? (
          <BaseForm
            project={project}
            files={files.value}
            excluded={excluded}
            onSaved={onSaved}
            onCancel={onCancel}
          />
        ) : (
          <div className="row">
            <button type="button" className="quiet" onClick={onCancel}>
              Cancel
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

function BaseForm({
  project,
  files,
  excluded,
  onSaved,
  onCancel,
}: {
  project: string;
  files: string[];
  excluded: string[];
  onSaved: (details: ProjectDetails) => void;
  onCancel: () => void;
}) {
  const root = useMemo(() => buildTree(files), [files]);
  const [left, setLeft] = useState(
    () => new Set(files.filter((f) => isExcluded(f, excluded))),
  );
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<FailureInfo | null>(null);

  const setAll = (paths: string[], read: boolean) =>
    setLeft((now) => {
      const next = new Set(now);
      for (const path of paths) {
        if (read) next.delete(path);
        else next.add(path);
      }
      return next;
    });

  async function save() {
    setBusy(true);
    setFailure(null);
    try {
      onSaved(
        await engine.project.setBaseExclude(
          project,
          entriesFor(root, left, excluded),
        ),
      );
    } catch (thrown) {
      setFailure(failureOf(thrown));
      setBusy(false);
    }
  }

  return (
    <>
      {files.length === 0 ? (
        <p className="muted">Base has no Markdown notes yet.</p>
      ) : (
        <ul className="base-tree" role="tree" aria-label="Base">
          {root.folders.map((folder) => (
            <FolderItem
              key={folder.path}
              folder={folder}
              left={left}
              setAll={setAll}
            />
          ))}
          {root.files.map((file) => (
            <FileItem key={file} file={file} left={left} setAll={setAll} />
          ))}
        </ul>
      )}
      <p className="muted small" aria-live="polite">
        {left.size === 0
          ? `All ${files.length} Base notes are read.`
          : `${left.size} of ${files.length} Base notes left out.`}
      </p>
      <div className="row">
        <button type="button" onClick={() => void save()} disabled={busy}>
          {busy ? "Saving…" : "Save"}
        </button>
        <button
          type="button"
          className="quiet"
          onClick={() => setAll(files, true)}
          disabled={busy}
        >
          Read all
        </button>
        <button
          type="button"
          className="quiet"
          onClick={onCancel}
          disabled={busy}
        >
          Cancel
        </button>
      </div>
      {failure && <Failure message={failure.message} kind={failure.kind} />}
    </>
  );
}

type ItemProps = {
  left: Set<string>;
  setAll: (paths: string[], read: boolean) => void;
};

function FolderItem({
  folder,
  left,
  setAll,
}: ItemProps & { folder: BaseFolder }) {
  const under = useMemo(() => filesUnder(folder), [folder]);
  const leftOut = under.filter((file) => left.has(file)).length;
  const all = leftOut === 0;
  const none = leftOut === under.length;
  // Open from the start where only part of the folder is left out, so it can be seen.
  const [open, setOpen] = useState(!all && !none);
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (box.current) box.current.indeterminate = !all && !none;
  }, [all, none]);

  return (
    <li role="treeitem" aria-expanded={open} aria-selected={false}>
      <div className="base-row">
        <button
          type="button"
          className="tree-toggle"
          aria-label={`${open ? "Close" : "Open"} ${folder.name}`}
          onClick={() => setOpen((now) => !now)}
        >
          {open ? "▾" : "▸"}
        </button>
        <label>
          <input
            ref={box}
            type="checkbox"
            checked={all}
            aria-label={folder.name}
            onChange={() => setAll(under, !all)}
          />
          <span className="folder-name">{folder.name}/</span>
          <span className="muted small">
            {" "}
            {countText(under.length, leftOut)}
          </span>
        </label>
      </div>
      {open && (
        <ul role="group">
          {folder.folders.map((child) => (
            <FolderItem
              key={child.path}
              folder={child}
              left={left}
              setAll={setAll}
            />
          ))}
          {folder.files.map((file) => (
            <FileItem key={file} file={file} left={left} setAll={setAll} />
          ))}
        </ul>
      )}
    </li>
  );
}

function FileItem({ file, left, setAll }: ItemProps & { file: string }) {
  const name = file.split("/").pop() ?? file;
  const read = !left.has(file);
  return (
    <li role="treeitem" aria-selected={false}>
      <label className="base-row file">
        <input
          type="checkbox"
          checked={read}
          aria-label={file}
          onChange={() => setAll([file], !read)}
        />
        {name}
      </label>
    </li>
  );
}

function countText(total: number, leftOut: number): string {
  const notes = total === 1 ? "1 note" : `${total} notes`;
  return leftOut === 0 ? notes : `${notes}, ${leftOut} left out`;
}
