// A reply that stopped because the model's window was full: its text stays, and a note under it
// says it was cut off (ADR-0023). A complete reply gets no note.

import { check, finish, launch, stubEngine, URL } from "../support.mjs";

const browser = await launch();
const page = await browser.newPage();
await stubEngine(page);
await page.goto(URL);

await page.getByRole("button", { name: "Security", exact: true }).click();
await page.getByRole("button", { name: "Start session in security" }).click();
await page.getByRole("heading", { name: "Chat · security" }).waitFor();

const ask = async (text) => {
  await page.getByLabel("Message").fill(text);
  await page.keyboard.press("Enter");
  await page.locator(".line.ai:not(.streaming)").filter({ hasText: `You asked: ${text}` }).waitFor();
};
const notes = () => page.locator(".line.note").filter({ hasText: "cut off" });

await ask("a complete answer");
check("a complete reply gets no note", (await notes().count()) === 0);
await ask("an answer cut short");
check("a cut-off reply says the window was full", (await notes().count()) === 1 && (await notes().first().textContent()).includes("context window was full"));

await finish(browser);
