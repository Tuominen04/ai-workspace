/**
 * A remark plugin, run after remark-math, that turns `$…$` back into plain text when it is more
 * likely money than math.
 *
 * remark-math reads any pair of single dollars as inline math, so "costs $5 and $10" would become
 * a formula. Following Pandoc's rule, inline math needs a non-space right after the opening `$`
 * and right before the closing one, and the closing `$` must not be followed by a digit. `$$…$$`
 * and math blocks are left alone.
 */

interface Point {
  offset?: number;
}

interface Node {
  type: string;
  value?: string;
  children?: Node[];
  position?: { start: Point; end: Point };
}

export function looksLikeMoney(value: string, next: string | undefined): boolean {
  return value === "" || /^\s/.test(value) || /\s$/.test(value) || (next !== undefined && /\d/.test(next));
}

function guard(node: Node, source: string) {
  if (!node.children) return;
  node.children = node.children.map((child) => {
    const position = child.position;
    const start = position?.start.offset;
    const end = position?.end.offset;
    if (child.type === "inlineMath" && position && start !== undefined && end !== undefined) {
      const raw = source.slice(start, end);
      // Only single-dollar math: `$$x$$` written inline is deliberate.
      if (!raw.startsWith("$$") && looksLikeMoney(child.value ?? "", source[end])) {
        return { type: "text", value: raw, position };
      }
      return child;
    }
    guard(child, source);
    return child;
  });
}

export default function remarkMathGuard() {
  return (tree: Node, file: { value: unknown }) => {
    guard(tree, String(file.value));
  };
}
