import { createContext, useContext } from "react";

import type { WorkspaceStatus } from "./engine";

/** Turns a project's folder name into the name it is shown by (spec 014). */
export type ShownName = (folder: string) => string;

/** Every view shows a project by its display name, as the sidebar does; the folder name
 * stays only where the folder itself is meant, such as a path. Outside a provider, or for a
 * project not listed yet, the folder name is shown. */
export const ProjectNames = createContext<ShownName>((folder) => folder);

export function useShownName(): ShownName {
  return useContext(ProjectNames);
}

/** The lookup for a workspace's projects and archived projects. */
export function shownNames(status: WorkspaceStatus | null): ShownName {
  const names = new Map<string, string>();
  for (const project of [...(status?.archived ?? []), ...(status?.projects ?? [])]) {
    names.set(project.name, project.display_name);
  }
  return (folder) => names.get(folder) ?? folder;
}
