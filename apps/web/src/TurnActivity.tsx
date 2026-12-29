import type { NativeAgent, NativeWorkActivity, NativeWorkStep } from "@codex-web/shared";
import { Icon } from "./icons";

const agentStatus = {
  pendingInit: "Запускается",
  started: "Запущен",
  running: "В работе",
  completed: "Завершил работу",
  interrupted: "Прерван",
  errored: "Ошибка",
  shutdown: "Закрыт",
  notFound: "Не найден",
  unknown: "Статус неизвестен",
};
const stepStatus = {
  inProgress: "В работе",
  completed: "Готово",
  interrupted: "Прервано",
  failed: "Ошибка",
  blocked: "Заблокировано",
  stopped: "Остановлено",
  approved: "Одобрено",
  denied: "Отклонено",
  timedOut: "Время вышло",
  aborted: "Отменено",
  unknown: "Нет подтверждения",
};
const stepIcons = {
  delegation: "branch",
  hook: "bolt",
  tool: "shapes",
  review: "lock",
  sleep: "pause",
};

function duration(ms: number) {
  if (ms < 1000) return `${ms} мс`;
  const minutes = Math.floor(ms / 60000);
  const seconds = (ms % 60000) / 1000;
  return [
    minutes && `${minutes.toLocaleString("ru-RU")} мин`,
    seconds && `${seconds.toLocaleString("ru-RU")} с`,
  ]
    .filter(Boolean)
    .join(" ");
}

function AgentList({ agents }: { agents: NativeAgent[] }) {
  const count = (...states: NativeAgent["status"][]) =>
    agents.filter((agent) => states.includes(agent.status)).length;
  const running = count("running");
  const errors = count("errored", "notFound");
  const done = count("completed");
  const summary =
    agents.length === 1 && agents[0]
      ? agentStatus[agents[0].status]
      : [
          running && `В работе ${running}`,
          errors && `С ошибкой ${errors}`,
          done && `Готово ${done}`,
        ]
          .filter(Boolean)
          .join(" · ");
  return (
    <details className="work-agents">
      <summary>
        <Icon name="people" size={17} />
        <span className="work-agent-heading">
          <strong>Агенты · {agents.length}</strong>
          <span>{summary}</span>
        </span>
        <Icon name="chevron" size={15} />
      </summary>
      <ul aria-label="Последние статусы агентов">
        {agents.map((agent) => (
          <li key={agent.number}>
            <span>Агент {agent.number}</span>
            <span className="work-status" data-state={agent.status}>
              {agentStatus[agent.status]}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}

function Step({ step }: { step: NativeWorkStep }) {
  const recipients = step.agentNumbers;
  const target = recipients?.length
    ? recipients.length > 4
      ? `Агентов · ${recipients.length}`
      : `${recipients.length === 1 ? "Агент" : "Агенты"} ${recipients.join(", ")}`
    : "";
  const detail = [step.detail, target, step.durationMs !== undefined && duration(step.durationMs)]
    .filter(Boolean)
    .join(" · ");
  return (
    <li className="work-action">
      <Icon name={stepIcons[step.kind]} size={16} />
      <span className="work-action-main">
        <span>{step.label}</span>
        <span className="work-status" data-state={step.status}>
          {stepStatus[step.status]}
        </span>
      </span>
      {detail && <small>{detail}</small>}
    </li>
  );
}

export function TurnActivity({ activity }: { activity: NativeWorkActivity }) {
  const { agents, steps, truncated } = activity;
  return (
    <div className="work-activity">
      {agents.length > 0 && <AgentList agents={agents} />}
      {steps.length > 0 && (
        <ol aria-label="Последние действия">
          {steps.slice(0, 2).map((step) => (
            <Step key={step.key} step={step} />
          ))}
        </ol>
      )}
      {steps.length > 2 && (
        <details className="work-earlier">
          <summary>
            Предыдущие действия · {steps.length - 2}
            <Icon name="chevron" size={15} />
          </summary>
          <ol>
            {steps.slice(2).map((step) => (
              <Step key={step.key} step={step} />
            ))}
          </ol>
        </details>
      )}
      {truncated && <small>Показаны последние данные за этот ход.</small>}
    </div>
  );
}
