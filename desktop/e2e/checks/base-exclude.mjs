// Leaving Base folders out of a project (ADR-0023): one checkbox per Base folder on Overview,
// saved at once, and turned back on the same way.

import { check, finish, launch, stubEngine, URL } from "../support.mjs";

const browser = await launch();
const page = await browser.newPage();
await stubEngine(page);
await page.goto(URL);

await page.getByRole("button", { name: "security", exact: true }).click();
await page.getByRole("tab", { name: "Overview" }).click();
const folders = page.getByRole("group", { name: "Base folders this project reads" });
await folders.waitFor();
const fedora = folders.getByRole("checkbox", { name: "Fedora" });
check("every Base folder is read by default", (await folders.getByRole("checkbox").count()) === 5 && (await fedora.isChecked()));

await fedora.uncheck();
await folders.getByRole("checkbox", { name: "Fedora", checked: false }).waitFor();
check("a folder can be left out", !(await fedora.isChecked()));

await fedora.check();
await folders.getByRole("checkbox", { name: "Fedora", checked: true }).waitFor();
check("and read again", await fedora.isChecked());

await finish(browser);
