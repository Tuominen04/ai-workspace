import "katex/dist/katex.min.css";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";

import remarkMathGuard from "./mathGuard";

/**
 * A model reply, rendered as Markdown: headings, lists, emphasis, code, tables and math.
 *
 * Math is LaTeX between `$…$` (inline) or `$$…$$` (a block), typeset by KaTeX with its fonts
 * bundled in the app (ADR-0024). Dollar amounts stay text (`mathGuard.ts`), and LaTeX KaTeX
 * cannot read is shown as it was written. KaTeX's `\href` and similar commands stay off
 * (its default `trust: false`), so math cannot add a link either.
 *
 * Raw HTML in the reply is never rendered (react-markdown's default). Links and images are
 * shown as text instead of being followed or loaded: clicking a link would navigate the app's
 * own window away, and an image would be a request to somewhere else. Everything stays on
 * this computer.
 */
const components: Components = {
  a: ({ children, href }) => (
    <span className="md-link" title={href}>
      {children}
      {href && typeof children === "string" && children !== href ? ` (${href})` : null}
    </span>
  ),
  img: ({ alt, src }) => (
    <span className="md-image">[image: {alt || (typeof src === "string" ? src : "")}]</span>
  ),
};

const remarkPlugins = [remarkGfm, remarkMath, remarkMathGuard];
const rehypePlugins: [typeof rehypeKatex, { throwOnError: false; strict: "ignore" }][] = [
  [rehypeKatex, { throwOnError: false, strict: "ignore" }],
];

export function Markdown({ text }: { text: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
}

/**
 * Only the inline Markdown you would use in a chat message: everything that would turn a line of
 * your own into a heading, list, quote, rule, link, image or HTML is switched off in the parser,
 * so those characters stay exactly as typed.
 */
const BLOCKS_AND_LINKS_OFF = {
  disable: {
    null: [
      "headingAtx",
      "setextUnderline",
      "list",
      "blockQuote",
      "thematicBreak",
      "codeIndented",
      "htmlFlow",
      "htmlText",
      "definition",
      "autolink",
      "labelStartLink",
      "labelStartImage",
      "characterReference",
    ],
  },
};

function remarkInlineOnly(this: { data: () => object }) {
  const data = this.data() as { micromarkExtensions?: unknown[] };
  (data.micromarkExtensions ??= []).push(BLOCKS_AND_LINKS_OFF);
}

/**
 * Your own message: **bold**, _italic_ and `code` (also a fenced block) are formatted, like a
 * reply; anything else stays as typed. Line breaks are kept.
 */
export function YourMessage({ text }: { text: string }) {
  return (
    <div className="markdown yours">
      <ReactMarkdown remarkPlugins={[remarkInlineOnly]}>{text}</ReactMarkdown>
    </div>
  );
}
