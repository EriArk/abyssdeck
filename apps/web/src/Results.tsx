import type { ResultItem } from "@codex-web/shared";
import {
  emptyResultCounts,
  type ResultCategory,
  type ResultCounts,
  resultCategory,
} from "@codex-web/shared";
import type { ArtifactSelection } from "./ArtifactMarkdown";
import { FileViewerDialog } from "./FileViewerDialog";
import { ResultBatchActions, resultSelectable } from "./ResultBatchActions";
import { ResultCard } from "./ResultCard";
import { ResultFilePreview } from "./ResultFilePreview";
import { ResultFilters, resultLabels } from "./ResultFilters";
import { resultPreview } from "./resultPreview";
import { useResultImages } from "./useResultImages";
import "./resultCategories.css";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Icon } from "./icons";
import { LiveCommandOutput } from "./LiveCommandOutput";
import { PreviewViewer } from "./PreviewViewer";
import { TurnDetails } from "./TurnDetails";
import type { Activity, Result } from "./types";
import { restoreWorkspaceWindow } from "./workspaceWindowRegistry";
import "./resultsFeed.css";

const categoryIcon: Record<ResultCategory, string> = {
  all: "results",
  files: "file",
  images: "image",
  links: "link",
  demos: "remote",
  reasoning: "chat",
  work: "activity",
};
const categoryEmpty: Record<ResultCategory, string> = {
  all: "Пока нет результатов.",
  files: "В этом чате пока нет файлов",
  images: "В этом чате пока нет изображений",
  links: "В этом чате пока нет ссылок",
  demos: "В этом чате пока нет HTML-демо",
  reasoning: "Пока нет рассуждений",
  work: "Пока нет сохранённых действий",
};
const feedLabel = (category: ResultCategory) =>
  category === "work" ? "Сохранённые действия" : resultLabels[category];

