import type {
  ResultCategory,
  ResultItem,
  ResultSearchHit,
  ResultSearchPage,
  ResultSearchQuery,
} from "@codex-web/shared";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { pageWorkspace } from "./accountStorage";
import { ApiError, api, messageOf } from "./api";
import { Icon } from "./icons";
import { ResultBatchActions, resultSelectable } from "./ResultBatchActions";
import { ResultFilePreview } from "./ResultFilePreview";
import { useWorkspaceDialog } from "./useWorkspaceDialog";
import "./result-search.css";
import "./resultSearchSurface.css";

function matchedTitle(title: string, query: string) {
  const term = query.trim().toLocaleLowerCase("ru");
  if (!term) return title;
  const start = title.toLocaleLowerCase("ru").indexOf(term);
  const end = start + term.length;
  // The server also matches normalized forms. Never replace the real name
  // or highlight a different substring if normalized offsets don't line up.
  if (start < 0 || title.slice(start, end).toLocaleLowerCase("ru") !== term) return title;
  return (
    <>
      {title.slice(0, start)}
      <mark>{title.slice(start, end)}</mark>
      {title.slice(end)}
    </>
  );
}

export function ResultSearch({
  endpoint,
  initialCategory,
  onClose,
  onSelect,
  onTurn,
}: {
  endpoint: string;
  initialCategory: ResultCategory;
  onClose: () => void;
  onSelect: (id: string) => void;
  onTurn?: (id: string, threadId?: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useWorkspaceDialog(dialog, true, "result-search");
  const [query, setQuery] = useState(""),
    [category, setCategory] = useState<ResultSearchQuery["category"]>(
      initialCategory === "files" || initialCategory === "images" ? initialCategory : "all",
    ),
    [sort, setSort] = useState<ResultSearchQuery["sort"]>("newest");
  const [page, setPage] = useState<ResultSearchPage | null>(null),
    [busy, setBusy] = useState(true),
    [error, setError] = useState("");
  const [selected, setSelected] = useState<ResultSearchHit | null>(null),
    [opened, setOpened] = useState<ResultItem | null>(null),
    [openError, setOpenError] = useState("");
  const [selecting, setSelecting] = useState(false);
  const [chosen, setChosen] = useState<ResultItem[]>([]);
  const chosenIds = new Set(chosen.map((item) => item.id));
  const [adding, setAdding] = useState<ReadonlySet<string> | null>(null);
  const selectBusy = adding !== null;
  const [selectError, setSelectError] = useState("");
  const selectionRequest = useRef<AbortController | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: selection belongs to one exact Results endpoint.
  useEffect(() => {
    setChosen([]);
    setAdding(null);
    setSelectError("");
    return () => {
      selectionRequest.current?.abort();
      selectionRequest.current = null;
    };
  }, [endpoint]);
  const resolveHit = async (hit: ResultSearchHit, signal: AbortSignal) => {
    const item = await api<ResultItem>(`${endpoint}/${encodeURIComponent(hit.id)}`, { signal });
    if (item.id !== hit.id || (hit.threadId && item.threadId && item.threadId !== hit.threadId))
      throw new Error("Получен другой результат. Обновите поиск.");
    return {
      ...item,
      threadId:
        item.threadId ??
        hit.threadId ??
        endpoint.match(/\/(?:threads|conversations)\/([^/]+)\/results/)?.[1],
    };
  };
  const choose = async (hits: ResultSearchHit[]) => {
    if (selectionRequest.current || selectBusy) return;
    const candidates = hits.filter((hit) => !chosenIds.has(hit.id)).slice(0, 100 - chosen.length);
    if (!candidates.length) return;
    const controller = new AbortController();
    selectionRequest.current = controller;
    // Reflect the tap immediately. Only confirmed items enter the batch actions.
    setAdding(new Set(candidates.map((hit) => hit.id)));
    setSelectError("");
    try {
      const items = [...chosen];
      for (const hit of candidates) {
        if (controller.signal.aborted) return;
        const item = await resolveHit(hit, controller.signal);
        if (!resultSelectable(item)) throw new Error("Этот результат нельзя добавить в пакет.");
        items.push(item);
      }
      if (!controller.signal.aborted) setChosen(items);
    } catch (e) {
      if (!controller.signal.aborted) setSelectError(messageOf(e));
    } finally {
      if (selectionRequest.current === controller) selectionRequest.current = null;
      if (!controller.signal.aborted) setAdding(null);
    }
  };
  const pending = useRef<AbortController | null>(null),
    opening = useRef<AbortController | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const scope = JSON.stringify([endpoint, query.trim(), category, sort]);
  const activeScope = useRef(scope);
  activeScope.current = scope;
  const load = async (more = false) => {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    const captured = scope;
    setBusy(true);
    setError("");
    const params = new URLSearchParams({ q: query.trim(), category, sort });
    if (more && page?.nextCursor) params.set("cursor", page.nextCursor);
    try {
      const next = await api<ResultSearchPage>(`${endpoint}/search?${params}`, {
        signal: controller.signal,
      });
      if (controller.signal.aborted || activeScope.current !== captured) return;
      setPage((old) =>
        more && old
          ? {
              ...next,
              scanned: old.scanned + next.scanned,
              items: [
                ...new Map([...old.items, ...next.items].map((item) => [item.id, item])).values(),
              ].slice(0, 200),
            }
          : next,
      );
    } catch (e) {
      if (controller.signal.aborted || activeScope.current !== captured) return;
      if (more && e instanceof ApiError && e.code === "RESULTS_CHANGED") {
        // A replaced branch invalidates file references, even in the same chat.
        selectionRequest.current?.abort();
        selectionRequest.current = null;
        opening.current?.abort();
        setAdding(null);
        setChosen([]);
        setSelectError("");
        setSelected(null);
        setOpened(null);
        setPage(null);
        void load();
        return;
      }
      setError(messageOf(e));
    } finally {
      if (!controller.signal.aborted && activeScope.current === captured) setBusy(false);
    }
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: The scope owns cancellation and replaces the list only on an explicit query/filter change.
  useEffect(() => {
    pending.current?.abort();
    opening.current?.abort();
    setPage(null);
    setError("");
    setSelected(null);
    setOpened(null);
    setBusy(true);
    if (scroll.current) scroll.current.scrollTop = 0;
    const timer = setTimeout(() => void load(), 220);
    return () => {
      clearTimeout(timer);
      pending.current?.abort();
      opening.current?.abort();
    };
  }, [scope]);
  const open = async (hit: ResultSearchHit) => {
    opening.current?.abort();
    const controller = new AbortController();
    opening.current = controller;
    setSelected(hit);
    setOpened(null);
    setOpenError("");
    try {
      const item = await resolveHit(hit, controller.signal);
      if (!controller.signal.aborted) setOpened(item);
    } catch (e) {
      if (!controller.signal.aborted) setOpenError(messageOf(e));
    }
  };
  const closeFile = () => {
    opening.current?.abort();
    setSelected(null);
    setOpened(null);
  };
  const hits = page?.items ?? [];
  const index = hits.findIndex((item) => item.id === selected?.id);
  const previous = hits[index - 1];
  const next = hits[index + 1];
  const turnId = opened?.turnId;
  const filtered = !!query.trim() || category !== "all";
  return createPortal(
    <>
      <dialog
        ref={dialog}
        className="result-search-dialog workspace-window"
        data-window-source={endpoint}
        aria-label="Поиск файлов в результатах"
        tabIndex={-1}
        onCancel={(e) => {
          e.preventDefault();
          onClose();
        }}
      >
        <header>
          <Icon name="search" />
          <h2>Поиск файлов</h2>
          {pageWorkspace && (
            <button
              type="button"
              className="icon-button"
              aria-label="Выбрать несколько найденных файлов"
              title={selecting ? "Завершить выбор" : "Выбрать несколько файлов"}
              aria-pressed={selecting}
              onClick={() => setSelecting((v) => !v)}
            >
              <Icon name="select" />
            </button>
          )}
          <button
            type="button"
            className="icon-button"
            aria-label="Закрыть поиск результатов"
            title="Закрыть поиск"
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </header>
        <div className="result-search-tools">
          <div className="result-search-controls">
            <div className="result-search-field">
              <input
                ref={input}
                type="search"
                enterKeyHint="search"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                aria-label="Название файла"
                placeholder="Имя или расширение"
                maxLength={120}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) e.currentTarget.blur();
                }}
              />
              {query && (
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Очистить запрос"
                  title="Очистить запрос"
                  onClick={() => {
                    setQuery("");
                    input.current?.focus({ preventScroll: true });
                  }}
                >
                  <Icon name="close" size={17} />
                </button>
              )}
            </div>
            <select
              aria-label="Тип результатов"
              value={category}
              onChange={(e) => setCategory(e.target.value as ResultSearchQuery["category"])}
            >
              <option value="all">Все типы</option>
              <option value="files">Файлы</option>
              <option value="images">Изображения</option>
            </select>
            <select
              aria-label="Порядок результатов"
              value={sort}
              onChange={(e) => setSort(e.target.value as ResultSearchQuery["sort"])}
            >
              <option value="newest">С новых</option>
              <option value="oldest">Со старых</option>
              <option value="name">По имени</option>
            </select>
          </div>
          <div className="result-search-batch" hidden={!selecting}>
            <button
              type="button"
              className="secondary"
              disabled={
                selectBusy || chosen.length >= 100 || !hits.some((item) => !chosenIds.has(item.id))
              }
              onClick={() => void choose(hits)}
            >
              {selectBusy
                ? "Добавляем файлы…"
                : chosen.length >= 100
                  ? "Выбрано 100 файлов"
                  : "Выбрать найденные на странице"}
            </button>
            {selectError && <p role="status">{selectError}</p>}
            <ResultBatchActions
              client={/^(?:\/api)?\/gpt\//.test(endpoint) ? "gpt" : "codex"}
              items={[]}
              selected={chosen}
              onSelect={setChosen}
              onClose={() => setSelecting(false)}
              hideSelectLoaded
              loading={selectBusy}
            />
          </div>
        </div>
        <div className="result-search-list" ref={scroll} aria-busy={busy}>
          {hits.map((hit) => (
            <div className="result-search-row" data-selecting={selecting} key={hit.id}>
              {selecting && (
                <label className="result-search-check">
                  <input
                    type="checkbox"
                    aria-label={`Выбрать ${hit.title}`}
                    checked={chosenIds.has(hit.id) || !!adding?.has(hit.id)}
                    aria-busy={adding?.has(hit.id)}
                    disabled={selectBusy || (chosen.length >= 100 && !chosenIds.has(hit.id))}
                    onChange={(e) =>
                      e.target.checked
                        ? void choose([hit])
                        : setChosen((items) => items.filter((item) => item.id !== hit.id))
                    }
                  />
                </label>
              )}
              <button
                type="button"
                className="result-search-open"
                onClick={() => void open(hit)}
                aria-label={`Открыть ${hit.title}`}
                title={hit.title}
              >
                <Icon name={hit.type === "image" ? "image" : "file"} />
                <span>
                  <strong>{matchedTitle(hit.title, query)}</strong>
                  <small>
                    {hit.threadTitle && <span title={hit.threadTitle}>{hit.threadTitle}</span>}
                    <time dateTime={hit.createdAt}>
                      {new Date(hit.createdAt).toLocaleString("ru", {
                        day: "numeric",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </time>
                  </small>
                </span>
              </button>
              <button
                type="button"
                className="icon-button result-search-reveal"
                aria-label={`В ленте: ${hit.title}`}
                title="Показать в ленте результатов"
                onClick={() => {
                  onSelect(hit.id);
                  onClose();
                }}
              >
                <Icon name="results" size={18} />
                <span>В ленте</span>
              </button>
            </div>
          ))}
          {busy && (
            <p role="status" className="result-search-message">
              Ищем…
            </p>
          )}
          {error && (
            <p role="status" className="result-search-message">
              {error}{" "}
              <button type="button" className="secondary" onClick={() => void load(!!page)}>
                Повторить
              </button>
            </p>
          )}
          {!busy && !error && page && !page.items.length && (
            <div className="result-search-message" role="status">
              <strong>
                {page.nextCursor
                  ? "Пока нет совпадений"
                  : filtered
                    ? "Ничего не найдено"
                    : "В этом чате пока нет файлов и изображений"}
              </strong>
              {page.nextCursor ? (
                <span>Проверено {page.scanned}. Можно продолжить поиск.</span>
              ) : (
                filtered && (
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => {
                      setQuery("");
                      setCategory("all");
                    }}
                  >
                    Сбросить фильтры
                  </button>
                )
              )}
            </div>
          )}
          {!error && page?.nextCursor && page.items.length < 200 && (
            <button
              type="button"
              className="secondary result-search-more"
              disabled={busy}
              onClick={() => void load(true)}
            >
              Показать ещё
            </button>
          )}
          {page?.nextCursor && page.items.length >= 200 && (
            <p>Показано 200 файлов. Уточни название или тип.</p>
          )}
        </div>
        <footer>
          <small aria-live="polite">
            {page ? `${page.nextCursor ? "Показано" : "Найдено"} ${hits.length}` : null}
          </small>
          <button
            type="button"
            className="icon-button"
            aria-label="Обновить поиск результатов"
            title="Обновить поиск"
            disabled={busy}
            onClick={() => {
              setPage(null);
              void load();
            }}
          >
            <Icon name="refresh" />
          </button>
        </footer>
      </dialog>
      {selected && (
        <ResultFilePreview
          result={opened ?? { ...selected, payload: {} }}
          resolving={!opened && !openError}
          resolutionError={openError}
          onClose={closeFile}
          navigation={
            index < 0
              ? undefined
              : {
                  index,
                  count: hits.length,
                  previous: previous ? () => void open(previous) : undefined,
                  next: next ? () => void open(next) : undefined,
                }
          }
          onSource={
            turnId && onTurn
              ? () => {
                  onTurn(turnId, opened?.threadId);
                  onClose();
                }
              : undefined
          }
        />
      )}
    </>,
    document.body,
  );
}
