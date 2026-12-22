import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { IconDots, IconEyeOff, IconListCheck, IconMinus, IconPlus, IconSquare, IconSquareCheck } from "@tabler/icons-react";
import { maxDeckSlides, type Slide } from "../shared/model";
import type { PresentationDesign } from "../shared/presentation-design";
import { imageSource } from "./image-poll";
import { presentationSurface } from "./presentation-design";
import { SlideActionMenu, type SlideAction, type SlideMenuAnchor } from "./slide-action-menu";
import { SlideIcon, slideDetails } from "./ui";

export type SlideSelectMode = "browse" | "toggle" | "range";
const thumbnailSizes = ["8rem", "10rem", "15rem"];

function ThumbnailContent({ slide }: { slide: Slide }) {
  const picture = imageSource(slide);
  if (picture) return <img className="slide-thumbnail-image" src={picture} alt="" draggable={false} loading="lazy" decoding="async" />;
  if (slide.type === "text") return <span className="slide-thumbnail-body">{slide.body}</span>;
  if (slide.type === "cloud") {
    const limit = slide.maxWords ?? 3;
    return <span className="slide-thumbnail-body">Bis zu {limit} {limit === 1 ? "Begriff" : "Begriffe"}</span>;
  }
  const labels = "options" in slide ? slide.options
    : slide.type === "scale" ? slide.statements
    : slide.type === "form" ? slide.fields.map(({ label }) => label) : [];
  return labels.some((label) => label.trim()) && <span className="slide-thumbnail-options">
    {labels.slice(0, 3).map((label, i) => <span key={i}>{label}</span>)}
  </span>;
}

