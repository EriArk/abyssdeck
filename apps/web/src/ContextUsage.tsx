import type { ManagementTab, NativeWork } from "@codex-web/shared";
import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { Icon } from "./icons";
import { NativeInventory } from "./NativeInventory";
import { actionTabs, ThreadActionPanel } from "./ThreadActions";
import { ManagementMenu, type SectionChange, ThreadManagement } from "./ThreadManagement";
import type { NativeUpdate } from "./useWorkspace";
import { useWorkspaceDialog } from "./useWorkspaceDialog";
import { WindowHeading } from "./WindowHeading";

type MainTab = keyof typeof actionTabs;
type ToolTab = MainTab | ManagementTab | "more";
export type ToolRequest = {
  threadId: string;
  projectId: string;
  tab: ToolTab;
};
type Props = {
  onRecent: (id: string) => void;
  onRelated: (id: string) => void;
  onSectionChange: SectionChange;
  toolRequest?: ToolRequest;
  consumeToolRequest?: () => void;
  projectId: string;
  threadId: string;
  title: string;
  machineName?: string;
  visible: boolean;
  active: boolean;
  readOnly?: boolean;
  blocked: boolean;
  draft: string;
  live?: NativeUpdate;
  onDraft: (value: string) => void;
};
export function ContextUsage({
  onRecent,
  onRelated,
  onSectionChange,
  toolRequest,
  consumeToolRequest,
  projectId,
  threadId,
  title,
  machineName,
  visible,
  active,
  readOnly,
  blocked,
  draft,
  live,
  onDraft,
}: Props) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<ToolTab>("tools");
  const openTab = (next: ToolTab) => {
    setTab(next);
    setOpen(true);
  };
  const dialog = useRef<HTMLDialogElement>(null);
  const available = !!threadId && !!projectId && !readOnly;
  const show = available && open && visible;
  useWorkspaceDialog(dialog, show, "codex-actions");
  useEffect(() => {
    if (!toolRequest) return;
    if (
      visible &&
      available &&
      toolRequest.projectId === projectId &&
      toolRequest.threadId === threadId
    ) {
      setTab(toolRequest.tab);
      setOpen(true);
    }
    consumeToolRequest?.();
  }, [visible, available, toolRequest, consumeToolRequest, projectId, threadId]);
  useEffect(() => {
    if (!visible || !available) setOpen(false);
  }, [visible, available]);
  const compacted = live?.compacted;
  const [usage, setUsage] = useState<NativeWork["usage"]>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: Refresh on the native compaction event, including while the chat is idle.
  useEffect(() => {
    if (!visible || readOnly) setUsage(undefined);
    if (!threadId || !visible || readOnly) return;
    const controller = new AbortController();
    let pending = false;
    const load = async () => {
      if (pending || document.visibilityState === "hidden") return;
      pending = true;
      try {
        const data = await api<{ usage?: NativeWork["usage"] }>(
          `/threads/${encodeURIComponent(threadId)}/context`,
          { signal: controller.signal },
        );
        if (!controller.signal.aborted) setUsage(data.usage);
      } catch {
        /* Optional metrics never block the composer. */
      } finally {
        pending = false;
      }
    };
    void load();
    const timer = setInterval(load, active ? 5000 : 60000);
    document.addEventListener("visibilitychange", load);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [threadId, active, visible, readOnly, compacted]);
  if (!available) return null;
  const format = (n: number) => n.toLocaleString("ru-RU");
  const filled = usage?.capacity
    ? Math.min(100, Math.max(0, Math.round((usage.input / usage.capacity) * 100)))
    : undefined;
  const amount = usage
    ? format(usage.input) + (usage.capacity ? " из " + format(usage.capacity) : "") + " токенов"
    : "";
  return (
    <div className="codex-action-bar">
      {usage && (
        <details
          className="context-usage"
          data-pressure={!!usage.capacity && usage.input >= usage.capacity * 0.85}
        >
          <summary title={"Контекст · " + amount}>
            {filled !== undefined && (
              <svg
                aria-hidden="true"
                className="usage-gauge"
                width="18"
                height="18"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
              >
                <circle cx="10" cy="10" r="8" opacity=".23" />
                <circle
                  cx="10"
                  cy="10"
                  r="8"
                  transform="rotate(-90 10 10)"
                  pathLength="100"
                  strokeDasharray={filled + " 100"}
                />
              </svg>
            )}
            <span className="context-label">Контекст</span>
            <strong>{filled === undefined ? format(usage.input) : filled + "%"}</strong>
            <Icon name="chevron" size={13} />
          </summary>
          <p className="usage-amount">{amount}</p>
          {usage.capacity ? (
            <meter
              aria-label="Заполнение контекста"
              min={0}
              max={usage.capacity}
              value={usage.input}
            />
          ) : null}
          <p>
            Последний ответ занял {format(usage.output)} токенов. Из кэша взято{" "}
            {format(usage.cached)}.
          </p>
          {!usage.capacity && <p>Codex не сообщил ёмкость контекста.</p>}
          <button
            type="button"
            className="secondary"
            aria-haspopup="dialog"
            onClick={() => openTab("compact")}
          >
            Сжатие контекста
          </button>
        </details>
      )}
      <button
        type="button"
        className="codex-shortcut"
        aria-label="Инструменты Codex"
        title="Инструменты Codex"
        aria-haspopup="dialog"
        aria-expanded={show}
        onClick={() => openTab("tools")}
      >
        <Icon name="shapes" size={18} />
        <span>Инструменты</span>
      </button>
      {show && (
        <dialog
          ref={dialog}
          className="space-dialog workspace-window codex-actions"
          aria-label="Инструменты Codex"
          onCancel={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setOpen(false);
          }}
        >
          <WindowHeading title="Инструменты Codex" context={title} onClose={() => setOpen(false)} />
          <nav className="codex-tabbar" aria-label="Раздел инструментов">
            {(Object.keys(actionTabs) as (keyof typeof actionTabs)[]).map((k) => (
              <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)}>
                {actionTabs[k]}
                {k === "goal" && live?.goal?.status === "active" && (
                  <i role="img" aria-label="Цель активна" />
                )}
              </button>
            ))}
            <button
              type="button"
              aria-label="Другие инструменты Codex"
              title="Другие инструменты"
              aria-pressed={!(tab in actionTabs)}
              onClick={() => setTab(tab === "more" ? "tools" : "more")}
            >
              <Icon name="more" size={18} />
            </button>
          </nav>
          <div key={tab} className="codex-action-body shared-scroll">
            {tab === "more" ? (
              <ManagementMenu
                open={setTab}
                threadId={threadId}
                projectId={projectId}
                active={active}
              />
            ) : tab === "overview" ||
              tab === "related" ||
              tab === "sections" ||
              tab === "skills" ||
              tab === "memory" ||
              tab === "turn" ||
              tab === "processes" ? (
              <ThreadManagement
                onRecent={(id) => {
                  setOpen(false);
                  onRecent(id);
                }}
                onRelated={(id) => {
                  setOpen(false);
                  onRelated(id);
                }}
                tab={tab}
                threadId={threadId}
                projectId={projectId}
                onSectionChange={onSectionChange}
                active={active}
                blocked={blocked}
              />
            ) : tab !== "tools" ? (
              <ThreadActionPanel
                threadId={threadId}
                projectId={projectId}
                title={title}
                tab={tab}
                usage={usage}
                active={active}
                blocked={blocked}
                live={live}
              />
            ) : (
              <NativeInventory
                projectId={projectId}
                threadId={threadId}
                machineName={machineName}
                visible={show}
                maxInsert={32000 - draft.length - 1}
                insert={
                  blocked
                    ? undefined
                    : (marker) => {
                        const prefix = marker + " ";
                        if (!draft.trimStart().startsWith(prefix)) {
                          if (draft.length + prefix.length > 32000) return;
                          onDraft(prefix + draft);
                        }
                        setOpen(false);
                      }
                }
              />
            )}
          </div>
        </dialog>
      )}
    </div>
  );
}
