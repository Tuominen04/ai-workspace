// Changing a project's description in place on its Overview (spec 014).

import { check, finish, launch, stubEngine, URL } from "../support.mjs";

const browser = await launch();
const page = await browser.newPage();
await stubEngine(page);
await page.goto(URL);

await page.getByRole("navigation", { name: "Projects", exact: true }).getByRole("button", { name: "Security", exact: true }).click();
await page.getByRole("tab", { name: "Overview" }).click();
const text = page.getByText("Router setup, firewall rules and hardening notes");
await text.waitFor();
await page.getByRole("button", { name: "Edit description" }).click();
const box = page.getByRole("textbox", { name: "Description" });
check("the edit button opens a text box with the description", (await box.inputValue()) === "Router setup, firewall rules and hardening notes");
await box.fill("Firewall rules");
await page.keyboard.press("Shift+Enter");
await page.keyboard.type("and hardening");
check("Shift+Enter starts a new line", (await box.inputValue()) === "Firewall rules\nand hardening");
await page.keyboard.press("Enter");
await page.getByText("and hardening").waitFor();
check("Enter saves it", (await box.count()) === 0);

await page.getByText("and hardening").dblclick();
await box.fill("Something else");
await page.keyboard.press("Escape");
check("Escape keeps the saved description", (await page.getByText("Something else").count()) === 0 && (await page.getByText("and hardening").count()) === 1);

await finish(browser);
