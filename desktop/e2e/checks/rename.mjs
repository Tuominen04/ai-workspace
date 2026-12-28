// Renaming projects in place (ADR-0015 point 7, spec 014): on the Overview (hover shows ✎,
// double-click or ✎ or Rename opens a text box) and in the sidebar (double-click, or Rename in
// the ⋯ menu); the folder hint, a session ended first, refusals, Escape, and no Rename for
// archived projects.

import { check, finish, launch, SHOTS, stubEngine, URL } from "../support.mjs";

const browser = await launch();
const page = await browser.newPage({ viewport: { width: 1100, height: 750 }, deviceScaleFactor: SHOTS ? 2 : 1 });
await stubEngine(page);
await page.goto(URL);

const projectsNav = page.getByRole("navigation", { name: "Projects", exact: true });
const nameBox = page.getByRole("textbox", { name: "Project name" });

// On the Overview, with a chat session open.
await projectsNav.getByRole("button", { name: "Security", exact: true }).click();
await page.getByRole("button", { name: "Start session in Security" }).click();
await page.getByRole("heading", { name: "Chat · Security" }).waitFor();
await page.getByRole("tab", { name: "Overview" }).click();
const title = page.getByRole("heading", { name: "Security", exact: true });
await title.hover();
check("hovering the name shows the edit button", (await page.getByRole("button", { name: "Edit project name" }).evaluate((el) => getComputedStyle(el).opacity)) === "1");
await title.dblclick();
check("double-clicking opens a text box with the name", (await nameBox.inputValue()) === "Security" && (await page.getByRole("dialog").count()) === 0);
await page.keyboard.press("Escape");
check("Escape cancels", (await nameBox.count()) === 0 && (await title.count()) === 1);
await page.getByRole("button", { name: "Rename", exact: true }).click();
await nameBox.fill("Home Security");
check("it shows the folder the name becomes", (await page.locator(".text-editor").textContent()).includes("Projects/home-security"));
if (SHOTS) await page.screenshot({ path: `${SHOTS}/rename.png` });
await page.keyboard.press("Enter");
await page.getByRole("heading", { name: "Home Security", exact: true }).waitFor();
check("the project is listed under its new name and selected", (await projectsNav.getByRole("button", { name: "Home Security", exact: true }).getAttribute("class")).includes("active"));
check("the old name is gone", (await projectsNav.getByRole("button", { name: "Security", exact: true }).count()) === 0);
check("the open chat session in it was ended", (await page.locator(".sidebar .dot").count()) === 0);

// In the sidebar: a taken folder and a reserved name are refused and the box stays open.
await projectsNav.getByRole("button", { name: "demo-chat", exact: true }).dblclick();
await nameBox.waitFor();
await nameBox.fill("home security");
await page.keyboard.press("Enter");
await page.getByRole("alert").waitFor();
check("a taken folder is refused, the box stays open", (await page.getByRole("alert").textContent()).includes("Already exists") && (await nameBox.count()) === 1);
await nameBox.fill("lab/ok");
check("characters the folder cannot hold are flagged before saving", (await page.locator(".sidebar .text-editor").textContent()).includes("Letters, digits"));
await page.keyboard.press("Escape");
check("Escape cancels in the sidebar", (await nameBox.count()) === 0 && (await projectsNav.getByRole("button", { name: "demo-chat", exact: true }).count()) === 1);

// The ⋯ button opens the menu; Rename there edits in place too.
await projectsNav.getByRole("button", { name: "demo-chat", exact: true }).hover();
await projectsNav.getByRole("button", { name: "More for demo-chat" }).click();
await page.getByRole("menuitem", { name: "Rename" }).click();
await nameBox.fill("Demo Chat");
await nameBox.blur();
await projectsNav.getByRole("button", { name: "Demo Chat", exact: true }).waitFor();
check("leaving the box saves", true);

// Archived projects are not renamed.
await page.getByRole("button", { name: /^Archived \(\d+\)$/ }).click();
await page.getByRole("navigation", { name: "Archived projects" }).getByRole("button", { name: "old-lab", exact: true }).click({ button: "right" });
const items = (await page.getByRole("menuitem").allTextContents()).map((t) => t.trim());
check("an archived project's menu has no Rename", !items.includes("Rename"), JSON.stringify(items));

await finish(browser);
