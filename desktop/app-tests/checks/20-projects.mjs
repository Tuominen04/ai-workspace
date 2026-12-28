// Section 4 of the release checklist: setting a project's model, clone, rename (and a name
// that is taken), archive, restore and delete, and a broken project.toml. In a workspace of
// its own, with the run's own Trash, so a deleted test project never reaches the desktop's Trash.
// On Windows the Recycle Bin cannot be moved: the deleted project is found there by where it
// came from and removed for good, and nothing else in the Recycle Bin is touched.

import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { WINDOWS, recycledItems, removeRecycled } from "../platform.mjs";
import { button, sleep, tab } from "../webdriver.mjs";

/** Waits until `test()` is true, or fails with `message`. */
async function until(test, message, timeout = 15_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await test()) return;
    await sleep(250);
  }
  throw new Error(message());
}

function projectItem(name) {
  return `//nav[@aria-label='Projects']//button[normalize-space()='${name}']`;
}

function archivedItem(name) {
  return `//nav[@aria-label='Archived projects']//button[normalize-space()='${name}']`;
}

function menuItem(label) {
  return `//*[@role='menu']//*[@role='menuitem' and normalize-space()='${label}']`;
}

function folders(dir) {
  return existsSync(dir) ? readdirSync(dir).filter((name) => name !== "Archive").sort() : [];
}

