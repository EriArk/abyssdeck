import {
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

const searchField = ".file-browser-search input";
const pathField = ".file-browser-address input";
// Same limit as the existing project directory query, including UTF-16 units.
export const maxFolderSearch = 120;
const entries = (root: HTMLElement) =>
  Array.from(root.querySelectorAll<HTMLButtonElement>(".file-browser-entry:enabled"));

function focusEntry(button: HTMLButtonElement | undefined) {
  if (!button || getComputedStyle(button).visibility !== "visible") return;
  button.focus({ preventScroll: true });
  button.scrollIntoView({ block: "nearest", inline: "nearest" });
}

const atPath = (buttons: HTMLButtonElement[], path: string) =>
  buttons.find((b) => b.closest<HTMLElement>("[data-file-path]")?.dataset.filePath === path);

function selectField(root: HTMLElement, selector: string) {
  const input = root.querySelector<HTMLInputElement>(selector);
  input?.focus();
  input?.select();
}

// Use the mounted browser's controls for travel. It owns the per-source history,
// scroll positions and disabled state. Never intercept sibling windows or editors.
export function useProjectFileNavigation({
  dialog,
  path,
  selected,
  busy,
  enabled,
  search,
  filter,
  onSearch,
  onClose,
}: {
  dialog: RefObject<HTMLDialogElement | null>;
  path: string;
  selected: string;
  busy: boolean;
  enabled: boolean;
  search: string;
  filter: string;
  onSearch: (value: string) => void;
  onClose: () => void;
}) {
  const [composing, setComposing] = useState(false);
  const pending = useRef<{ folder: string; entry: string } | null>(null);

  // Coalesce typing into one bounded directory read. Keep an unsubmitted draft
  // when focus has moved elsewhere (especially to a preview or action dialog).
  useEffect(() => {
    if (!enabled || composing || filter === search || search.length > maxFolderSearch) return;
    const timer = setTimeout(() => {
      const root = dialog.current;
      if (
        root?.open &&
        !document.hidden &&
        root.querySelector(searchField) === document.activeElement
      )
        onSearch(search);
    }, 400);
    return () => clearTimeout(timer);
  }, [enabled, composing, search, filter, dialog, onSearch]);

  // Restore keyboard focus before the new directory is visible. Otherwise
  // the next shortcut may land on the document instead of this dialog.
  useLayoutEffect(() => {
    const root = dialog.current;
    const request = pending.current;
    if (busy || !request) return;
    pending.current = null;
    if (!enabled || !root?.open || request.folder !== path || selected) return;
    const active = document.activeElement;
    if (active !== root && active !== document.body && !active?.closest(".file-browser-travel"))
      return;
    const buttons = entries(root);
    if (buttons.length) focusEntry(atPath(buttons, request.entry) ?? buttons[0]);
    else root.focus({ preventScroll: true });
  }, [dialog, enabled, path, busy, selected]);

  const beforeNavigate = (next: string) => {
    const active = document.activeElement;
    pending.current =
      next !== path &&
      active?.matches(":focus-visible") &&
      active.closest(".file-browser-entry, .file-browser-travel, .file-browser-address")
        ? { folder: next, entry: path }
        : null;
  };
  const closePreview = () => {
    const root = dialog.current;
    const row = root && atPath(entries(root), selected);
    onClose();
    // On compact screens visibility is restored when the preview is unmounted.
    // Use the original row only. A refresh may have removed or replaced it.
    requestAnimationFrame(() => {
      if (!root?.open || root.querySelector(".file-browser-detail, dialog[open]")) return;
      if (row?.isConnected) focusEntry(row);
      else root.focus({ preventScroll: true });
    });
  };
  const clearSearch = () => {
    onSearch("");
    dialog.current?.querySelector<HTMLInputElement>(searchField)?.focus();
  };
  const onClick = (event: MouseEvent<HTMLDialogElement>) => {
    const root = event.currentTarget;
    const target = event.target;
    if (!(target instanceof Element) || target.closest("dialog") !== root) return;
    // FileBrowser replaces the breadcrumb row with a form on this click.
    if (target.closest("div.file-browser-address > button")) {
      requestAnimationFrame(() => {
        if (root.open) selectField(root, pathField);
      });
    }
    // In compact mode opening a preview hides the focused row. On a wide
    // screen keep the row focused so the next arrow key still navigates.
    if (event.detail === 0 && target.closest(".file-browser-entry[aria-expanded]")) {
      requestAnimationFrame(() => {
        if (root.open && getComputedStyle(target).visibility === "hidden")
          root.querySelector<HTMLButtonElement>(".file-browser-detail > header > button")?.focus();
      });
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDialogElement>) => {
    const root = event.currentTarget;
    const target = event.target;
    if (
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
      event.key === "Process" ||
      !(target instanceof HTMLElement) ||
      target.closest("dialog") !== root
    )
      return;
    const { key, ctrlKey, metaKey, altKey, shiftKey } = event;
    const plain = !ctrlKey && !metaKey && !altKey && !shiftKey;
    if (target.matches(pathField)) {
      if (plain && key === "Escape") {
        event.preventDefault();
        root
          .querySelector<HTMLButtonElement>('form.file-browser-address button[type="button"]')
          ?.click();
        requestAnimationFrame(() =>
          root.querySelector<HTMLButtonElement>("div.file-browser-address > button")?.focus(),
        );
      }
      return;
    }
    if (target.matches(searchField)) {
      if (plain && key === "Escape") {
        event.preventDefault();
        if (filter || search) clearSearch();
        else root.focus({ preventScroll: true });
      } else if (plain && key === "ArrowDown" && search === filter && !busy) {
        event.preventDefault();
        focusEntry(entries(root)[0]);
      }
      return;
    }
    if (
      target.closest("input,textarea,select,[contenteditable],.panel-divider,.window-resize-grip")
    )
      return;
    if (plain && key === "Escape" && selected) {
      event.preventDefault();
      closePreview();
      return;
    }
    if (target.closest(".file-browser-detail")) return;
    if (
      (plain && key === "/") ||
      ((ctrlKey || metaKey) && !shiftKey && !altKey && event.code === "KeyF")
    ) {
      event.preventDefault();
      selectField(root, searchField);
      return;
    }
    if (altKey && !ctrlKey && !metaKey && !shiftKey) {
      const travel = {
        ArrowLeft: "Назад по папкам",
        ArrowRight: "Вперёд по папкам",
        ArrowUp: "Папка выше",
      };
      const label = travel[key as keyof typeof travel];
      if (label) {
        event.preventDefault();
        root
          .querySelector<HTMLButtonElement>(`.file-browser-travel button[aria-label="${label}"]`)
          ?.click();
      }
      return;
    }
    if (busy) return;
    const entry = target.closest<HTMLButtonElement>(".file-browser-entry");
    if (entry && (key === "ContextMenu" || (shiftKey && key === "F10"))) {
      const menu = entry.parentElement?.querySelector<HTMLButtonElement>(".project-file-more");
      if (menu) {
        event.preventDefault();
        menu.click();
      }
      return;
    }
    if (!plain) return;
    if (entry && key === " ") {
      const checkbox =
        entry.parentElement?.querySelector<HTMLInputElement>('input[type="checkbox"]');
      if (checkbox) {
        event.preventDefault();
        if (!event.repeat) checkbox.click();
      }
      return;
    }
    if (!entry && target !== root) return;
    if (!["Home", "End", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(key)) return;
    const buttons = entries(root);
    if (!buttons.length) return;
    const grid = root.querySelector('[data-view="icons"] .file-browser-entries');
    if (!grid && (key === "ArrowLeft" || key === "ArrowRight")) return;
    event.preventDefault();
    const columns = grid ? getComputedStyle(grid).gridTemplateColumns.split(" ").length : 1;
    const index = entry ? buttons.indexOf(entry) : -1;
    const delta =
      key === "ArrowLeft" ? -1 : key === "ArrowRight" ? 1 : key === "ArrowUp" ? -columns : columns;
    const next =
      key === "End" ? buttons.length - 1 : key === "Home" || index < 0 ? 0 : index + delta;
    focusEntry(buttons[Math.max(0, Math.min(next, buttons.length - 1))]);
  };
  return {
    beforeNavigate,
    closePreview,
    clearSearch,
    events: enabled
      ? {
          onKeyDown,
          onClick,
          onCompositionStart: () => setComposing(true),
          onCompositionEnd: () => setComposing(false),
        }
      : {},
  };
}