export function Results({
  galleryEndpoint,
  sourceClient,
  focusVersion = 0,
  onRetry,
  category = "files",
  onCategory = () => {},
  counts = emptyResultCounts(),
  error = "",
  onOverlayChange,
  results,
  visible,
  focusId,
  busy,
  hasMore,
  onOlder,
  onTurn,
  toolbar,
  onFile,
  onSaveLink,
  selection,
  onRevealRetry,
  onSearch,
  showLinks = false,
  showWork = true,
  showReasoning = false,
}: {
  galleryEndpoint?: string;
  sourceClient?: "gpt" | "codex";
  focusVersion?: number;
  onRetry?: () => void;
  category?: ResultCategory;
  onCategory?: (category: ResultCategory) => void;
  counts?: ResultCounts;
  error?: string;
  onOverlayChange: (open: boolean) => void;
  results: Result[];
  visible: boolean;
  focusId: string;
  busy: boolean;
  hasMore: boolean;
  onOlder: () => void;
  onTurn?: (id: string, threadId?: string) => void;
  toolbar?: ReactNode;
  onFile?: (path: string) => void;
  onSaveLink?: (result: ResultItem) => void;
  selection?: ArtifactSelection | null;
  onRevealRetry?: () => void;
  onSearch?: () => void;
  showLinks?: boolean;
  showWork?: boolean;
  showReasoning?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null),
    [inspected, setInspected] = useState<Result | null>(null),
    [revealNotice, setRevealNotice] = useState<string | null>(null),
    [inspecting, setInspecting] = useState(false);
  const [disclosure, setDisclosure] = useState<Record<string, boolean>>({});
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<ResultItem[]>([]);
  const revealed = useRef<ArtifactSelection["request"] | null>(null);
  const focusedRequest = useRef("");
  useEffect(() => {
    onOverlayChange(inspecting);
    return () => onOverlayChange(false);
  }, [inspecting, onOverlayChange]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Newly loaded result cards must be focused after rendering.
  useEffect(() => {
    const request = `${focusId}:${focusVersion}`;
    if (!visible || !focusId || focusedRequest.current === request) return;
    const frame = requestAnimationFrame(() => {
      const pane = ref.current;
      const card = pane?.querySelector<HTMLElement>(`[data-result="${CSS.escape(focusId)}"]`);
      if (!pane || !card) return;
      const bounds = pane.getBoundingClientRect(),
        target = card.getBoundingClientRect();
      pane.scrollTop += target.top - bounds.top - 12;
      focusedRequest.current = request;
    });
    return () => cancelAnimationFrame(frame);
  }, [focusId, focusVersion, visible, results]);
  const inspect = (result: Result) => {
    setRevealNotice(null);
    setInspected(result);
    setInspecting(true);
  };
  useEffect(() => {
    if (focusId || focusVersion) setInspecting(false);
  }, [focusId, focusVersion]);
  useEffect(() => {
    if (!selection) {
      revealed.current = null;
      return;
    }
    if (revealed.current !== selection.request) {
      revealed.current = selection.request;
      setInspecting(true);
    }
    setInspected(selection.item ?? null);
    setRevealNotice(selection.item ? null : selection.error || "Открываем результат…");
  }, [selection]);
  const current = inspected && (results.find((item) => item.id === inspected.id) ?? inspected);
  const imageSequence = useResultImages(
    galleryEndpoint,
    inspecting && !!current && resultPreview(current).kind === "image",
    current,
    results,
    inspect,
  );
  const rows = results.filter(
    (item) => category === "all" || resultCategory(item.type) === category,
  );
  const gallery = rows.filter(
    (item) => ["file", "artifact", "image"].includes(item.type) && item.payload.url,
  );
  const position = current ? gallery.findIndex((item) => item.id === current.id) : -1;
  const previous = gallery[position - 1];
  const next = gallery[position + 1];
  const turnId = current?.turnId;
  const changeCategory = (next: ResultCategory) => {
    setInspecting(false);
    onCategory(next);
  };
  const alternative = (["files", "images", "links", "demos", "reasoning", "work"] as const).find(
    (key) =>
      key !== category &&
      counts[key] > 0 &&
      (key !== "links" || showLinks) &&
      (key !== "reasoning" || showReasoning) &&
      (key !== "work" || showWork),
  );
  return (
    <section
      className="results-pane pane"
      data-category={category}
      data-visible={visible}
      aria-label="Результаты"
    >
      <header className="results-heading">
        <h2>
          <Icon name="results" />
          Результаты
          {counts.all > 0 && <span className="results-total">{counts.all}</span>}
        </h2>
        <div className="results-heading-actions">
          {(selecting || rows.some(resultSelectable)) && (
            <button
              type="button"
              className="icon-button"
              aria-label="Выбрать несколько результатов"
              title={selecting ? "Завершить выбор" : "Выбрать несколько результатов"}
              aria-pressed={selecting}
              onClick={() => setSelecting((v) => !v)}
            >
              <Icon name="select" />
            </button>
          )}
          {onSearch && galleryEndpoint !== "" && (
            <button
              type="button"
              className="icon-button"
              aria-label="Найти файл в результатах"
              aria-haspopup="dialog"
              title="Найти файл или изображение"
              onClick={() => {
                if (!galleryEndpoint || !restoreWorkspaceWindow("result-search", galleryEndpoint))
                  onSearch();
              }}
            >
              <Icon name="search" />
            </button>
          )}
        </div>
      </header>
      {toolbar}
      <div className="results-batch-panel" hidden={!selecting}>
        <ResultBatchActions
          client={sourceClient}
          items={rows}
          selected={selected}
          onSelect={setSelected}
          onClose={() => setSelecting(false)}
        />
      </div>
      <ResultFilters
        showLinks={showLinks}
        showWork={showWork}
        showReasoning={showReasoning}
        category={category}
        counts={counts}
        onChange={changeCategory}
      />
      {error && (
        <div className="results-error" role="status">
          {error}
          {onRetry && (
            <button type="button" className="secondary" onClick={onRetry}>
              Повторить
            </button>
          )}
        </div>
      )}
      {inspecting && revealNotice && (
        <FileViewerDialog name="Результат" onClose={() => setInspecting(false)}>
          <p role="status">{revealNotice}</p>
          {selection?.error && (
            <button type="button" className="secondary" onClick={onRevealRetry}>
              Повторить
            </button>
          )}
        </FileViewerDialog>
      )}
      {inspecting &&
        current &&
        !revealNotice &&
        (current.type === "preview" ? (
          <PreviewViewer result={current} onClose={() => setInspecting(false)} />
        ) : (
          <ResultFilePreview
            result={current}
            navigation={
              current && resultPreview(current).kind === "image"
                ? imageSequence
                : position < 0
                  ? undefined
                  : {
                      index: position,
                      count: gallery.length,
                      previous: previous ? () => inspect(previous) : undefined,
                      next: next ? () => inspect(next) : undefined,
                    }
            }
            onSource={
              turnId && onTurn
                ? () => {
                    setInspecting(false);
                    onTurn(turnId, current.threadId);
                  }
                : undefined
            }
            onClose={() => setInspecting(false)}
          />
        ))}
      <div className="pane-scroll" ref={ref} aria-busy={busy}>
        {rows.length > 0 && (
          <div className="result-feed-caption">
            <span>{feedLabel(category)}</span>
            <span>
              {hasMore && rows.length < counts[category] && `${rows.length} из `}
              {counts[category]}
            </span>
          </div>
        )}
        {!error && !rows.length && (
          <div className="empty-state result-empty" role="status">
            <div className="empty-symbol">
              <Icon name={busy ? "refresh" : categoryIcon[category]} size={26} />
            </div>
            <h2>
              {busy ? "Загружаем…" : counts.all ? categoryEmpty[category] : categoryEmpty.all}
            </h2>
            {!busy &&
              (alternative ? (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => changeCategory(alternative)}
                >
                  <Icon name={categoryIcon[alternative]} size={18} />
                  {feedLabel(alternative)} · {counts[alternative]}
                  <Icon name="chevron" size={16} />
                </button>
              ) : (
                <p>
                  {galleryEndpoint === ""
                    ? "Выбери диалог, чтобы увидеть его результаты."
                    : "Здесь появятся файлы, изображения и ссылки из этого чата."}
                </p>
              ))}
          </div>
        )}
        <div className={`result-feed result-feed-${category}`}>
          {rows.map((r) => (
            <ResultCard
              key={r.id}
              result={r}
              focusId={focusId}
              inspect={inspect}
              onTurn={onTurn}
              onFile={onFile}
              onSaveLink={onSaveLink}
              onRetry={onRetry}
              selecting={selecting}
              selected={selected}
              onSelect={setSelected}
              disclosure={disclosure}
              setDisclosure={setDisclosure}
            />
          ))}
        </div>
        {hasMore && (
          <button type="button" className="secondary load-more" disabled={busy} onClick={onOlder}>
            <Icon name="arrow-down" size={17} />
            {busy ? "Загружаем…" : "Загрузить ещё результаты"}
          </button>
        )}
      </div>
    </section>
  );
}
export function ActivityPane({
  threadId,
  items,
  visible,
  hasMore,
  onOlder,
}: {
  threadId: string;
  items: Activity[];
  visible: boolean;
  hasMore: boolean;
  onOlder: () => void;
}) {
  return (
    <section className="activity-pane pane" data-visible={visible} aria-label="Ход работы">
      <div className="pane-heading">
        <span>
          <Icon name="activity" />
          Ход работы
        </span>
      </div>
      <div className="pane-scroll">
        {visible && threadId && (
          <TurnDetails
            key={threadId}
            id="activity-turn-details"
            threadId={threadId}
            turnId={null}
          />
        )}
        {!items.length && (
          <div className="empty-state">
            <Icon name="activity" size={30} />
            <h2>Пока тихо.</h2>
          </div>
        )}
        {items.map((item) => (
          <details className="activity-card" key={item.seq}>
            <summary>
              <span>
                {item.payload.command ??
                  item.payload.tool ??
                  item.payload.message ??
                  "Событие Codex"}
              </span>
              <span className="badge">
                {item.payload.exitCode !== undefined
                  ? `Код ${item.payload.exitCode}`
                  : (item.payload.status ?? "")}
              </span>
            </summary>
            {item.payload.logUrl ? (
              <LiveCommandOutput url={item.payload.logUrl} />
            ) : (
              <pre>{item.payload.output ?? item.payload.message ?? "Без текстового вывода"}</pre>
            )}
          </details>
        ))}
        {hasMore && (
          <button type="button" className="secondary load-more" onClick={onOlder}>
            Загрузить ещё
          </button>
        )}
      </div>
    </section>
  );
}
