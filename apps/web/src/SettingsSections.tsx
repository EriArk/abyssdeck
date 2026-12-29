import {
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Icon } from "./icons";
import { PanelDivider } from "./PanelDivider";
import { HelpButton } from "./WorkspaceHelp";
import "./settings-sections.css";

export type SettingsPage = {
  id: string;
  title: string;
  hint?: string;
  parent?: string;
  icon?: ComponentProps<typeof Icon>["name"];
  keywords?: string;
  admin?: boolean;
  render: (visible: boolean, go: (id: string) => void) => ReactNode;
};

function ancestry(pages: SettingsPage[], page: SettingsPage) {
  const chain = [page];
  let next = page;
  while (next.parent) {
    const parent = pages.find((p) => p.id === next.parent);
    if (!parent || chain.includes(parent)) break;
    chain.unshift(parent);
    next = parent;
  }
  return chain;
}

const normalize = (text: string) =>
  text.toLocaleLowerCase("ru").replaceAll("ё", "е").trim().replace(/\s+/g, " ");

function searchPages(pages: SettingsPage[], query: string) {
  const words = query.split(" ");
  return pages
    .flatMap((page) => {
      const title = normalize(page.title);
      const path = ancestry(pages, page)
        .slice(0, -1)
        .map((p) => p.title)
        .join(" › ");
      const own = normalize([title, page.hint, page.keywords].join(" "));
      const parent = normalize(path);
      // A category name alone shouldn't flood results with every descendant.
      if (
        !words.some((w) => own.includes(w)) ||
        !words.every((w) => own.includes(w) || parent.includes(w))
      )
        return [];
      // Prefer a matching page path (e.g. "Codex лимиты") over a mention in a hint.
      let rank = 4;
      if (title === query) rank = 0;
      else if (title.startsWith(query)) rank = 1;
      else if (title.includes(query)) rank = 2;
      else if (words.every((w) => title.includes(w) || parent.includes(w))) rank = 3;
      return [{ page, path, rank }];
    })
    .sort((a, b) => a.rank - b.rank);
}

export function SettingsLink({
  title,
  hint,
  onClick,
  onKeyDown,
  icon = "chevron",
  disabled,
}: {
  title: string;
  hint?: string;
  onClick: () => void;
  onKeyDown?: (event: KeyboardEvent<HTMLButtonElement>) => void;
  icon?: ComponentProps<typeof Icon>["name"];
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className="settings-link"
      onClick={onClick}
      onKeyDown={onKeyDown}
      disabled={disabled}
    >
      <span>
        <strong>{title}</strong>
        {hint && <small>{hint}</small>}
      </span>
      <Icon name={icon} />
    </button>
  );
}

