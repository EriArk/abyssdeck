import { type KeyboardEvent, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { helpArticle, helpArticles, helpCategories, searchHelp } from "./helpContent";
import { Icon } from "./icons";
import { PanelDivider } from "./PanelDivider";
import { useWorkspaceDialog } from "./useWorkspaceDialog";
import { ShortcutReference } from "./WorkspaceCommands";
import type { HelpTopic } from "./WorkspaceHelp";

type Position = {
  id: string | null;
  query: string;
  scroll: number;
  listScroll: number;
  entry?: string;
};
const home: Position = { id: null, query: "", scroll: 0, listScroll: 0 };
const categories = helpCategories.map((category) => {
  const articles = helpArticles.filter((entry) => entry.category === category);
  const groups = [...new Set(articles.map((entry) => entry.group))].map((name) => ({
    name,
    articles: articles.filter((entry) => entry.group === name),
  }));
  return { category, groups, count: articles.length };
});

export function HelpGuide({ initial, onClose }: { initial: HelpTopic; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null),
    body = useRef<HTMLDivElement>(null),
    catalog = useRef<HTMLElement>(null),
    heading = useRef<HTMLHeadingElement>(null),
    search = useRef<HTMLInputElement>(null);
  const [position, setPosition] = useState<Position>({
    ...home,
    id: initial === "home" ? null : initial,
  });
  const { query } = position;
  const [expanded, setExpanded] = useState(
    () => new Set([helpArticle(initial)?.category ?? "Основы"]),
  );
  const history = useRef<Position[]>([]);
  const nextFocus = useRef<"article" | "catalog" | "search" | undefined>(undefined);
  useWorkspaceDialog(dialog, true, "help");
  const article = position.id ? helpArticle(position.id) : undefined;
  const results = query.trim() ? searchHelp(query) : null;
  const remember = (entry?: string) => {
    history.current = [
      ...history.current.slice(-49),
      {
        ...position,
        entry,
        scroll: body.current?.scrollTop ?? 0,
        // In single-pane mode the hidden list reports zero even if it was scrolled.
        listScroll: catalog.current?.clientHeight ? catalog.current.scrollTop : position.listScroll,
      },
    ];
  };
  const open = (id: string) => {
    const selected = helpArticle(id);
    if (!selected) return;
    setExpanded((old) => new Set([...old, selected.category]));
    if (position.id !== id) remember(id);
    nextFocus.current = "article";
    setPosition({ ...position, id, scroll: 0, entry: undefined });
  };
  const index = () => {
    if (position.id) remember();
    nextFocus.current = "catalog";
    setPosition({ ...home });
  };
  const back = () => {
    const previous = history.current.pop() ?? { ...home, entry: position.id ?? undefined };
    nextFocus.current = previous.id ? "article" : "catalog";
    setPosition(previous);
  };
  const changeQuery = (text: string) => {
    if (position.id) remember();
    nextFocus.current = "search";
    setPosition({ ...home, query: text });
  };
  const searchKey = (event: KeyboardEvent) => {
    if (
      !results?.length ||
      event.nativeEvent.isComposing ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    if (event.key === "Enter" && event.target === search.current) {
      event.preventDefault();
      if (!event.repeat && results[0]) open(results[0].id);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const rows = Array.from(
        catalog.current?.querySelectorAll<HTMLButtonElement>(".help-entry") ?? [],
      );
      const current = rows.findIndex((row) => row === event.target);
      if (current < 0 && event.target !== search.current) return;
      event.preventDefault();
      const next =
        event.key === "ArrowDown" ? current + 1 : current < 0 ? rows.length - 1 : current - 1;
      (rows[next] ?? search.current)?.focus();
    }
  };
  useLayoutEffect(() => {
    const focus = nextFocus.current;
    nextFocus.current = undefined;
    if (body.current) body.current.scrollTop = position.scroll;
    if (catalog.current && focus !== "article") catalog.current.scrollTop = position.listScroll;
    if (focus === "search") search.current?.focus({ preventScroll: true });
    if (focus === "article") heading.current?.focus({ preventScroll: true });
    if (focus === "catalog") {
      const row =
        position.entry &&
        catalog.current?.querySelector<HTMLElement>(`[data-help-id="${position.entry}"]`);
      const target = row && row.getClientRects().length ? row : catalog.current;
      target?.focus({ preventScroll: true });
      if (row && target === row) row.scrollIntoView({ block: "nearest" });
    }
  }, [position]);
  return createPortal(
    <dialog
      ref={dialog}
      className="workspace-window workspace-help"
      aria-label="Справка и клавиши"
      tabIndex={-1}
      data-index={!article}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <header className="help-heading">
        {(article || history.current.length > 0) && (
          <button
            type="button"
            className="icon-button help-back"
            aria-label="Назад"
            title="Назад"
            onClick={back}
          >
            <Icon name="back" />
          </button>
        )}
        <h2>Справка</h2>
        <button
          type="button"
          className="icon-button help-index-key"
          onClick={index}
          aria-label="Оглавление справки"
          title="Оглавление"
        >
          <Icon name="menu" size={18} />
          <span>Оглавление</span>
        </button>
        <button
          type="button"
          className="icon-button help-keys"
          onClick={() => open("keys")}
          aria-label="Клавиши"
          title="Клавиши"
        >
          <Icon name="keyboard" />
          <span>Клавиши</span>
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label="Закрыть справку"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </header>
      <div className="help-toolbar">
        <div className="help-search">
          <Icon name="search" size={18} />
          <input
            ref={search}
            aria-label="Поиск по справке"
            aria-controls="help-index"
            type="search"
            autoComplete="off"
            autoCapitalize="none"
            enterKeyHint="go"
            value={query}
            maxLength={180}
            placeholder="Найти в справке"
            onChange={(e) => changeQuery(e.target.value)}
            onKeyDown={searchKey}
          />
          {query && (
            <button
              type="button"
              className="icon-button"
              title="Очистить поиск"
              aria-label="Очистить поиск"
              onClick={() => changeQuery("")}
            >
              <Icon name="close" size={16} />
            </button>
          )}
        </div>
      </div>
      <div className="help-layout">
        <PanelDivider
          target=".help-index"
          peer=".help-content"
          storageKey="help"
          label="Ширина каталога справки"
          min={200}
          max={450}
        />
        <nav
          ref={catalog}
          id="help-index"
          tabIndex={-1}
          className="help-index"
          aria-label="Категории справки"
        >
          {results ? (
            <>
              <p className="help-match-count" role="status">
                Найдено статей: {results.length}
              </p>
              {results.length ? (
                results.map((entry) => (
                  <button
                    type="button"
                    className="help-entry"
                    key={entry.id}
                    data-help-id={entry.id}
                    onKeyDown={searchKey}
                    onClick={() => open(entry.id)}
                    aria-current={article?.id === entry.id ? "page" : undefined}
                  >
                    <strong>{entry.title}</strong>
                    <small>
                      {entry.category} · {entry.group}
                    </small>
                    <span>{entry.summary}</span>
                  </button>
                ))
              ) : (
                <p>Ничего не найдено. Сократи запрос или введи название кнопки.</p>
              )}
              {!results.length && (
                <button type="button" className="secondary" onClick={() => changeQuery("")}>
                  Сбросить поиск
                </button>
              )}
            </>
          ) : (
            categories.map(({ category, groups, count }) => (
              <details
                key={category}
                open={expanded.has(category)}
                onToggle={(event) => {
                  const opened = event.currentTarget.open;
                  setExpanded((old) => {
                    if (old.has(category) === opened) return old;
                    const next = new Set(old);
                    if (opened) next.add(category);
                    else next.delete(category);
                    return next;
                  });
                }}
              >
                <summary>
                  <Icon name="chevron" size={15} />
                  <span>{category}</span>
                  <small aria-hidden="true">{count}</small>
                </summary>
                {groups.map((group) => (
                  <section key={group.name}>
                    <h3>{group.name}</h3>
                    {group.articles.map((entry) => (
                      <button
                        type="button"
                        className="help-entry"
                        data-help-id={entry.id}
                        key={entry.id}
                        onClick={() => open(entry.id)}
                        aria-current={article?.id === entry.id ? "page" : undefined}
                      >
                        {entry.title}
                      </button>
                    ))}
                  </section>
                ))}
              </details>
            ))
          )}
        </nav>
        <div className="help-content" ref={body}>
          {article ? (
            <article key={article.id} aria-labelledby="help-article-title">
              <p className="help-breadcrumb">
                {article.category} · {article.group}
              </p>
              <h2 id="help-article-title" ref={heading} tabIndex={-1}>
                {article.title}
              </h2>
              <p className="help-lead">{article.summary}</p>
              {article.id === "keys" && (
                <details className="help-bindings">
                  <summary>Мои сочетания клавиш</summary>
                  <ShortcutReference />
                </details>
              )}
              {article.sections.length >= 3 && (
                <nav className="help-contents" aria-label="В этой статье">
                  {article.sections.map((section, i) => (
                    <button
                      type="button"
                      key={section.title}
                      onClick={() => {
                        const target = body.current?.querySelector<HTMLElement>(
                          `[data-section="${i}"]`,
                        );
                        target?.scrollIntoView({ block: "start" });
                        target?.focus({ preventScroll: true });
                      }}
                    >
                      {section.title}
                    </button>
                  ))}
                </nav>
              )}
              {article.sections.map((section, i) => (
                <section key={section.title}>
                  <h3 data-section={i} tabIndex={-1}>
                    {section.title}
                  </h3>
                  {section.paragraphs.map((paragraph) => (
                    <p key={paragraph}>{paragraph}</p>
                  ))}
                  {section.steps && (
                    <ol>
                      {section.steps.map((step) => (
                        <li key={step}>{step}</li>
                      ))}
                    </ol>
                  )}
                  {section.bullets && (
                    <ul>
                      {section.bullets.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  )}
                </section>
              ))}
              {article.related.length > 0 && (
                <nav className="help-related" aria-label="Связанные статьи">
                  <h3>Смотри также</h3>
                  {article.related.map((id) => (
                    <button type="button" className="secondary" key={id} onClick={() => open(id)}>
                      {helpArticle(id)?.title}
                    </button>
                  ))}
                </nav>
              )}
            </article>
          ) : (
            <article>
              <h2>Руководство пользователя</h2>
              <p>
                Выбери статью слева или введи несколько слов. Поиск учитывает весь текст. Enter
                открывает первое совпадение.
              </p>
              <div className="help-related">
                {["start", "commands", "codex-catalog", "file-search"].map((id) => (
                  <button key={id} type="button" className="secondary" onClick={() => open(id)}>
                    {helpArticle(id)?.title}
                  </button>
                ))}
                <h3>Пошаговые примеры</h3>
                {helpArticles
                  .filter((entry) => entry.category === "Рабочие циклы")
                  .map((entry) => (
                    <button
                      type="button"
                      className="secondary"
                      key={entry.id}
                      onClick={() => open(entry.id)}
                    >
                      {entry.title}
                    </button>
                  ))}
              </div>
            </article>
          )}
        </div>
      </div>
    </dialog>,
    document.body,
  );
}
