import type { NativeWork } from "@codex-web/shared";
import { useEffect, useRef, useState } from "react";
import { api, messageOf } from "./api";
import { CopyButton } from "./CopyButton";
import { Icon } from "./icons";
import { LiveCommandOutput } from "./LiveCommandOutput";
import { TurnActivity } from "./TurnActivity";
import "./turnDetails.css";
import "./native-progress.css";

type WorkProgress = NativeWork & {
  items: Detail[];
  timing?: { startedAt: string; lastActivityAt: string; now: number };
};
function elapsed(ms: number) {
  const minutes = Math.max(0, Math.floor(ms / 60000));
  if (minutes < 1) return "меньше минуты";
  return minutes < 60 ? `${minutes} мин` : `${Math.floor(minutes / 60)} ч ${minutes % 60} мин`;
}
interface Detail {
  itemId?: string;
  seq: number;
  kind: string;
  label: string;
  text: string;
}
interface Props {
  threadId: string;
  turnId: string | null;
  id?: string;
}

export function TurnDetails(props: Props) {
  return <WorkPanel key={JSON.stringify([props.threadId, props.turnId])} {...props} />;
}

function WorkPanel({ threadId, turnId, id = "turn-details" }: Props) {
  const panel = useRef<HTMLElement>(null);
  const [error, setError] = useState("");
  const [work, setWork] = useState<WorkProgress>();
  useEffect(() => {
    let pending = false;
    const controller = new AbortController();
    const refresh = async () => {
      if (
        controller.signal.aborted ||
        pending ||
        document.visibilityState === "hidden" ||
        !panel.current?.getClientRects().length
      )
        return;
      pending = true;
      try {
        const value = await api<WorkProgress>(
          `/threads/${encodeURIComponent(threadId)}/progress${turnId ? `?turnId=${encodeURIComponent(turnId)}` : ""}`,
          { signal: controller.signal },
        );
        if (!controller.signal.aborted && (!turnId || value.turnId === turnId)) {
          setWork(value);
          setError("");
        }
      } catch (e) {
        if (!controller.signal.aborted) setError(messageOf(e));
      } finally {
        pending = false;
      }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 1200);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [threadId, turnId]);
  return (
    <section ref={panel} id={id} className="turn-details" aria-label="Ход работы">
      {error && <p role="status">{error}</p>}
      {!error && !work && <p className="muted">Загружаем ход работы…</p>}
      {work && <WorkContent key={work.turnId} work={work} threadId={threadId} />}
    </section>
  );
}

function WorkContent({ work, threadId }: { work: WorkProgress; threadId: string }) {
  return (
    <>
      {work.timing && (
        <p className="work-timing">
          <span>
            <Icon name="schedule" size={14} />В работе{" "}
            {elapsed(work.timing.now - Date.parse(work.timing.startedAt))}
          </span>
          <span>
            Последнее действие{" "}
            {new Date(
              Math.max(Date.parse(work.timing.lastActivityAt), work.activity?.updatedAt ?? 0),
            ).toLocaleTimeString("ru-RU")}
          </span>
        </p>
      )}
      {work.activity && <TurnActivity activity={work.activity} />}
      {work.plan && (
        <div className="native-plan">
          <strong>
            <Icon name="plan" size={16} />
            Шаги Codex
          </strong>
          {work.plan.explanation && <p>{work.plan.explanation}</p>}
          <ol>
            {work.plan.steps.map((step, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: Native plan steps have only ordinal identity; progress updates preserve that order.
              <li key={index} data-state={step.status}>
                <span
                  role="img"
                  aria-label={
                    { pending: "Предстоит", inProgress: "В работе", completed: "Готово" }[
                      step.status
                    ]
                  }
                >
                  {step.status === "completed" ? "✓" : step.status === "inProgress" ? "●" : "○"}
                </span>{" "}
                {step.text}
              </li>
            ))}
          </ol>
        </div>
      )}
      {work.diff && (
        <div className="copyable-block">
          <details className="code-disclosure native-diff">
            <summary>
              Все изменения за ход
              <Icon name="chevron" size={15} />
            </summary>
            <pre>{work.diff.text || "Изменений нет"}</pre>
            {work.diff.truncated && <small>Показана первая часть изменений.</small>}
          </details>
          <CopyButton text={work.diff.text} label="Копировать изменения" />
        </div>
      )}
      {!work.items.length && !work.activity && !work.plan && !work.diff && (
        <p className="muted">Пока без подробностей</p>
      )}
      {!!work.items.length && (
        <ol className="work-details">
          {work.items.map((item) => (
            <li key={item.itemId || item.seq}>
              <strong>{item.label}</strong>
              {item.text &&
                (item.kind === "command" ? (
                  <>
                    <div className="copyable-block">
                      <details className="code-disclosure">
                        <summary>
                          Команда
                          <Icon name="chevron" size={15} />
                        </summary>
                        <pre>{item.text}</pre>
                      </details>
                      <CopyButton text={item.text} label="Копировать команду" />
                    </div>
                    {item.itemId && work.turnId && (
                      <LiveCommandOutput
                        url={`/api/threads/${encodeURIComponent(threadId)}/commands/${encodeURIComponent(item.itemId)}?turnId=${encodeURIComponent(work.turnId)}`}
                      />
                    )}
                  </>
                ) : (
                  <p>{item.text}</p>
                ))}
            </li>
          ))}
        </ol>
      )}
    </>
  );
}