export const group = {
  name: "Projects",
  workspace: "projects-workspace",
  ownData: true,
  checks: [
    {
      name: "A new workspace with a project to work on",
      async run({ driver, run }) {
        const workspace = join(run.dir, "projects-workspace");
        await driver.click(button("Initialize the workspace"));
        await until(
          () => existsSync(join(workspace, "Config", "workspace.toml")),
          () => `${workspace} was not initialized`,
        );
        await driver.click(button("+ New project"));
        await driver.type('[aria-label="Project name"]', "Alpha");
        await driver.click(button("Create"));
        await until(
          () => existsSync(join(workspace, "Projects", "alpha", "project.toml")),
          () => "Projects/alpha/project.toml was not created",
        );
        await driver.waitFor(projectItem("alpha"));
      },
    },
    {
      name: "Changing a project's model on Overview writes it to project.toml",
      async run({ driver, run, options }) {
        const model = options.model ?? "release-test-model";
        const file = join(run.dir, "projects-workspace", "Projects", "alpha", "project.toml");
        await driver.click(projectItem("alpha"));
        await driver.click(tab("Overview"));
        await driver.click(button("Change"));
        await driver.type('[aria-label="Model name"]', model);
        await driver.click(button("Save"));
        await until(
          () => readFileSync(file, "utf8").includes(`model = ${JSON.stringify(model)}`),
          () => `project.toml does not name the model ${model}:\n${readFileSync(file, "utf8")}`,
        );
      },
    },
    {
      name: "Clone copies a project to a new folder",
      async run({ driver, run }) {
        const projects = join(run.dir, "projects-workspace", "Projects");
        await driver.contextClick(projectItem("alpha"));
        await driver.click(menuItem("Clone"));
        await until(
          () => existsSync(join(projects, "alpha-clone", "project.toml")),
          () => `no Projects/alpha-clone; the projects are ${folders(projects).join(", ")}`,
        );
        await driver.waitFor(projectItem("alpha-clone"));
      },
    },
    {
      name: "Rename gives a project a new name and folder",
      async run({ driver, run }) {
        const projects = join(run.dir, "projects-workspace", "Projects");
        await driver.contextClick(projectItem("alpha-clone"));
        await driver.click(menuItem("Rename…"));
        await driver.type('[aria-label="New name"]', "Beta");
        await driver.click(button("Rename"));
        await until(
          () => !existsSync(join(projects, "alpha-clone")) && existsSync(join(projects, "beta")),
          () => `expected Projects/beta in place of alpha-clone; the projects are ${folders(projects).join(", ")}`,
        );
        await driver.waitFor(projectItem("beta"));
      },
    },
    {
      name: "Renaming a project to another's name is refused with Already exists, and the message can be dismissed",
      async run({ driver, run }) {
        const projects = join(run.dir, "projects-workspace", "Projects");
        await driver.contextClick(projectItem("alpha"));
        await driver.click(menuItem("Rename…"));
        await driver.type('[aria-label="New name"]', "Beta");
        await driver.click(button("Rename"));
        await driver.waitFor("//*[@role='dialog']//*[@role='alert' and contains(normalize-space(), 'Already exists')]");
        if (!existsSync(join(projects, "alpha", "project.toml")) || !existsSync(join(projects, "beta", "project.toml"))) {
          throw new Error(`a refused rename changed the folders: the projects are ${folders(projects).join(", ")}`);
        }
        await driver.click("//*[@role='dialog']//button[@aria-label='Dismiss']");
        await until(
          async () => (await driver.findAll("//*[@role='dialog']//*[@role='alert']")).length === 0,
          () => "the Already exists message stayed after Dismiss",
        );
        await driver.click("//*[@role='dialog']//button[normalize-space()='Cancel']");
      },
    },
    {
      name: "Archive moves a project into Projects/Archive, and Restore brings it back",
      async run({ driver, run }) {
        const projects = join(run.dir, "projects-workspace", "Projects");
        await driver.contextClick(projectItem("alpha"));
        await driver.click(menuItem("Archive"));
        await until(
          () => existsSync(join(projects, "Archive", "alpha")) && !existsSync(join(projects, "alpha")),
          () => "alpha did not move into Projects/Archive",
        );
        await driver.click("//button[starts-with(normalize-space(), 'Archived (')]");
        await driver.contextClick(archivedItem("alpha"));
        await driver.click(menuItem("Restore"));
        await until(
          () => existsSync(join(projects, "alpha", "project.toml")) && !existsSync(join(projects, "Archive", "alpha")),
          () => "alpha was not restored from Projects/Archive",
        );
      },
    },
    WINDOWS
      ? {
          name: "Delete moves a project to the Recycle Bin (the item is removed again afterwards)",
          async run({ driver, run }) {
            const projects = join(run.dir, "projects-workspace", "Projects");
            await driver.click("//nav//*[normalize-space()='Whole workspace']").catch(() => {});
            await driver.contextClick(projectItem("beta"));
            await driver.click(menuItem("Delete…"));
            await driver.click(button("Move to Recycle Bin"));
            let found = [];
            await until(
              () => !existsSync(join(projects, "beta")) && (found = recycledItems(projects, "beta")).length > 0,
              () =>
                existsSync(join(projects, "beta"))
                  ? `${join(projects, "beta")} is still there after Move to Recycle Bin`
                  : `beta from ${projects} is not in the Recycle Bin`,
            );
            try {
              removeRecycled(found);
            } catch (error) {
              throw new Error(`beta reached the Recycle Bin, but could not be removed from it (remove it yourself): ${error.message}`, {
                cause: error,
              });
            }
          },
        }
      : {
          name: "Delete moves a project to the Trash (the run's own)",
          async run({ driver, run }) {
            const projects = join(run.dir, "projects-workspace", "Projects");
            const trash = join(run.data, "Trash", "files");
            await driver.click("//nav//*[normalize-space()='Whole workspace']").catch(() => {});
            await driver.contextClick(projectItem("beta"));
            await driver.click(menuItem("Delete…"));
            await driver.click(button("Move to Trash"));
            await until(
              () => !existsSync(join(projects, "beta")) && folders(trash).some((name) => name.startsWith("beta")),
              () => `beta is not in ${trash} (it holds ${folders(trash).join(", ") || "nothing"})`,
            );
          },
        },
    {
      // Last: the broken project blocks the validation gate for the rest of the workspace.
      name: "Validation reports a broken project.toml, its Overview points to Validation, and Archive still works",
      async run({ driver, run }) {
        const projects = join(run.dir, "projects-workspace", "Projects");
        await driver.click(button("+ New project"));
        await driver.type('[aria-label="Project name"]', "Broken");
        await driver.click(button("Create"));
        const file = join(projects, "broken", "project.toml");
        await until(() => existsSync(file), () => `${file} was not created`);
        await driver.waitFor(projectItem("broken"));
        appendFileSync(file, "\n[\n");
        await driver.click("//nav//*[normalize-space()='Whole workspace']");
        await driver.click(tab("Validation"));
        await driver.click(button("Validate again"));
        await driver.waitForText("PROJECT-METADATA-INVALID");
        await driver.waitForText("project metadata could not be loaded");
        await driver.click(projectItem("broken"));
        await driver.click(tab("Overview"));
        await driver.waitForText("Open the Validation tab to see what blocks it.");
        await driver.contextClick(projectItem("broken"));
        await driver.click(menuItem("Archive"));
        await until(
          () => existsSync(join(projects, "Archive", "broken")) && !existsSync(join(projects, "broken")),
          () => "the broken project did not move into Projects/Archive",
        );
      },
    },
  ],
};
