import { useEffect, useId, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { Link } from "react-router-dom";
import { IconChevronRight, IconDots, IconFolderShare, IconPencil, IconTrash } from "@tabler/icons-react";
import { folderTree, maxFolderNameLength, type Folder } from "../shared/folders";
import { api, message } from "./api";
import { ErrorText } from "./ui";

export type FolderAction =
  | { kind: "create"; parentId: string | null }
  | { kind: "rename"; folder: Folder }
  | { kind: "move-folder"; folder: Folder }
  | { kind: "move-deck"; id: string; title: string; folderId: string | null };

export const folderLink = (id?: string | null) => id ? `/decks/folders/${id}` : "/decks";

export function closeMenu(button: HTMLElement) {
  const menu = button.closest("details");
  if (!menu) return;
  menu.open = false;
  menu.querySelector("summary")?.focus();
}

export function FolderTrail({ path }: { path: Folder[] }) {
  return <nav className="folder-trail" aria-label="Übergeordnete Ordner"><ol>
    <li><Link to="/decks">Meine Präsentationen</Link></li>
    {path.map(({ id, name }) => <li key={id}><IconChevronRight size={14} aria-hidden="true" /><Link to={folderLink(id)}>{name}</Link></li>)}
  </ol></nav>;
}

const backShape = "M0 58Q0 36 22 36H140C164 36 164 0 192 0H316Q340 0 340 24V216Q340 240 316 240H24Q0 240 0 216Z";
const frontShape = "M0 22Q0 0 22 0H118C144 0 146 30 174 30H318Q340 30 340 54V148Q340 172 316 172H24Q0 172 0 148Z";
const coverCount = 5;
const coverIndex = (id: string) => Number.parseInt(id.slice(0, 8), 16) % coverCount;

/** The clip paths that every folder card on the page refers to. */
export function FolderShapes() {
  return <svg className="folder-shapes" width="0" height="0" aria-hidden="true"><defs>
    <clipPath id="folder-back" clipPathUnits="objectBoundingBox"><path d={backShape} transform={`scale(${1 / 340} ${1 / 240})`} /></clipPath>
    <clipPath id="folder-front" clipPathUnits="objectBoundingBox"><path d={frontShape} transform={`scale(${1 / 340} ${1 / 172})`} /></clipPath>
  </defs></svg>;
}

function tilt(event: PointerEvent<HTMLElement>) {
  if (event.pointerType !== "mouse") return;
  const card = event.currentTarget;
  const { left, top, width, height } = card.getBoundingClientRect();
  card.style.setProperty("--tilt-x", ((event.clientX - left) / width * 2 - 1).toFixed(2));
  card.style.setProperty("--tilt-y", ((event.clientY - top) / height * 2 - 1).toFixed(2));
}

function levelOut({ currentTarget: card }: PointerEvent<HTMLElement>) {
  card.style.removeProperty("--tilt-x");
  card.style.removeProperty("--tilt-y");
}

export function FolderTile({ folder, titles, deckCount, folderCount, disabled, onAction, onDelete }: {
  folder: Folder; titles: string[]; deckCount: number; folderCount: number; disabled: boolean;
  onAction: (action: FolderAction) => void; onDelete: (folder: Folder) => void;
}) {
  const contents = [
    folderCount > 0 && `${folderCount} Ordner`,
    (deckCount > 0 || !folderCount) && `${deckCount} ${deckCount === 1 ? "Präsentation" : "Präsentationen"}`,
  ].filter(Boolean).join(" · ");
  return <li className="folder-tile" data-cover={coverIndex(folder.id)} onPointerMove={tilt} onPointerLeave={levelOut}>
    <Link to={folderLink(folder.id)}>
      <span className="folder-body">
        <span className="folder-back" />
        <span className="folder-sheets" aria-hidden="true">
          {titles.slice(0, 3).map((title, index) => <span key={index} className="folder-sheet" style={{ "--sheet": index } as CSSProperties}>{title}</span>).reverse()}
        </span>
        <span className="folder-front">
          <svg viewBox="0 0 340 172" aria-hidden="true"><path d={frontShape} /></svg>
          <span className="folder-label"><strong title={folder.name}>{folder.name}</strong> <small>{contents}</small></span>
        </span>
      </span>
    </Link>
    <details className="card-menu">
      <summary aria-label={`Optionen für Ordner ${folder.name}`}><IconDots size={21} aria-hidden="true" /></summary>
      <div className="menu-popover">
        <button type="button" disabled={disabled} onClick={(event) => { closeMenu(event.currentTarget); onAction({ kind: "rename", folder }); }}>
          <IconPencil size={15} aria-hidden="true" /> Umbenennen</button>
        <button type="button" disabled={disabled} onClick={(event) => { closeMenu(event.currentTarget); onAction({ kind: "move-folder", folder }); }}>
          <IconFolderShare size={15} aria-hidden="true" /> Verschieben</button>
        <button type="button" className="danger-text" disabled={disabled} onClick={(event) => { closeMenu(event.currentTarget); onDelete(folder); }}>
          <IconTrash size={15} aria-hidden="true" /> Löschen</button>
      </div>
    </details>
  </li>;
}

export function FolderDialog({ action, folders, close, done }: {
  action: FolderAction; folders: Folder[]; close: () => void; done: (notice: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const [name, setName] = useState(action.kind === "rename" ? action.folder.name : "");
  const [target, setTarget] = useState((action.kind === "move-deck" ? action.folderId : action.kind === "move-folder" ? action.folder.parentId : null) ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const naming = action.kind === "create" || action.kind === "rename";
  const title = action.kind === "create" ? "Neuer Ordner" : action.kind === "rename" ? "Ordner umbenennen"
    : `„${action.kind === "move-deck" ? action.title : action.folder.name}“ verschieben`;

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);

  async function submit() {
    setPending(true);
    setError("");
    const folderId = target || null;
    const destination = folders.find(({ id }) => id === target)?.name ?? "Meine Präsentationen";
    try {
      if (action.kind === "create") {
        await api("/folders", "POST", { name, parentId: action.parentId });
        done(`Ordner „${name.trim()}“ erstellt.`);
      } else if (action.kind === "rename") {
        await api(`/folders/${action.folder.id}`, "PATCH", { name });
        done("Ordner umbenannt.");
      } else {
        if (action.kind === "move-deck") await api(`/decks/${action.id}/folder`, "PATCH", { folderId });
        else await api(`/folders/${action.folder.id}`, "PATCH", { parentId: folderId });
        done(`Nach „${destination}“ verschoben.`);
      }
      dialog.current?.close();
    } catch (failure) {
      setError(message(failure));
      setPending(false);
    }
  }

  return <dialog ref={dialog} className="folder-dialog" aria-labelledby={heading} onClose={close}>
    <h2 id={heading}>{title}</h2>
    <form className="stack" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      {naming ? <label>Name des Ordners
        <input autoFocus required maxLength={maxFolderNameLength} pattern=".*\S.*" value={name} onChange={(event) => setName(event.target.value)} />
      </label> : <label>Zielordner
        <select autoFocus value={target} onChange={(event) => setTarget(event.target.value)}>
          <option value="">Meine Präsentationen</option>
          {folderTree(folders, action.kind === "move-folder" ? action.folder.id : undefined).map(({ folder, depth }) =>
            <option key={folder.id} value={folder.id}>{"\u00a0\u00a0".repeat(depth + 1)}{folder.name}</option>)}
        </select>
      </label>}
      <ErrorText>{error}</ErrorText>
      <div className="actions">
        <button type="button" className="button quiet" onClick={() => dialog.current?.close()}>Abbrechen</button>
        <button type="submit" className="button primary" disabled={pending || (naming && !name.trim())}>
          {action.kind === "create" ? "Ordner erstellen" : action.kind === "rename" ? "Speichern" : "Verschieben"}</button>
      </div>
    </form>
  </dialog>;
}
