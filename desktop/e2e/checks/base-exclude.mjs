// Choosing a project's Base notes (ADR-0023): Manage… opens a dialog over a blurred window with
// focus inside, Base as a tree of folders and notes; a folder or a single note can be left out,
// and nothing is saved until Save.

import { check, finish, launch, SHOTS, stubEngine, URL } from "../support.mjs";

const browser = await launch();
const page = await browser.newPage({ viewport: { width: 1100, height: 750 }, deviceScaleFactor: SHOTS ? 2 : 1 });
await stubEngine(page);
await page.goto(URL);

await page.getByRole("button", { name: "security", exact: true }).click();
await page.getByRole("tab", { name: "Overview" }).click();
await page.getByText("all of Base", { exact: true }).waitFor();
check("by default the project reads all of Base", true);

const open = async () => {
  await page.getByRole("button", { name: "Manage…" }).click();
  const dialog = page.getByRole("dialog", { name: "Base notes for security" });
  await dialog.getByRole("tree").waitFor();
  return dialog;
};

let dialog = await open();
check("the window behind is blurred", await page.locator(".overlay.blurred").evaluate((el) => getComputedStyle(el).backdropFilter.includes("blur")));
check("focus moves into the dialog", await dialog.evaluate((el) => el.contains(document.activeElement)));
for (let i = 0; i < 25; i++) await page.keyboard.press("Tab");
check("Tab keeps focus inside", await dialog.evaluate((el) => el.contains(document.activeElement)));
check("Base is shown as folders", (await dialog.getByRole("checkbox", { name: "Fedora", exact: true }).isChecked()) && (await dialog.getByText("All 7 Base notes are read.").count()) === 1);

// A whole folder, and one note in another folder.
await dialog.getByRole("checkbox", { name: "Identity", exact: true }).uncheck();
await dialog.getByRole("button", { name: "Open Fedora" }).click();
await dialog.getByRole("checkbox", { name: "Fedora/dnf.md" }).uncheck();
check("a folder with one note left out is partly checked", await dialog.getByRole("checkbox", { name: "Fedora", exact: true }).evaluate((el) => el.indeterminate));
check("the count follows", (await dialog.getByText("2 of 7 Base notes left out.").count()) === 1);
if (SHOTS) await page.screenshot({ path: `${SHOTS}/base-notes-dialog.png` });

// Escape leaves everything as it was.
await page.keyboard.press("Escape");
check("Escape closes without saving", (await page.getByRole("dialog").count()) === 0 && (await page.getByText("all of Base", { exact: true }).count()) === 1);
check("focus returns to Manage…", await page.getByRole("button", { name: "Manage…" }).evaluate((el) => el === document.activeElement));

dialog = await open();
await dialog.getByRole("checkbox", { name: "Identity", exact: true }).uncheck();
await dialog.getByRole("button", { name: "Open Fedora" }).click();
await dialog.getByRole("checkbox", { name: "Fedora/dnf.md" }).uncheck();
await dialog.getByRole("button", { name: "Save" }).click();
await page.getByText("all of Base except Fedora/dnf.md, Identity").waitFor();
check("Save stores a whole folder as one entry and a note by itself", (await page.getByRole("dialog").count()) === 0);

dialog = await open();
check("the dialog opens with what was saved", !(await dialog.getByRole("checkbox", { name: "Identity", exact: true }).isChecked()) && (await dialog.getByRole("checkbox", { name: "Fedora/dnf.md" }).count()) === 1);
await dialog.getByRole("button", { name: "Read all" }).click();
await dialog.getByRole("button", { name: "Save" }).click();
await page.getByText("all of Base", { exact: true }).waitFor();
check("Read all and Save read all of Base again", true);

await finish(browser);
