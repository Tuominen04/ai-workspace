import { useEffect, useState } from "react";

import { failureOf, type FailureInfo } from "../lib/failure";
import { Failure } from "./Failure";

/** Text that is copied to the clipboard by clicking it; pointing at it shows a copy icon. */
export function CopyText({ text, label }: { text: string; /** What it is: "version". */ label: string }) {
  const [copied, setCopied] = useState(false);
  const [failure, setFailure] = useState<FailureInfo | null>(null);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  async function copy() {
    setFailure(null);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch (thrown) {
      setFailure(failureOf(thrown));
    }
  }

  return (
    <>
      <button
        type="button"
        className="copy-text"
        aria-label={`Copy ${label} ${text}`}
        title={`Copy ${label}`}
        onClick={() => void copy()}
      >
        {text}
        {!copied && (
          <svg className="copy-icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
            <path d="M10.5 3.5v-.5a1.5 1.5 0 0 0-1.5-1.5H3A1.5 1.5 0 0 0 1.5 3v6A1.5 1.5 0 0 0 3 10.5h.5" />
          </svg>
        )}
      </button>
      <span className="muted small" role="status">
        {copied && "Copied"}
      </span>
      {failure && <Failure message={failure.message} kind={failure.kind} />}
    </>
  );
}
