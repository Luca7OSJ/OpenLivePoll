import { and, count, eq } from "drizzle-orm";
import { json, Router } from "express";
import { z } from "zod";
import { folderNameSchema, folderPath, maxFolders } from "../shared/folders";
import { db, type Transaction } from "./db";
import { hostId, HttpError, readId } from "./http";
import { decks, folders, user } from "./schema";

export const folderRoutes = Router();
folderRoutes.use(json({ limit: "16kb" }));
const createFolderRequest = z.object({ name: folderNameSchema, parentId: z.uuid().nullable().default(null) });
const updateFolderRequest = z.object({ name: folderNameSchema.optional(), parentId: z.uuid().nullable().optional() })
  .refine(({ name, parentId }) => name !== undefined || parentId !== undefined);
const folderFields = { id: folders.id, name: folders.name, parentId: folders.parentId };
const missingFolder = "Der Ordner wurde nicht gefunden.";

export async function ownsFolder(tx: Transaction, ownerId: string, id: string) {
  const [folder] = await tx.select({ id: folders.id }).from(folders).where(and(eq(folders.ownerId, ownerId), eq(folders.id, id)));
  return Boolean(folder);
}

export async function assertOwnedFolder(tx: Transaction, ownerId: string, id: string | null | undefined) {
  if (id && !await ownsFolder(tx, ownerId, id)) throw new HttpError(404, missingFolder);
}

// Deck and folder writes share the owner lock, so concurrent moves cannot build a cycle or use a deleted folder.
function changeFolders<T>(ownerId: string, change: (tx: Transaction) => Promise<T>) {
  return db.transaction(async (tx) => {
    await tx.select({ id: user.id }).from(user).where(eq(user.id, ownerId)).for("update");
    return change(tx);
  });
}

folderRoutes.get("/", async (req, res) => {
  const ownerId = await hostId(req);
  res.json(await db.select(folderFields).from(folders).where(eq(folders.ownerId, ownerId)).orderBy(folders.name, folders.id));
});

folderRoutes.post("/", async (req, res) => {
  const ownerId = await hostId(req);
  const { name, parentId } = createFolderRequest.parse(req.body);
  const folder = await changeFolders(ownerId, async (tx) => {
    await assertOwnedFolder(tx, ownerId, parentId);
    const [{ total }] = await tx.select({ total: count() }).from(folders).where(eq(folders.ownerId, ownerId));
    if (total >= maxFolders) throw new HttpError(409, `Du hast die Grenze von ${maxFolders} Ordnern erreicht.`);
    const [created] = await tx.insert(folders).values({ ownerId, name, parentId }).returning(folderFields);
    return created;
  });
  res.status(201).json(folder);
});

folderRoutes.patch("/:folder", async (req, res) => {
  const ownerId = await hostId(req);
  const id = readId(req.params.folder);
  const { name, parentId } = updateFolderRequest.parse(req.body);
  const folder = await changeFolders(ownerId, async (tx) => {
    const owned = await tx.select(folderFields).from(folders).where(eq(folders.ownerId, ownerId));
    if (!owned.some((entry) => entry.id === id)) throw new HttpError(404, missingFolder);
    if (parentId) {
      const path = folderPath(owned, parentId);
      if (!path.length) throw new HttpError(404, missingFolder);
      if (path.some((entry) => entry.id === id)) throw new HttpError(409, "Ein Ordner kann nicht in sich selbst liegen.");
    }
    const [updated] = await tx.update(folders).set({ name, parentId })
      .where(and(eq(folders.ownerId, ownerId), eq(folders.id, id))).returning(folderFields);
    return updated;
  });
  res.json(folder);
});

folderRoutes.delete("/:folder", async (req, res) => {
  const ownerId = await hostId(req);
  const id = readId(req.params.folder);
  await changeFolders(ownerId, async (tx) => {
    const [folder] = await tx.select(folderFields).from(folders).where(and(eq(folders.ownerId, ownerId), eq(folders.id, id)));
    if (!folder) throw new HttpError(404, missingFolder);
    // Presentations and subfolders stay available one level up.
    await tx.update(decks).set({ folderId: folder.parentId }).where(eq(decks.folderId, id));
    await tx.update(folders).set({ parentId: folder.parentId }).where(eq(folders.parentId, id));
    await tx.delete(folders).where(eq(folders.id, id));
  });
  res.sendStatus(204);
});
