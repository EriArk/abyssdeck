import type { CodexStatistics, StatisticsKind, UsagePeriod } from "@codex-web/shared";
import { useEffect, useRef, useState } from "react";
import { api, messageOf } from "./api";
import { Icon } from "./icons";
import "./codex-statistics.css";

const format = new Intl.NumberFormat("ru");
const dayFormat = new Intl.DateTimeFormat("ru", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const dateName = (date: string) => dayFormat.format(new Date(date));
const clock = (date: string) =>
  new Date(date).toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" });
const span = 14;
function TokenGraph({ days }: { days: UsagePeriod[] }) {
  const [index, choose] = useState(days.length - 1);
  const tail = days.length - Math.floor((days.length - 1 - index) / span) * span;
  const start = Math.max(0, tail - span);
  const page = days.slice(start, tail);
  const selected = days[index],
    first = page[0],
    last = page.at(-1);
  const peak = Math.max(1, ...page.map((day) => day.tokens));
  if (!selected || !first || !last) return null;
  return (
    <div className="token-graph">
      <div className="token-controls">
        <button
          type="button"
          className="icon-button"
          disabled={start === 0}
          aria-label="Более ранние даты"
          title="Раньше"
          onClick={() => choose(start - 1)}
        >
          <Icon name="chevron" style={{ transform: "rotate(180deg)" }} />
        </button>
        <div aria-live="polite" aria-atomic="true">
          <strong>{format.format(selected.tokens)}</strong>
          <span>токенов · {dateName(selected.date)}</span>
        </div>
        <button
          type="button"
          className="icon-button"
          disabled={tail === days.length}
          aria-label="Более поздние даты"
          title="Позже"
          onClick={() => choose(Math.min(days.length - 1, tail + span - 1))}
        >
          <Icon name="chevron" />
        </button>
      </div>
      <div className="token-bars">
        {page.map((day, i) => (
          <div key={day.date} aria-hidden="true" data-selected={i + start === index}>
            <i style={{ height: Math.max(0.6, (100 * day.tokens) / peak) + "%" }} />
          </div>
        ))}
        <input
          type="range"
          aria-label="Дата расхода токенов"
          min={start}
          max={tail - 1}
          disabled={page.length === 1}
          value={index}
          aria-valuetext={
            dateName(selected.date) + " · " + format.format(selected.tokens) + " токенов"
          }
          onChange={(e) => choose(e.currentTarget.valueAsNumber)}
        />
      </div>
      <div className="token-dates">
        <small>{dateName(first.date)}</small>
        {last !== first && <small>{dateName(last.date)}</small>}
      </div>
    </div>
  );
}

function Metric({ title, n, unit }: { title: string; n?: number; unit?: string }) {
  if (n === undefined) return null;
  return (
    <div>
      <dt>{title}</dt>
      <dd>
        {format.format(n)}
        {unit && " " + unit}
      </dd>
    </div>
  );
}
function Snapshot({ data }: { data: CodexStatistics }) {
  if (data.kind === "usage")
    return (
      <>
        {data.days.length > 0 && <TokenGraph days={data.days} />}
        <dl>
          <Metric title="Всего токенов" n={data.total} />
          <Metric title="Максимум за день" n={data.peak} />
          <Metric title="Дней подряд" n={data.streak} />
          <Metric title="Рекорд по дням" n={data.longestStreak} />
          {data.longestSeconds !== undefined && (
            <Metric
              title="Самая долгая задача"
              n={Math.round(data.longestSeconds / (data.longestSeconds >= 60 ? 60 : 1))}
              unit={data.longestSeconds >= 60 ? "мин" : "с"}
            />
          )}
        </dl>
        <small>
          Статистика аккаунта Codex. На графике только даты, по которым пришли данные. Обновлено в{" "}
          {clock(data.at)}.
        </small>
      </>
    );
  return (
    <>
      <dl>
        <Metric title="В работе" n={data.active} />
        <Metric
          title="Загружено чатов"
          n={data.loaded ?? data.live}
          unit={data.loaded !== undefined && data.additional ? "или больше" : undefined}
        />
        <Metric title="В очереди клиента" n={data.queued} />
        {data.footprint !== undefined && (
          <Metric title="Физическая память" n={Math.round(data.footprint / 1048576)} unit="МБ" />
        )}
        {data.resident !== undefined && (
          <Metric title="Память процесса" n={Math.round(data.resident / 1048576)} unit="МБ" />
        )}
      </dl>
      <small>
        Показатели клиента в {clock(data.at)}. Загруженные чаты могут быть без активных задач.
      </small>
    </>
  );
}

export function MachineStatistics({
  kind,
  machineId,
}: {
  kind: StatisticsKind;
  machineId: string;
}) {
  return <StatisticsReader key={kind + "-" + machineId} kind={kind} machineId={machineId} />;
}
function StatisticsReader({ kind, machineId }: { kind: StatisticsKind; machineId: string }) {
  const [data, setData] = useState<CodexStatistics>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [],
  );
  const cancel = () => {
    active.current?.abort();
    active.current = null;
    setBusy(false);
  };
  const load = async () => {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError("");
    try {
      const next = await api<CodexStatistics>(
        "/machines/" + encodeURIComponent(machineId) + "/codex-statistics/" + kind,
        { signal: controller.signal },
      );
      if (next.machineId !== machineId || next.kind !== kind)
        throw Error("Источник данных изменился.");
      if (!controller.signal.aborted) setData(next);
    } catch (e) {
      if (!controller.signal.aborted) {
        setData(undefined);
        setError(messageOf(e));
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  };
  const title = kind === "usage" ? "Расход токенов" : "Состояние клиента";
  return (
    <section className="codex-statistics" aria-label={title}>
      <div className="statistics-heading">
        <strong>{title}</strong>
        <button
          type="button"
          className="secondary"
          onClick={() => {
            if (busy) cancel();
            else void load();
          }}
        >
          {busy
            ? "Отменить"
            : data
              ? "Обновить"
              : error
                ? "Повторить"
                : kind === "usage"
                  ? "Показать график"
                  : "Проверить"}
        </button>
      </div>
      {busy && <small role="status">Запрашиваем данные…</small>}
      {error && <small role="status">{error}</small>}
      {data && <Snapshot key={data.at} data={data} />}
    </section>
  );
}
