import { z } from "zod";

export const maxFolderNameLength = 80;
export const maxFolders = 200;
export const folderNameSchema = z.string().trim().min(1).max(maxFolderNameLength);
export interface Folder { id: string; name: string; parentId: string | null }

export function sortedFolders(folders: readonly Folder[], parentId: string | null) {
  return folders.filter((folder) => folder.parentId === parentId)
    .sort((a, b) => a.name.localeCompare(b.name, "de", { numeric: true, sensitivity: "base" }));
}

/** The folder with its ancestors, outermost first. Empty when the folder does not exist. */
export function folderPath(folders: readonly Folder[], id: string | null | undefined) {
  const path: Folder[] = [];
  let next = id;
  while (next) {
    const folder = folders.find((entry) => entry.id === next);
    if (!folder || path.includes(folder)) break;
    path.unshift(folder);
    next = folder.parentId;
  }
  return path;
}

/** Every folder in display order with its depth, without the excluded folder and everything inside it. */
export function folderTree(folders: readonly Folder[], excludedId?: string) {
  const entries: { folder: Folder; depth: number }[] = [];
  function visit(parentId: string | null, depth: number) {
    for (const folder of sortedFolders(folders, parentId)) {
      if (folder.id === excludedId) continue;
      entries.push({ folder, depth });
      visit(folder.id, depth + 1);
    }
  }
  visit(null, 0);
  return entries;
}
