import { useEffect, useEffectEvent, useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

export interface SlideAction {
  id: "add" | "copy" | "paste" | "duplicate" | "compare" | "skip" | "up" | "down" | "delete";
  label: string;
  name: string;
  icon: ReactNode;
  run: () => void;
  text?: boolean;
  disabled?: boolean;
  keys?: string;
}

export interface SlideMenuAnchor {
  x: number;
  y: number;
  alignEnd?: boolean;
}

export function slideActionShortcut(event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">): SlideAction["id"] | undefined {
  if (event.altKey || event.shiftKey) return;
  if (!event.ctrlKey && !event.metaKey) return event.key === "Delete" ? "delete" : undefined;
  switch (event.key.toLowerCase()) {
    case "c": return "copy";
    case "v": return "paste";
    case "d": return "duplicate";
  }
}

function enabledItems(menu: HTMLElement) {
  return Array.from(menu.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not(:disabled)'));
}

export function SlideActionMenu({ id, anchor, trigger, count, actions, close, activate }: {
  id: string;
  anchor: SlideMenuAnchor;
  trigger: HTMLButtonElement;
  count?: number;
  actions: SlideAction[];
  close: (restoreFocus: boolean) => void;
  activate: (action: SlideAction) => void;
}) {
  const popup = useRef<HTMLDivElement>(null);
  const dismiss = useEffectEvent((restoreFocus: boolean) => close(restoreFocus));
  const dismissOutside = useEffectEvent((event: Event) => {
    if (!(event.target instanceof Node) || popup.current?.contains(event.target)) return;
    if (trigger.classList.contains("slide-action-trigger") && trigger.contains(event.target)) return;
    close(false);
  });
  useLayoutEffect(() => {
    const menu = popup.current;
    if (!menu) return;
    const gap = 8;
    const viewport = document.documentElement;
    const width = menu.offsetWidth;
    const height = menu.offsetHeight;
    const x = anchor.alignEnd ? anchor.x - width : anchor.x;
    const below = anchor.y + (anchor.alignEnd ? 4 : 0);
    const above = anchor.alignEnd ? trigger.getBoundingClientRect().top - 4 : anchor.y;
    const y = below + height + gap > viewport.clientHeight ? above - height : below;
    menu.style.left = `${Math.max(gap, Math.min(x, viewport.clientWidth - width - gap))}px`;
    menu.style.top = `${Math.max(gap, Math.min(y, viewport.clientHeight - height - gap))}px`;
    enabledItems(menu)[0]?.focus({ preventScroll: true });
  }, [anchor, trigger]);

  useEffect(() => {
    const outside = (event: Event) => dismissOutside(event);
    const resize = () => dismiss(true);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("wheel", outside, { capture: true, passive: true });
    document.addEventListener("focusin", outside);
    window.addEventListener("resize", resize);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("wheel", outside, true);
      document.removeEventListener("focusin", outside);
      window.removeEventListener("resize", resize);
    };
  }, []);

  return createPortal(<div ref={popup} id={id} role="menu" className="slide-action-menu"
    aria-label={count ? `Aktionen für ${count} ausgewählte Folien` : "Folienaktionen"}
    onKeyDown={(event) => {
      if (event.nativeEvent.isComposing) return;
      if (event.key === "Escape" || event.key === "Tab") {
        event.stopPropagation();
        if (event.key === "Escape") event.preventDefault();
        close(true);
        return;
      }
      const shortcut = slideActionShortcut(event);
      if (shortcut) {
        event.preventDefault();
        event.stopPropagation();
        const action = actions.find(({ id, disabled }) => id === shortcut && !disabled);
        if (action) activate(action);
        return;
      }
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const items = enabledItems(event.currentTarget);
      const current = items.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === "Home" ? 0
        : event.key === "End" ? items.length - 1
        : (current + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      items[next]?.focus();
    }}>
    {count && <div className="slide-action-menu-count" aria-hidden="true">{count} Folien ausgewählt</div>}
    {actions.map((action) => <button key={action.id} type="button" role="menuitem" tabIndex={-1}
      disabled={action.disabled} aria-label={action.name} aria-keyshortcuts={action.keys}
      className={action.id === "delete" ? "danger-text" : undefined} onClick={() => activate(action)}>
      {action.icon} {action.label}
    </button>)}
  </div>, document.body);
}