export function SlideSequence({ slides, index, adding, addButton, selected, onSelect, onToggleSelection, onAdd, onMove,
  actions, onPrepareMenu, onAction, sequenceRef, overview }: {
  slides: Slide[];
  index: number;
  adding: boolean;
  addButton: RefObject<HTMLButtonElement | null>;
  selected?: ReadonlySet<number>;
  onSelect: (index: number, mode: SlideSelectMode) => void;
  onToggleSelection: () => void;
  onAdd: () => void;
  onMove: (from: number, to: number) => void;
  actions: SlideAction[];
  onPrepareMenu: (position: number) => void;
  onAction: (action: SlideAction) => void;
  sequenceRef: RefObject<HTMLElement | null>;
  overview?: { onOpen: (index: number) => void; tools: ReactNode; design?: PresentationDesign };
}) {
  const list = useRef<HTMLOListElement>(null);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const thumbnailId = useId();
  const menuId = useId();
  const [menu, setMenu] = useState<{ position: number; trigger: HTMLButtonElement; anchor: SlideMenuAnchor }>();
  const [dragging, setDragging] = useState<number>();
  const [dropTarget, setDropTarget] = useState<number>();
  const [tileSize, setTileSize] = useState(1);
  const grid = Boolean(overview);
  const surface = overview ? presentationSurface(overview.design) : {};

  useLayoutEffect(() => {
    const scroll = list.current;
    const active = buttons.current[index];
    if (!scroll || !active) return;
    const reveal = () => {
      const bounds = scroll.getBoundingClientRect();
      const item = active.getBoundingClientRect();
      const left = item.left - bounds.left - 4;
      const right = item.right - bounds.left - scroll.clientWidth + 4;
      const top = item.top - bounds.top - 4;
      const bottom = item.bottom - bounds.top - scroll.clientHeight + 4;
      scroll.scrollBy(left < 0 ? left : Math.max(0, right), top < 0 ? top : Math.max(0, bottom));
    };

    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(scroll);
    return () => observer.disconnect();
  }, [index, slides.length, grid, tileSize]);

  function openMenu(position: number, trigger: HTMLButtonElement, point?: SlideMenuAnchor) {
    if (!actions.length) return;
    const rect = trigger.getBoundingClientRect();
    const anchor = point ?? { x: rect.right, y: rect.bottom, alignEnd: true };
    onPrepareMenu(position);
    setMenu({ position, trigger, anchor });
  }

  function closeMenu(restoreFocus: boolean) {
    setMenu(undefined);
    if (restoreFocus) menu?.trigger.focus({ preventScroll: true });
  }

  function activate(action: SlideAction) {
    if (action.disabled) return;
    closeMenu(false);
    onAction(action);
  }

  function navigate(event: KeyboardEvent<HTMLButtonElement>, position: number) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "ContextMenu" || event.key === "F10" && event.shiftKey) {
      if (!actions.length) return;
      event.preventDefault();
      openMenu(position, event.currentTarget);
      return;
    }
    if (event.key === "Escape" && selected) {
      event.preventDefault();
      onToggleSelection();
      return;
    }
    const columns = grid && list.current ? getComputedStyle(list.current).gridTemplateColumns.split(" ").length : 1;
    let next: number;
    switch (event.key) {
      case "ArrowUp": next = position < columns ? position : position - columns; break;
      case "ArrowLeft": next = Math.max(0, position - 1); break;
      case "ArrowDown": {
        const nextRow = position - position % columns + columns;
        next = nextRow < slides.length ? Math.min(slides.length - 1, position + columns) : position;
        break;
      }
      case "ArrowRight": next = Math.min(slides.length - 1, position + 1); break;
      case "Home": next = 0; break;
      case "End": next = slides.length - 1; break;
      default: return;
    }
    event.preventDefault();
    if (grid && next === position) return;
    const target = buttons.current[next];
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "nearest", inline: "nearest" });
    onSelect(next, event.shiftKey ? "range" : "browse");
  }

  function clearDrag() {
    setDragging(undefined);
    setDropTarget(undefined);
  }

  return <section ref={sequenceRef} className={grid ? "slide-sequence slide-overview" : "slide-sequence"} aria-label={grid ? "Folienübersicht" : "Folien"}>
    <header className="authoring-topline">
      <h2>{grid ? "Folienübersicht" : "Folien"}</h2>
      <div className="slide-sequence-actions">
        {grid && <div className="slide-overview-size" role="group" aria-label="Größe der Folienvorschau">
          <button type="button" className="icon-button" aria-label="Kleinere Vorschau" title="Kleinere Vorschau"
            disabled={tileSize === 0} onClick={() => setTileSize(tileSize - 1)}><IconMinus size={17} aria-hidden="true" /></button>
          <button type="button" className="icon-button" aria-label="Größere Vorschau" title="Größere Vorschau"
            disabled={tileSize === thumbnailSizes.length - 1} onClick={() => setTileSize(tileSize + 1)}><IconPlus size={17} aria-hidden="true" /></button>
        </div>}
        <button type="button" className="icon-button select-slides" aria-label="Folien auswählen" aria-pressed={Boolean(selected)}
          title={selected ? "Auswahl beenden" : "Folien auswählen"} onClick={onToggleSelection}>
          <IconListCheck size={18} aria-hidden="true" />
        </button>
        <button ref={addButton} type="button" className="button outline small" disabled={slides.length >= maxDeckSlides}
          aria-label="Folie hinzufügen" aria-expanded={adding} onClick={onAdd}>
          <IconPlus size={17} aria-hidden="true" /> Hinzufügen
        </button>
      </div>
    </header>
    {overview?.tools}
    <ol ref={list} style={grid ? { "--slide-thumbnail-width": thumbnailSizes[tileSize] } as CSSProperties : undefined}>{slides.map((slide, position) => {
      const type = slideDetails[slide.type].label;
      const title = slide.title.trim();
      const skipped = slide.presentation?.skip;
      const marked = selected?.has(position);
      const description = skipped ? `${type} · Reservefolie` : type;
      const accent = slide.presentation?.accent;
      const thumbnailDesign = overview && accent ? presentationSurface(overview.design, accent) : surface;
      return <li key={position} draggable={slides.length > 1 && (!selected || marked)}
        data-drop={dragging !== undefined && dropTarget === position ? (dragging < position ? "after" : "before") : undefined}
        onContextMenu={(event) => {
          const trigger = buttons.current[position];
          if (!trigger || !actions.length || event.shiftKey) return;
          event.preventDefault();
          const point = event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : undefined;
          openMenu(position, trigger, point);
        }}
        onDragStart={(event) => {
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("application/x-openlivepoll-slide", String(position));
          setDragging(position);
        }}
        onDragOver={(event) => {
          if (dragging === undefined || dragging === position || marked) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          setDropTarget(position);
        }}
        onDragLeave={(event) => {
          if (dropTarget === position && !event.currentTarget.contains(event.relatedTarget as Node | null)) setDropTarget(undefined);
        }}
        onDragEnd={clearDrag}
        onDrop={(event) => {
          if (dragging === undefined || dragging === position || marked) return;
          event.preventDefault();
          onMove(dragging, position);
          clearDrag();
        }}>
        <button ref={(button) => { buttons.current[position] = button; }} className="slide-entry" type="button" {...thumbnailDesign}
          aria-current={index === position ? "step" : undefined} aria-pressed={marked} aria-label={`${position + 1} ${title || type}`}
          aria-keyshortcuts="Shift+F10 ContextMenu"
          aria-description={!grid && (skipped || title) ? description : undefined}
          aria-describedby={grid ? `${thumbnailId}-${position}` : undefined}
          title={title || type} tabIndex={index === position ? 0 : -1}
          onClick={(event) => {
            if (event.shiftKey) onSelect(position, "range");
            else if (selected || event.ctrlKey || event.metaKey) onSelect(position, "toggle");
            else if (overview) overview.onOpen(position);
            else onSelect(position, "browse");
          }}
          onKeyDown={(event) => navigate(event, position)}>
          {selected ? (marked ? <IconSquareCheck size={18} aria-hidden="true" /> : <IconSquare size={18} aria-hidden="true" />)
            : <span className="slide-position">{position + 1}</span>}
          <SlideIcon type={slide.type} size={17} />
          <span className="slide-entry-label">
            {!grid && title && <strong>{title}</strong>}
            <span>{type}</span>
          </span>
          {skipped && <IconEyeOff className="slide-reserve-icon" size={16} aria-hidden="true" />}
          {grid && <span className="slide-thumbnail">
            <strong aria-hidden="true">{title || "Ohne Titel"}</strong>
            <span className="slide-thumbnail-content" id={`${thumbnailId}-${position}`}>
              <span className="sr-only">{description}</span>
              <ThumbnailContent slide={slide} />
            </span>
          </span>}
        </button>
        <button className="icon-button slide-action-trigger" type="button"
          aria-label={`Aktionen für Folie ${position + 1}`} title={`Aktionen für Folie ${position + 1}`}
          aria-haspopup="menu" aria-expanded={menu?.position === position}
          aria-controls={menu?.position === position ? menuId : undefined} tabIndex={index === position ? 0 : -1}
          onClick={(event) => {
            if (menu?.position === position && menu.trigger === event.currentTarget) closeMenu(true);
            else openMenu(position, event.currentTarget);
          }}>
          <IconDots size={18} aria-hidden="true" />
        </button>
      </li>;
    })}</ol>
    {menu && actions.length > 0 && <SlideActionMenu id={menuId} anchor={menu.anchor} trigger={menu.trigger}
      count={selected && selected.size > 1 ? selected.size : undefined} actions={actions} close={closeMenu} activate={activate} />}
  </section>;
}
