/**
 * Base as a tree of folders and Markdown files, and a project's `base_exclude` entries
 * (ADR-0023). Entries are paths relative to Base with `/` between parts: a folder leaves out
 * everything under it, a file only itself.
 */

export type BaseFolder = {
  name: string;
  /** Relative to Base, e.g. "Fedora/dnf". */
  path: string;
  folders: BaseFolder[];
  /** Full relative paths of the files directly in this folder. */
  files: string[];
};

/** The tree of `files` (relative paths), folders and files sorted by name. */
export function buildTree(files: string[]): BaseFolder {
  const root: BaseFolder = { name: "Base", path: "", folders: [], files: [] };
  for (const file of [...files].sort()) {
    const parts = file.split("/");
    let folder = root;
    for (const part of parts.slice(0, -1)) {
      const path = folder.path === "" ? part : `${folder.path}/${part}`;
      let next = folder.folders.find((f) => f.name === part);
      if (!next) {
        next = { name: part, path, folders: [], files: [] };
        folder.folders.push(next);
        folder.folders.sort((a, b) => a.name.localeCompare(b.name));
      }
      folder = next;
    }
    folder.files.push(file);
  }
  return root;
}

/** Every file under `folder`, at any depth. */
export function filesUnder(folder: BaseFolder): string[] {
  return [...folder.files, ...folder.folders.flatMap(filesUnder)];
}

/** Whether `entries` leave out `file`. */
export function isExcluded(file: string, entries: string[]): boolean {
  return entries.some(
    (entry) => file === entry || file.startsWith(`${entry}/`),
  );
}

/**
 * The entries to save for the files left out: a folder whose files are all left out becomes one
 * entry, otherwise its files are listed one by one. Entries that name no file in Base (written
 * by hand, or for a note not there yet) are kept as they were.
 */
export function entriesFor(
  root: BaseFolder,
  excluded: Set<string>,
  previous: string[],
): string[] {
  const all = filesUnder(root);
  const kept = previous.filter(
    (entry) => !all.some((file) => isExcluded(file, [entry])),
  );
  const walk = (folder: BaseFolder): string[] => {
    const under = filesUnder(folder);
    if (
      folder.path !== "" &&
      under.length > 0 &&
      under.every((file) => excluded.has(file))
    )
      return [folder.path];
    return [
      ...folder.folders.flatMap(walk),
      ...folder.files.filter((file) => excluded.has(file)),
    ];
  };
  return [...new Set([...walk(root), ...kept])].sort();
}
