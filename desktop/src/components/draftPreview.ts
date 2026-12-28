/**
 * What the message box's preview layer shows: the draft cut into plain text, the Markdown markers
 * (`**`, `_`, backticks), and the text they format. The preview keeps every character, so the
 * layer lines up with the text box above it character for character.
 */

export type Piece =
  | { kind: "text"; text: string }
  | { kind: "marker"; text: string }
  | { kind: "bold" | "italic" | "code"; text: string };

// One formatted span at a time, earliest first: code (any run of backticks), **bold**/__bold__,
// *italic*, or _italic_ that is not inside a word (snake_case stays plain). Like CommonMark, the
// text just inside the markers may not be a space.
const SPAN =
  /(`+)([\s\S]*?[^`])\1(?!`)|(\*\*|__)(?=\S)([\s\S]*?\S)\3|\*(?=[^\s*])([^*]*?[^\s*])\*|(?<![\p{L}\p{N}_])_(?=[^\s_])([^_]*?[^\s_])_(?![\p{L}\p{N}_])/gu;

export function previewPieces(draft: string): Piece[] {
  const pieces: Piece[] = [];
  let at = 0;
  for (const match of draft.matchAll(SPAN)) {
    const start = match.index;
    if (start > at) pieces.push({ kind: "text", text: draft.slice(at, start) });
    const [whole, ticks, code, strong, bold, italicStar, italicUnderscore] = match;
    if (ticks !== undefined && code !== undefined) {
      pieces.push({ kind: "marker", text: ticks }, { kind: "code", text: code }, { kind: "marker", text: ticks });
    } else if (strong !== undefined && bold !== undefined) {
      pieces.push({ kind: "marker", text: strong }, { kind: "bold", text: bold }, { kind: "marker", text: strong });
    } else {
      const marker = whole[0] ?? "";
      pieces.push(
        { kind: "marker", text: marker },
        { kind: "italic", text: italicStar ?? italicUnderscore ?? "" },
        { kind: "marker", text: marker },
      );
    }
    at = start + whole.length;
  }
  if (at < draft.length) pieces.push({ kind: "text", text: draft.slice(at) });
  return pieces;
}