/** Mount on first visit, retain forms/scroll afterwards; only the visible page may read. */
export function SettingsSections({
  open,
  docked,
  onClose,
  pages,
  overview,
}: {
  open: boolean;
  docked: boolean;
  onClose: () => void;
  pages: SettingsPage[];
  overview?: (visible: boolean, go: (id: string) => void) => ReactNode;
}) {
  const [selected, setSelected] = useState<string | null>(null),
    [search, setSearch] = useState(false),
    [query, setQuery] = useState(""),
    [compact, setCompact] = useState(true),
    [visited, setVisited] = useState<string[]>([]);
  const root = useRef<HTMLDivElement>(null),
    layout = useRef<HTMLDivElement>(null),
    homeScroll = useRef(0),
    content = useRef<HTMLDivElement>(null),
    searchButton = useRef<HTMLButtonElement>(null),
    input = useRef<HTMLInputElement>(null),
    results = useRef<HTMLElement>(null),
    returnFocus = useRef<HTMLElement | null>(null),
    history = useRef<{ id: string | null; trigger: HTMLElement | null }[]>([]),
    prefix = useId();
  const active = pages.find((p) => p.id === selected);
  const category = active && ancestry(pages, active)[0]?.id;
  const previous = history.current.at(-1);
  const backId = previous ? previous.id : active?.parent;
  const backTitle = pages.find((p) => p.id === backId)?.title ?? "Все настройки";
  const detail = !!active || search;
  const visible = open && !docked && detail && !search;
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const update = () => {
      if (el.clientWidth) setCompact(el.clientWidth < 640);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (visible && active && !visited.includes(active.id)) setVisited((v) => [...v, active.id]);
  }, [visible, active, visited]);
  useEffect(() => {
    if (selected && !pages.some((p) => p.id === selected)) {
      setSelected(null);
      history.current = [];
    }
  }, [selected, pages]);
  useLayoutEffect(() => {
    if (!open) return;
    const trigger = returnFocus.current;
    returnFocus.current = null;
    if (search) {
      input.current?.focus({ preventScroll: true });
      input.current?.select();
      return;
    }
    if (!selected && layout.current) layout.current.scrollTop = homeScroll.current;
    // Never put keyboard focus on a restart or another action just by going Back.
    const fallback = selected ? content.current : root.current;
    (trigger?.getClientRects().length ? trigger : fallback)?.focus({ preventScroll: true });
  }, [selected, search, open]);
  const go = (id: string) => {
    if (!pages.some((p) => p.id === id)) return;
    if (id !== selected) {
      const trigger = search ? searchButton.current : document.activeElement;
      history.current = [
        ...history.current,
        {
          id: selected,
          trigger:
            trigger instanceof HTMLButtonElement &&
            (trigger === searchButton.current || trigger.matches(".settings-link, [data-category]"))
              ? trigger
              : null,
        },
      ].slice(-30);
    }
    setSelected(id);
    setSearch(false);
  };
  const closeSearch = () => {
    returnFocus.current = searchButton.current;
    setSearch(false);
  };
  const back = () => {
    returnFocus.current = history.current.pop()?.trigger ?? null;
    setSelected(backId ?? null);
  };
  const normalized = normalize(query);
  const matches = search ? searchPages(pages, normalized) : [];
  const changeQuery = (value: string) => {
    setQuery(value);
    if (results.current) results.current.scrollTop = 0;
  };
  const searchKey = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeSearch();
    } else if (e.key === "Enter" && e.target === input.current) {
      e.preventDefault();
      if (normalized && matches[0]) go(matches[0].page.id);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const links = Array.from(
        results.current?.querySelectorAll<HTMLButtonElement>(".settings-link") ?? [],
      );
      if (!links.length) return;
      const index = e.target instanceof HTMLButtonElement ? links.indexOf(e.target) : -1;
      if (index < 0 && e.target !== input.current) return;
      e.preventDefault();
      const next = e.key === "ArrowDown" ? index + 1 : index === -1 ? links.length - 1 : index - 1;
      (links[next] ?? input.current)?.focus();
    }
  };
  return (
    <div
      ref={root}
      tabIndex={-1}
      className="settings-sections"
      data-help-context="home"
      data-detail={detail}
      data-compact={compact}
    >
      <div className="dialog-heading settings-heading">
        <h2>Настройки</h2>
        <button
          ref={searchButton}
          type="button"
          className="icon-button"
          aria-label="Найти настройку"
          title="Найти настройку"
          aria-expanded={search}
          onClick={() => (search ? closeSearch() : setSearch(true))}
        >
          <Icon name="search" />
        </button>
        <HelpButton />
        <button
          type="button"
          className="icon-button panel-close"
          onClick={onClose}
          aria-label="Закрыть настройки"
          title="Закрыть настройки"
        >
          <Icon name="close" />
        </button>
      </div>
      <div
        className="settings-layout"
        ref={layout}
        onScroll={(e) => {
          if (compact && !detail) homeScroll.current = e.currentTarget.scrollTop;
        }}
      >
        <PanelDivider
          target=".settings-overview"
          peer=".settings-content"
          storageKey="settings"
          label="Ширина категорий настроек"
          min={180}
          max={300}
        />
        <div className="settings-overview">
          <nav className="settings-categories" aria-label="Категории настроек">
            {!compact && overview && (
              <button
                type="button"
                aria-current={!detail ? "page" : undefined}
                onClick={() => {
                  history.current = [];
                  setSearch(false);
                  setSelected(null);
                }}
              >
                <Icon name="bolt" />
                <strong>Быстрые настройки</strong>
              </button>
            )}
            {pages
              .filter((p) => !p.parent)
              .map((p) => (
                <button
                  key={p.id}
                  type="button"
                  data-category={p.id}
                  data-admin={p.admin || undefined}
                  aria-current={!search && category === p.id ? "page" : undefined}
                  onClick={() => go(p.id)}
                >
                  <Icon name={p.icon ?? "settings"} />
                  <span>
                    <strong>{p.title}</strong>
                    {p.admin && <small>Администрирование</small>}
                  </span>
                  {compact && <Icon name="chevron" size={18} />}
                </button>
              ))}
          </nav>
        </div>
        <div ref={content} className="settings-content" tabIndex={-1}>
          <div className="settings-home" hidden={detail}>
            {overview?.(open && !docked && !detail, go)}
          </div>
          <div className="settings-path" hidden={!active || search}>
            <button
              type="button"
              aria-label={
                active?.parent || backId ? "Назад в настройках" : "Все категории настроек"
              }
              title={backTitle}
              onClick={back}
            >
              <Icon name="back" />
              <span>{backTitle}</span>
            </button>
          </div>
          {search && (
            <div className="settings-finder">
              <div className="settings-search">
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Закрыть поиск настроек"
                  title="Назад"
                  onKeyDown={searchKey}
                  onClick={closeSearch}
                >
                  <Icon name="back" />
                </button>
                <input
                  ref={input}
                  type="search"
                  aria-label="Поиск по настройкам"
                  aria-controls={`${prefix}matches`}
                  placeholder="Тема, пароль, лимиты…"
                  autoComplete="off"
                  enterKeyHint="go"
                  value={query}
                  onKeyDown={searchKey}
                  onChange={(e) => changeQuery(e.target.value)}
                />
                {query && (
                  <button
                    type="button"
                    className="icon-button settings-clear"
                    aria-label="Очистить поиск"
                    title="Очистить поиск"
                    onKeyDown={searchKey}
                    onClick={() => {
                      changeQuery("");
                      input.current?.focus();
                    }}
                  >
                    <Icon name="close" size={18} />
                  </button>
                )}
              </div>
              <section
                ref={results}
                id={`${prefix}matches`}
                className="settings-section settings-search-results"
                aria-label="Результаты поиска"
              >
                <p role="status">{normalized ? `Найдено: ${matches.length}` : "Все настройки"}</p>
                {!matches.length && <p>Попробуй другое название или действие.</p>}
                {matches.map(({ page, path }) => (
                  <SettingsLink
                    key={page.id}
                    title={page.title}
                    hint={path || "Раздел"}
                    onKeyDown={searchKey}
                    onClick={() => go(page.id)}
                  />
                ))}
              </section>
            </div>
          )}
          {pages
            .filter((p) => visited.includes(p.id) || (visible && active?.id === p.id))
            .map((p) => (
              <section
                key={p.id}
                id={prefix + p.id}
                className="settings-section"
                data-page={p.id}
                hidden={!detail || search || active?.id !== p.id}
                aria-labelledby={`${prefix}${p.id}-title`}
              >
                <h3 id={`${prefix}${p.id}-title`} className="settings-section-title">
                  {p.title}
                </h3>
                {p.hint && <p className="settings-page-hint">{p.hint}</p>}
                {p.render(visible && active?.id === p.id, go)}
              </section>
            ))}
        </div>
      </div>
    </div>
  );
}
