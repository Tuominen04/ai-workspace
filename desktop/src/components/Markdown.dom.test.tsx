// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Markdown, PlainText } from "./Markdown";

const html = (text: string) => renderToStaticMarkup(<Markdown text={text} />);

describe("Markdown replies", () => {
  it("renders headings, lists, emphasis and code", () => {
    const out = html("## My Rules\n\n1. **Exact commands** like `dnf`\n2. *Be direct*\n");
    expect(out).toContain("<h2>My Rules</h2>");
    expect(out).toContain("<ol>");
    expect(out).toContain("<strong>Exact commands</strong>");
    expect(out).toContain("<code>dnf</code>");
    expect(out).toContain("<em>Be direct</em>");
  });

  it("renders tables and fenced code", () => {
    const out = html("| Port | State |\n| --- | --- |\n| 22 | open |\n\n```\nfirewall-cmd --list-all\n```\n");
    expect(out).toContain("<table>");
    expect(out).toContain("<td>22</td>");
    expect(out).toContain("<pre><code>firewall-cmd --list-all");
  });

  it("never renders raw HTML from a reply", () => {
    const out = html('Hello <script>alert(1)</script> <img src="http://example.com/x.png">');
    expect(out).not.toContain("<script");
    expect(out).not.toContain("<img");
  });

  it("shows links and images as text instead of following or loading them", () => {
    const out = html("See [Fedora docs](https://docs.fedoraproject.org) and ![diagram](http://example.com/d.png)");
    expect(out).not.toContain("<a ");
    expect(out).not.toContain("<img");
    expect(out).toContain("Fedora docs (https://docs.fedoraproject.org)");
    expect(out).toContain("[image: diagram]");
  });

  it("typesets inline and block math", () => {
    const inline = html("A $\\rightarrow$ B");
    expect(inline).toContain('class="katex"');
    expect(inline).toContain("→");
    expect(inline).not.toContain("$");

    const block = html("$$\nx^2 + y^2\n$$");
    expect(block).toContain("katex-display");
  });

  it("leaves dollar amounts as text", () => {
    for (const text of ["It costs $5 and $10 later.", "Price $5, tax $1.", "Between $5 and $ 10"]) {
      const out = html(text);
      expect(out).not.toContain("katex");
      expect(out).toContain("$5");
    }
  });

  it("shows LaTeX it cannot read as written, without failing", () => {
    const out = html("Broken $\\frac{1$ here");
    expect(out).toContain("katex-error");
    expect(out).toContain("\\frac{1");
  });

  it("does not let math add a link", () => {
    const out = html("$\\href{https://example.com}{x}$");
    expect(out).not.toContain("<a ");
    expect(out).not.toContain('href="https://example.com"');
  });
});

describe("your own messages", () => {
  const plain = (text: string) => renderToStaticMarkup(<PlainText text={text} />);

  it("shows backticked words as inline code", () => {
    expect(plain("For example `dnf` and `ss -tlnp`.")).toBe(
      "For example <code>dnf</code> and <code>ss -tlnp</code>.",
    );
  });

  it("leaves everything else as typed", () => {
    expect(plain("## Not a heading, **not bold**, $5, and a lone ` tick")).toBe(
      "## Not a heading, **not bold**, $5, and a lone ` tick",
    );
    expect(plain("<b>x</b>")).toBe("&lt;b&gt;x&lt;/b&gt;");
  });
});
