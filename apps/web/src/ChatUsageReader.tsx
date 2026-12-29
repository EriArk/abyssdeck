import type { ChatUsage } from "@codex-web/shared";
import { useEffect, useRef, useState } from "react";
import { api, messageOf } from "./api";
import { Icon } from "./icons";
import "./codex-statistics.css";

const amount = new Intl.NumberFormat("ru", { maximumFractionDigits: 6 });
const price = new Intl.NumberFormat("ru", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 6,
});

function UsageReport({ data }: { data: ChatUsage }) {
  return (
    <>
      <dl>
        <div>
          <dt>Оценка Codex в кредитах</dt>
          <dd>{amount.format(data.creditsMicros / 1e6)}</dd>
        </div>
        {data.estimatedUsdMicros !== undefined && (
          <div>
            <dt>Оценка в долларах</dt>
            <dd>{price.format(data.estimatedUsdMicros / 1e6)}</dd>
          </div>
        )}
        {data.nativeUsdMicros !== undefined && (
          <div>
            <dt>Расход по данным клиента</dt>
            <dd>{price.format(data.nativeUsdMicros / 1e6)}</dd>
          </div>
        )}
      </dl>
      {data.groups.map((group, index) => {
        const label =
          [group.model, group.effort, group.speed].filter(Boolean).join(" · ") ||
          "Группа " + (index + 1);
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: One immutable snapshot, with possibly unnamed groups.
          <details key={index} className="chat-usage-group">
            <summary>
              <strong>{label}</strong>
              {group.total !== undefined && " · " + amount.format(group.total) + " токенов"}
            </summary>
            <dl>
              {(
                [
                  ["Вход", group.input],
                  ["Новые", group.fresh],
                  ["Из кеша", group.cached],
                  ["Ответ", group.output],
                ] as const
              ).map(
                ([name, tokens]) =>
                  tokens !== undefined && (
                    <div key={name}>
                      <dt>{name}</dt>
                      <dd>{amount.format(tokens)}</dd>
                    </div>
                  ),
              )}
              <div>
                <dt>Оценка в кредитах</dt>
                <dd>{amount.format(group.creditsMicros / 1e6)}</dd>
              </div>
            </dl>
          </details>
        );
      })}
      {data.incomplete && <small>Доступна часть разбивки по моделям.</small>}
      <small>
        Оценка за весь чат на момент запроса. Показаны только данные, которые вернул Codex.
      </small>
    </>
  );
}

export function ChatUsageReader({ threadId, projectId }: { threadId: string; projectId: string }) {
  const [state, setState] = useState<{ data?: ChatUsage; loading?: boolean; error?: string }>({});
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const read = async () => {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setState({ loading: true });
    try {
      const data = await api<ChatUsage>(
        "/threads/" + encodeURIComponent(threadId) + "/usage?" + new URLSearchParams({ projectId }),
        { signal: controller.signal },
      );
      if (!controller.signal.aborted) setState({ data });
    } catch (e) {
      if (!controller.signal.aborted) setState({ error: messageOf(e) });
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  };
  return (
    <section className="codex-statistics" aria-label="Расход этого чата">
      <button
        type="button"
        className="secondary"
        disabled={state.loading}
        onClick={() => void read()}
      >
        <Icon name={state.data ? "refresh" : "activity"} size={17} />
        {state.loading
          ? "Получаем данные…"
          : state.data
            ? "Обновить расход чата"
            : "Показать расход чата"}
      </button>
      {state.error && <p role="alert">{state.error}</p>}
      {state.data && <UsageReport data={state.data} />}
    </section>
  );
}
