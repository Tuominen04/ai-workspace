import { useRef, type TextareaHTMLAttributes } from "react";

import { previewPieces } from "./draftPreview";

type Props = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "value"> & { value: string };

/**
 * The message box, with your formatting shown as you type: a layer behind the (transparent)
 * text shows **bold**, _italic_ and `code`, with their markers dimmed. The text box itself stays
 * a plain textarea, so typing, pasting, undo and Enter behave as before.
 *
 * The layer must keep every character exactly where the box draws it, so it never changes a
 * glyph's width: bold is drawn with a stroke instead of a bold face, italic is a slant of each
 * word, and code keeps the text's font with a chip behind it.
 */
export function MessageBox({ value, onScroll, ...props }: Props) {
  const layer = useRef<HTMLDivElement>(null);
  return (
    <div className="message-box">
      <div ref={layer} className="message-preview" aria-hidden="true">
        {previewPieces(value).map((piece, index) =>
          piece.kind === "text" ? (
            piece.text
          ) : piece.kind === "italic" ? (
            <span key={index} className="italic">
              {piece.text.split(/(\s+)/).map((part, i) => (i % 2 === 1 ? part : <span key={i}>{part}</span>))}
            </span>
          ) : (
            <span key={index} className={piece.kind}>
              {piece.text}
            </span>
          ),
        )}
        {/* A last empty line still takes its height, as it does in the box. */}
        {value.endsWith("\n") ? " " : null}
      </div>
      <textarea
        {...props}
        value={value}
        onScroll={(event) => {
          if (layer.current) layer.current.scrollTop = event.currentTarget.scrollTop;
          onScroll?.(event);
        }}
      />
    </div>
  );
}
