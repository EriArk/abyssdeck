import type { ManagementView, RecentTurn } from "@codex-web/shared";
import { useState } from "react";
import { Icon } from "./icons";
import "./recentRequests.css";

const statuses = {
  completed: "Готово",
  inProgress: "В работе",
  failed: "Ошибка",
  interrupted: "Остановлено",
  unknown: "",
} as const;
function elapsed(ms: number) {
  const seconds = Math.round(ms / 1000);
  if (seconds < 1) return "< 1 с";
  if (seconds < 60) return seconds + " с";
  if (seconds < 3600) return Math.floor(seconds / 60) + " мин " + (seconds % 60) + " с";
  return Math.floor(seconds / 3600) + " ч " + Math.floor((seconds % 3600) / 60) + " мин";
}
const details = (item: RecentTurn) => {
  const part = item.partial ? "+" : "";
  return [
    item.edits && "Правок " + item.edits + part,
    item.tools && "Вызовов " + item.tools + part,
    item.searches && "Поиск " + item.searches + part,
    item.agents && "Субагенты",
  ]
    .filter(Boolean)
    .join(" · ");
};
const date = new Intl.DateTimeFormat("ru", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

export function RecentRequests({
  view,
  open,
  change,
  disabled,
}: {
  view: Extract<ManagementView, { tab: "overview" }>;
  open: (turn: string) => void;
  change: (read: boolean) => void;
  disabled: boolean;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const phrase = query.trim().toLocaleLowerCase("ru");
  const shown = view.items.filter(
    (item) =>
      item.request.toLocaleLowerCase("ru").includes(phrase) &&
      (filter === "all" ||
        (filter === "edits" && item.edits > 0) ||
        (filter === "problems" && ["failed", "interrupted"].includes(item.state)) ||
        (filter === "agents" && item.agents)),
  );
  return (
    <section className="recent-requests">
      {view.read !== undefined && (
        <div className="recent-ack">
          <small>{view.read ? "В Codex прочитано" : "В Codex есть непрочитанное"}</small>
          <button
            type="button"
            className="secondary"
            onClick={() => change(!view.read)}
            disabled={disabled}
          >
            {view.read ? "Отметить непрочитанным" : "Отметить прочитанным"}
          </button>
        </div>
      )}
      {view.firstUnread && (
        <button
          type="button"
          className="recent-jump"
          onClick={() => {
            if (view.firstUnread) open(view.firstUnread);
          }}
        >
          <Icon name="history" size={17} />К первому непрочитанному
          <Icon name="chevron" size={16} />
        </button>
      )}
      {view.more && (
        <small>
          Показаны запросы за последние 24 хода. Для поиска по всей истории открой поиск по
          сообщениям.
        </small>
      )}
      {view.items.length > 0 ? (
        <div className="recent-filters">
          <input
            type="search"
            aria-label="Найти недавний запрос"
            value={query}
            placeholder="Найти запрос"
            onChange={(e) => setQuery(e.target.value)}
          />
          <select
            aria-label="Фильтр по ходу работы"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="all">Все</option>
            <option value="edits">С правками</option>
            <option value="agents">С субагентами</option>
            <option value="problems">Прерваны</option>
          </select>
        </div>
      ) : (
        <p>Нет недавних запросов.</p>
      )}
      {view.items.length > 0 && !shown.length && (
        <div className="recent-ack" role="status">
          Совпадений нет
          <button
            type="button"
            className="secondary"
            onClick={() => {
              setQuery("");
              setFilter("all");
            }}
          >
            Сбросить
          </button>
        </div>
      )}
      <div className="recent-items">
        {shown.map((item) => (
          <button key={item.id} type="button" data-state={item.state} onClick={() => open(item.id)}>
            <span>
              <small>
                {item.startedAt != null && (
                  <time dateTime={new Date(item.startedAt * 1000).toISOString()}>
                    {date.format(item.startedAt * 1000)}
                  </time>
                )}
                {item.durationMs != null && <span>{elapsed(item.durationMs)}</span>}
                <b>{statuses[item.state]}</b>
              </small>
              <strong>{item.request}</strong>
              {details(item) && <small>{details(item)}</small>}
            </span>
            <Icon name="chevron" size={16} />
          </button>
        ))}
      </div>
    </section>
  );
}
