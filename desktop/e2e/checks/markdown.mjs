// Model replies are rendered as Markdown, and the chat sits centred in a wide window.

import { check, finish, launch, SHOTS, stubEngine, URL } from "../support.mjs";

const browser = await launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1 });
await stubEngine(page);
await page.goto(URL);
await page.getByRole("button", { name: "Security", exact: true }).click();
await page.getByRole("tab", { name: "Chat" }).click();
await page.getByRole("button", { name: "Start session in Security" }).click();
await page.getByLabel("Message").fill("Testing security agent. What are your **rules** for `dnf`?\n# still plain");
await page.keyboard.press("Enter");
// Wait for the finished reply, not the one still streaming in.
await page.locator(".line.ai:not(.streaming) h2").waitFor();

const reply = page.locator(".line.ai:not(.streaming)").last();
check("headings are rendered", (await reply.locator("h2").textContent()) === "My Rules (short version)");
check("numbered and bulleted lists are rendered", (await reply.locator("ol > li").count()) === 3 && (await reply.locator("ul > li").count()) === 2);
check("bold and inline code are rendered", (await reply.locator("strong").first().textContent()) === "Exact Fedora commands" && (await reply.locator("code").first().textContent()) === "dnf");
check("inline math is typeset", (await reply.locator("p .katex").count()) === 2 && (await reply.locator("p .katex").first().textContent()).includes("→"));
check("block math is typeset", (await reply.locator(".katex-display").count()) === 1);
check("dollar amounts stay text", (await reply.textContent()).includes("costs $5 to $10 a month"));
await page.evaluate(() => document.fonts.ready);
check("KaTeX's own font is loaded from the app", await page.evaluate(() => document.fonts.check('16px "KaTeX_Main"')));
const question = page.locator(".line.you").last();
check("bold and code in the question are formatted", (await question.locator("strong").textContent()) === "rules" && (await question.locator("code").textContent()) === "dnf");
check("a heading in the question stays as typed", (await question.locator("h1").count()) === 0 && (await question.textContent()).includes("# still plain"));

await page.getByLabel("Message").fill("**But** `**` bolds, _this_ slants");
const preview = page.locator(".message-preview");
check("the message box shows formatting as you type", (await preview.locator(".bold").textContent()) === "But" && (await preview.locator(".code").textContent()) === "**" && (await preview.locator(".italic").textContent()) === "this");
check("the message box keeps the markers as typed", (await preview.textContent()) === (await page.getByLabel("Message").inputValue()));
await page.getByLabel("Message").fill("");

const panel = await page.locator(".chat").boundingBox();
const content = await page.locator(".content").boundingBox();
const left = panel.x - content.x;
const right = content.x + content.width - (panel.x + panel.width);
check("the chat is centred in a wide window", Math.abs(left - right) < 30, `left ${left}, right ${right}`);
if (SHOTS) await page.screenshot({ path: `${SHOTS}/markdown.png` });

await finish(browser);
