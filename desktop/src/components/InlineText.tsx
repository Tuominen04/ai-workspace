import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import { failureOf, type FailureInfo } from "../lib/failure";
import { Failure } from "./Failure";

type EditorProps = {
  value: string;
  /** What is being edited, for screen readers: "Project name". */
  label: string;
  multiline?: boolean;
  /** Saves the new text; a thrown failure is shown and the box stays open. */
  onSave: (next: string) => Promise<void>;
  onDone: () => void;
  /** A line under the box for the text as typed so far. */
  hint?: (draft: string) => string | null;
};

/**
 * A text box that edits `value` in place (spec 014): it opens with the text selected; Enter or
 * leaving the box saves, Escape cancels; with `multiline`, Shift+Enter starts a new line.
 * Unchanged text just closes it.
 */
export function TextEditor({
  value,
  label,
  multiline = false,
  onSave,
  onDone,
  hint,
}: EditorProps) {
  const [draft, setDraft] = useState(value);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<FailureInfo | null>(null);
  // Set once a save or cancel has started, so the blur that follows does not save again.
  const settled = useRef(false);
  const box = useRef<HTMLInputElement & HTMLTextAreaElement>(null);

  useEffect(() => {
    box.current?.focus();
    box.current?.select();
  }, []);

  async function commit() {
    if (settled.current) return;
    if (draft.trim() === value.trim()) {
      settled.current = true;
      onDone();
      return;
    }
    settled.current = true;
    setBusy(true);
    setFailure(null);
    try {
      await onSave(draft);
      onDone();
    } catch (thrown) {
      setFailure(failureOf(thrown));
      setBusy(false);
      settled.current = false;
      box.current?.focus();
    }
  }

  function cancel() {
    settled.current = true;
    onDone();
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    } else if (event.key === "Enter" && !(multiline && event.shiftKey)) {
      event.preventDefault();
      void commit();
    }
  }

  const common = {
    ref: box,
    value: draft,
    "aria-label": label,
    disabled: busy,
    onKeyDown,
    onBlur: () => void commit(),
  };
  const line = hint?.(draft);
  return (
    <span className="text-editor">
      {multiline ? (
        <textarea
          {...common}
          rows={Math.min(8, Math.max(2, draft.split("\n").length))}
          onChange={(event) => setDraft(event.target.value)}
        />
      ) : (
        <input {...common} onChange={(event) => setDraft(event.target.value)} />
      )}
      {line && <span className="muted small">{line}</span>}
      {failure && <Failure message={failure.message} kind={failure.kind} />}
    </span>
  );
}

type InlineProps = Omit<EditorProps, "onDone"> & {
  editing: boolean;
  setEditing: (editing: boolean) => void;
  /** What is shown while not editing, if not `value` itself. */
  shown?: ReactNode;
  /** Shows the text as a heading, with the ✎ button beside it rather than in it. */
  heading?: boolean;
};

/**
 * Text that can be edited in place (spec 014): hovering shows a text-box outline and a ✎
 * button; double-clicking the text or pressing ✎ opens a {@link TextEditor}.
 */
export function InlineText({
  editing,
  setEditing,
  shown,
  heading = false,
  ...editor
}: InlineProps) {
  if (editing)
    return (
      <span className={heading ? "heading-editor" : undefined}>
        <TextEditor {...editor} onDone={() => setEditing(false)} />
      </span>
    );
  const text = shown ?? editor.value;
  return (
    <span className="inline-text" onDoubleClick={() => setEditing(true)}>
      {heading ? (
        <h2 className="inline-value">{text}</h2>
      ) : (
        <span className="inline-value">{text}</span>
      )}
      <button
        type="button"
        className="edit-icon"
        aria-label={`Edit ${editor.label.toLowerCase()}`}
        title={`Edit ${editor.label.toLowerCase()}`}
        onClick={() => setEditing(true)}
      >
        ✎
      </button>
    </span>
  );
}
