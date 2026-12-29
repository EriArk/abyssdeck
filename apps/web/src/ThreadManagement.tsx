import {
  type ChatSection,
  type ManagedAction,
  type ManagementResult,
  type ManagementTab,
  type ManagementView,
  managedAction,
  managementTarget,
  type RelatedChat,
  topicName,
} from "@codex-web/shared";
import { useEffect, useRef, useState } from "react";
import { api, messageOf } from "./api";
import { effortLabel } from "./ComposerOptions";
import { Icon } from "./icons";
import { RecentRequests } from "./RecentRequests";
import { hasPendingReceipt, useCommandReceipt } from "./useCommandReceipt";
import "./threadManagement.css";

const managementKey = (projectId: string, threadId: string, tab: ManagementTab) =>
  "codex-manage:" + JSON.stringify([projectId, threadId, tab]);
export const managementTabs = {
  turn: {
    name: "Текущий ход",
    icon: "activity",
    description: "Измени уровень размышления до конца задачи",
  },
  overview: {
    name: "Недавние запросы",
    icon: "history",
    description: "Найди нужный ход или правку",
  },
  related: {
    name: "Ветки и метки чата",
    icon: "branch",
    description: "Перейди к связанному обсуждению",
  },
  sections: { name: "Группы чатов", icon: "layers", description: "Собери связанные диалоги" },
  processes: {
    name: "Фоновые процессы",
    icon: "terminal",
    description: "Посмотри, что запустил Codex",
  },
  skills: { name: "Мои навыки", icon: "shapes", description: "Выбери, какие навыки доступны" },
  memory: { name: "Память чата", icon: "library", description: "Открой сводку или измени режим" },
} as const;
export type SectionChange = (result: ManagementResult) => void;
export function ManagementMenu({
  open,
  active,
  projectId,
  threadId,
}: {
  open: (tab: ManagementTab) => void;
  active: boolean;
  projectId: string;
  threadId: string;
}) {
  return (
    <div className="manage-menu">
      {(Object.keys(managementTabs) as ManagementTab[]).map((key) => {
        if (
          key === "turn" &&
          !active &&
          !hasPendingReceipt(managementKey(projectId, threadId, key))
        )
          return null;
        const item = managementTabs[key];
        return (
          <button key={key} type="button" aria-label={item.name} onClick={() => open(key)}>
            <Icon name={item.icon} size={20} />
            <span>
              <strong>{item.name}</strong>
              <small>{item.description}</small>
            </span>
            <Icon name="chevron" size={15} />
          </button>
        );
      })}
    </div>
  );
}
interface Props {
  tab: ManagementTab;
  threadId: string;
  projectId: string;
  active: boolean;
  blocked: boolean;
  onRecent: (id: string) => void;
  onRelated: (id: string) => void;
  onSectionChange: SectionChange;
}
type Decision = { action: ManagedAction; question: string; detail: string; label: string };
type Choose = (decision: Decision) => void;
function receiptText(r: ManagementResult) {
  switch (r.kind) {
    case "turnEffort":
      return r.turnUpdate === "applied" && r.effort
        ? "Codex принял уровень «" + effortLabel(r.effort) + "» для оставшихся шагов этого хода."
        : "Ход уже недоступен. Настройка не изменилась.";
    case "readState":
      return r.read ? "В Codex отмечено прочитанным." : "В Codex отмечено непрочитанным.";
    case "addTopic":
      return "Метка добавлена.";
    case "removeTopic":
      return "Метка снята с этого чата.";
    case "createSection":
      return "Группа создана. Теперь в неё можно перенести чат.";
    case "renameSection":
      return "Название группы изменено.";
    case "removeSection":
      return "Пустая группа удалена.";
    case "move":
      return r.section ? "Чат перенесён в «" + r.section.name + "»." : "Чат теперь вне групп.";
    case "memory":
      return r.enabled
        ? "Codex принял команду включить память для чата."
        : "Codex принял команду отключить память для чата.";
    case "terminate":
      return r.terminated ? "Процесс остановлен." : "Codex не нашёл работающий процесс.";
    case "skill":
      return r.enabled ? "Навык включён." : "Навык выключен.";
  }
}
export function ThreadManagement({
  tab,
  threadId,
  projectId,
  active,
  blocked,
  onSectionChange,
  onRelated,
  onRecent,
}: Props) {
  const [view, setView] = useState<ManagementView>();
  const [iteration, reload] = useState(0);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [decision, choose] = useState<Decision>();
  const [topic, showTopic] = useState<string>();
  const [newTag, setNewTag] = useState("");
  const [filter, setFilter] = useState("");
  const [selected, select] = useState<string>();
  const confirm = useRef<HTMLFieldSetElement>(null);
  const path = "/threads/" + encodeURIComponent(threadId) + "/manage";
  const command = useCommandReceipt<ManagementResult>(
    managementKey(projectId, threadId, tab),
    path,
    { projectId },
    (r) => r?.threadId === threadId && r.projectId === projectId && managementTarget(r) === tab,
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: Reload on owner's request or after a proven change only.
  useEffect(() => {
    const controller = new AbortController();
    setView(undefined);
    choose(undefined);
    setError("");
    void api<ManagementView>(
      path + "?" + new URLSearchParams({ projectId, tab, ...(topic ? { topic } : {}) }),
      { signal: controller.signal },
    )
      .then((v) => {
        if (controller.signal.aborted) return;
        if (
          v?.threadId !== threadId ||
          v.projectId !== projectId ||
          v.tab !== tab ||
          (v.tab === "related" && v.selected !== (topic ?? null))
        )
          throw Error("Не удалось проверить источник данных.");
        setView(v);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(messageOf(e));
      });
    return () => controller.abort();
  }, [iteration, path, projectId, tab, threadId, topic]);
  useEffect(() => {
    if (decision) confirm.current?.focus({ preventScroll: false });
  }, [decision]);
  const finish = (r: ManagementResult) => {
    choose(undefined);
    setNote(receiptText(r));
    if (tab === "related") {
      showTopic(undefined);
      if (r.kind === "addTopic") setNewTag("");
    }
    if (tab === "sections") {
      select(r.section?.id);
      onSectionChange(r);
    }
    reload((i) => i + 1);
  };
  const disabled =
    blocked ||
    command.busy ||
    command.pending ||
    !view?.editable ||
    (tab === "turn" ? !active : active && tab !== "processes");
  const apply = async (action: ManagedAction) => {
    if (!view || disabled) return;
    setNote("");
    const result = await command.submit({ projectId, revision: view.revision, action });
    if (result) finish(result);
  };
  const ask: Choose = (next) => {
    setNote("");
    choose(next);
  };
  const { name, icon } = managementTabs[tab];
  return (
    <section className="thread-controls chat-management" aria-label={name}>
      <header>
        <Icon name={icon} size={22} />
        <div>
          <strong>{name}</strong>
          <small>{view?.machineName}</small>
        </div>
        <button
          type="button"
          className="icon-button"
          aria-label="Обновить раздел"
          title="Обновить"
          disabled={command.busy || (!view && !error)}
          onClick={() => {
            setNote("");
            showTopic(undefined);
            reload((i) => i + 1);
          }}
        >
          <Icon name="refresh" size={18} />
        </button>
      </header>
      {error ? (
        <p role="alert" className="form-error">
          {error}
        </p>
      ) : (
        !view && !note && !command.pending && !decision && <p role="status">Загружаем…</p>
      )}
      {command.error && (
        <p role="alert" className="form-error">
          {command.error}
        </p>
      )}
      {command.pending ? (
        <div className="action-note">
          {command.reply ? (
            <>
              <p>{receiptText(command.reply)}</p>
              <button
                type="button"
                onClick={() => {
                  if (command.reply) {
                    finish(command.reply);
                    command.clear();
                  }
                }}
              >
                Готово
              </button>
            </>
          ) : (
            <button
              type="button"
              className="secondary"
              disabled={command.busy}
              onClick={command.check}
            >
              Проверить результат
            </button>
          )}
        </div>
      ) : decision ? (
        <fieldset
          className="action-confirm"
          tabIndex={-1}
          ref={confirm}
          aria-label={decision.question}
        >
          <strong>{decision.question}</strong>
          <p>{decision.detail}</p>
          <div className="action-buttons">
            <button
              type="button"
              className="secondary"
              disabled={command.busy}
              onClick={() => choose(undefined)}
            >
              Отмена
            </button>
            <button
              type="button"
              disabled={disabled}
              className="primary"
              onClick={() => void apply(decision.action)}
            >
              {command.busy ? "Подождите…" : decision.label}
            </button>
          </div>
        </fieldset>
      ) : (
        note && (
          <p className="manager-receipt" role="status">
            <Icon name="check" size={17} />
            {note}
          </p>
        )
      )}
      <div
        className="management-page"
        aria-busy={!view && !error}
        hidden={!!decision || command.pending}
      >
        {view &&
          view.tab !== "turn" &&
          (view.tab !== "overview" || view.read !== undefined) &&
          (view.tab !== "related" || view.topics) &&
          (view.tab !== "processes" || view.items.length > 0) &&
          (!view.editable || (active && tab !== "processes")) && (
            <small>
              {tab === "processes"
                ? "Остановка доступна в активном сеансе AbyssDeck на этом устройстве."
                : "Изменения доступны в свободном чате. После завершения работы обнови раздел."}
            </small>
          )}
        {view?.tab === "turn" &&
          (view.editable && active ? (
            <>
              <p>
                Выбери уровень размышления для оставшихся шагов. Настройки следующих сообщений и
                очереди сохранятся.
              </p>
              <fieldset className="turn-efforts" disabled={disabled || !!decision}>
                <legend>{view.model}</legend>
                {view.efforts.map((e) => (
                  <button
                    type="button"
                    key={e}
                    className="secondary"
                    onClick={() =>
                      ask({
                        action: { kind: "turnEffort", effort: e },
                        question: "Применить «" + effortLabel(e) + "» только к текущему ходу?",
                        detail:
                          "Codex сможет использовать этот уровень со следующего шага, если он понадобится. Уже начатый шаг продолжится с прежними настройками." +
                          (e === "persistent"
                            ? " В этом режиме задача может выполняться часами."
                            : ""),
                        label: "Применить к ходу",
                      })
                    }
                  >
                    {effortLabel(e)}
                  </button>
                ))}
              </fieldset>
            </>
          ) : (
            <small>
              Изменить уровень можно во время работы в AbyssDeck, когда Codex подтвердил текущий ход
              и модель.
            </small>
          ))}
        {view?.tab === "sections" && (
          <Sections
            key={view.revision}
            view={view}
            selected={selected}
            disabled={disabled || !!decision}
            ask={ask}
            apply={(action) => void apply(action)}
          />
        )}
        {view?.tab === "overview" && (
          <RecentRequests
            view={view}
            disabled={disabled || !!decision}
            open={onRecent}
            change={(read) => void apply({ kind: "readState", read })}
          />
        )}
        {view?.tab === "related" && (
          <ChatLinks
            view={view}
            name={newTag}
            setName={setNewTag}
            disabled={disabled || !!decision}
            ask={ask}
            add={(name) => void apply({ kind: "addTopic", name })}
            select={(key) => {
              setNote("");
              showTopic(key);
            }}
            open={onRelated}
          />
        )}
        {view?.tab === "memory" && (
          <>
            {view.index && (
              <small>
                Память на устройстве · {view.index.ready ? "готова" : "подготовка"} · Обработано
                чатов — {view.index.count}
              </small>
            )}
            <div className="manage-summary">
              <strong>Сводка Codex</strong>
              <p>
                {!view.loaded
                  ? "Сводку можно прочитать, когда чат загружен в Codex. Режим можно изменить уже сейчас."
                  : view.summary ||
                    "Сводки пока нет или она недоступна. По этому признаку нельзя определить, включена ли память."}
              </p>
              {view.truncated && <small>Показано начало длинной сводки.</small>}
            </div>
            <small>
              Codex не показывает текущий режим. Команда изменит использование памяти для этого
              чата.
            </small>
            <div className="action-buttons">
              {[true, false].map((enabled) => (
                <button
                  key={String(enabled)}
                  className="secondary"
                  type="button"
                  disabled={disabled || !!decision}
                  onClick={() =>
                    ask({
                      action: { kind: "memory", enabled },
                      question: enabled ? "Включить память чата?" : "Отключить память чата?",
                      detail: enabled
                        ? "Codex сможет использовать память для этого диалога."
                        : "Отключение памяти не удаляет переписку и уже сохранённые сведения.",
                      label: enabled ? "Включить" : "Отключить",
                    })
                  }
                >
                  {enabled ? "Включить память" : "Отключить память"}
                </button>
              ))}
            </div>
          </>
        )}
        {view?.tab === "processes" &&
          (view.items.length ? (
            <div className="management-list">
              {view.items.map((row) => (
                <div key={row.token}>
                  <span>
                    <strong>
                      {row.name}
                      {row.pid != null && " · PID " + row.pid}
                    </strong>
                    <small>
                      {[
                        row.cpu == null ? null : "CPU " + row.cpu.toFixed(1) + " %",
                        row.rssKb == null ? null : (row.rssKb / 1024).toFixed(1) + " МБ",
                      ]
                        .filter(Boolean)
                        .join(" · ") || "Нет данных о нагрузке"}
                    </small>
                  </span>
                  <button
                    type="button"
                    className="secondary"
                    disabled={disabled || !!decision}
                    onClick={() =>
                      ask({
                        action: { kind: "terminate", token: row.token },
                        question:
                          "Остановить " +
                          row.name +
                          (row.pid != null ? " (PID " + row.pid + ")" : "") +
                          "?",
                        detail:
                          "Несохранённые данные этой команды могут быть потеряны. Остальные процессы продолжат работу.",
                        label: "Остановить",
                      })
                    }
                  >
                    Остановить
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p>
              {view.loaded
                ? "У этого чата нет фоновых процессов Codex."
                : "Чат сейчас не загружен в Codex. Список процессов недоступен."}
            </p>
          ))}
        {view?.tab === "skills" && (
          <>
            <small>
              Здесь можно включить или отключить личный навык или навык проекта на этой машине.
              Установленные плагины и системные навыки видны в каталоге.
            </small>
            {view.items.length > 0 && (
              <input
                type="search"
                placeholder="Найти навык"
                aria-label="Найти свой навык"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            )}
            <div className="management-list">
              {view.items
                .filter((item) =>
                  item.name.toLocaleLowerCase().includes(filter.toLocaleLowerCase().trim()),
                )
                .map((item) => {
                  const scope = item.scope === "repo" ? "Проект" : "Личный";
                  return (
                    <div key={item.token}>
                      <span>
                        <strong>{item.name}</strong>
                        <small>
                          {scope} · {item.enabled ? "Включён" : "Выключен"}
                        </small>
                      </span>
                      <button
                        type="button"
                        className="secondary"
                        disabled={disabled || !!decision}
                        onClick={() =>
                          ask({
                            action: { kind: "skill", token: item.token, enabled: !item.enabled },
                            question:
                              (item.enabled ? "Отключить" : "Включить") +
                              " навык «" +
                              item.name +
                              "»?",
                            detail:
                              "Изменится доступность этого навыка для чатов Codex на устройстве «" +
                              view.machineName +
                              "». Файлы навыка сохранятся.",
                            label: item.enabled ? "Отключить" : "Включить",
                          })
                        }
                      >
                        {item.enabled ? "Отключить" : "Включить"}
                      </button>
                    </div>
                  );
                })}
              {!view.items.length ? (
                <p>На этом устройстве нет доступных для изменения навыков.</p>
              ) : (
                !view.items.some((item) =>
                  item.name.toLocaleLowerCase().includes(filter.toLocaleLowerCase().trim()),
                ) && <p>Нет совпадений.</p>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
function Sections({
  view,
  selected,
  ask,
  disabled,
  apply,
}: {
  apply: (action: ManagedAction) => void;
  view: Extract<ManagementView, { tab: "sections" }>;
  selected?: string;
  ask: Choose;
  disabled: boolean;
}) {
  const [target, setTarget] = useState(
    () => view.sections.find((row) => row.id === selected)?.id ?? view.selected ?? "",
  );
  const [editing, edit] = useState<ChatSection | "new">();
  const [title, setTitle] = useState("");
  const section = view.sections.find((row) => row.id === target);
  const original = view.sections.find((row) => row.id === view.selected);
  return (
    <>
      <label>
        Группа этого чата
        <select
          value={target}
          disabled={disabled}
          onChange={(e) => {
            setTarget(e.target.value);
            edit(undefined);
          }}
        >
          <option value="">Без группы</option>
          {view.sections.map((row) => (
            <option key={row.id} value={row.id}>
              {row.name}
            </option>
          ))}
        </select>
      </label>
      {target !== (view.selected ?? "") && (
        <>
          <small>Сейчас · {original?.name ?? "Без группы"}</small>
          <button
            type="button"
            className="primary"
            disabled={disabled}
            onClick={() => apply({ kind: "move", sectionId: target || null })}
          >
            {section ? "Перенести чат" : "Убрать из группы"}
          </button>
        </>
      )}
      {!editing ? (
        <div className="action-buttons">
          <button
            type="button"
            className="secondary"
            disabled={disabled}
            onClick={() => {
              edit("new");
              setTitle("");
            }}
          >
            Создать группу
          </button>
          {section && !section.reserved && (
            <button
              className="secondary"
              type="button"
              disabled={disabled}
              onClick={() => {
                edit(section);
                setTitle(section.name);
              }}
            >
              Изменить группу
            </button>
          )}
        </div>
      ) : (
        <form
          className="section-edit"
          onSubmit={(event) => {
            event.preventDefault();
            if (disabled) return;
            const checked = managedAction.safeParse(
              editing === "new"
                ? { kind: "createSection", name: title }
                : { kind: "renameSection", sectionId: editing.id, name: title },
            );
            if (!checked.success) return;
            apply(checked.data);
          }}
        >
          <label>
            Название группы
            <input
              type="text"
              maxLength={80}
              required
              value={title}
              disabled={disabled}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          {editing !== "new" && (
            <small>Название обновится во всех проектах на этом устройстве.</small>
          )}
          <div className="action-buttons">
            <button
              type="button"
              className="secondary"
              disabled={disabled}
              onClick={() => edit(undefined)}
            >
              Отмена
            </button>
            <button
              type="submit"
              className="primary"
              disabled={
                disabled || !title.trim() || (editing !== "new" && title.trim() === editing.name)
              }
            >
              {editing === "new" ? "Создать" : "Переименовать"}
            </button>
          </div>
          {editing !== "new" && editing.id !== view.selected && (
            <button
              type="button"
              className="secondary"
              disabled={disabled}
              onClick={() =>
                ask({
                  action: { kind: "removeSection", sectionId: editing.id },
                  question: "Удалить «" + editing.name + "»?",
                  detail: "Удалить можно только пустую группу Codex. Проверим и архивные чаты.",
                  label: "Удалить",
                })
              }
            >
              Удалить пустую группу
            </button>
          )}
        </form>
      )}
      <small>
        Группы общие для проектов Codex на этом устройстве. Закрепление в AbyssDeck хранится
        отдельно.
      </small>
    </>
  );
}
function ChatLinks({
  view,
  name,
  setName,
  disabled,
  ask,
  select,
  add,
  open,
}: {
  view: Extract<ManagementView, { tab: "related" }>;
  name: string;
  setName: (name: string) => void;
  disabled: boolean;
  ask: Choose;
  select: (key?: string) => void;
  add: (name: string) => void;
  open: (id: string) => void;
}) {
  const draft = topicName.safeParse(name);
  const exists = draft.success && view.topics?.some((t) => t.name === draft.data);
  const links = (title: string, items: RelatedChat[]) =>
    items.length > 0 && (
      <section className="chat-relations">
        <h4>{title}</h4>
        {items.map((item) => (
          <button type="button" key={item.id} onClick={() => open(item.id)}>
            <Icon name="chat" size={17} />
            <span>{item.title || "Без названия"}</span>
            <Icon name="chevron" size={16} />
          </button>
        ))}
      </section>
    );
  return (
    <>
      {view.origin && links("Исходный чат", [view.origin])}
      {links("Ветки этого чата", view.branches)}
      {!view.origin && !view.branches.length && (
        <p className="no-branches">В этой папке нет других доступных веток чата.</p>
      )}
      <section className="chat-relations">
        <h4>Метки</h4>
        {view.topics === null ? (
          <small>Не удалось прочитать метки из Codex. Ветки по-прежнему доступны.</small>
        ) : (
          <>
            {!view.topics.length && (
              <small>
                Добавь одну метку в несколько чатов одной папки, чтобы быстро переходить между ними.
              </small>
            )}
            {view.topics.length > 0 && (
              <div className="topic-tags">
                {view.topics.map((tag) => (
                  <span key={tag.token}>
                    <button
                      type="button"
                      aria-pressed={view.selected === tag.token}
                      onClick={() => select(view.selected === tag.token ? undefined : tag.token)}
                    >
                      <Icon name="tag" size={15} />
                      {tag.name}
                    </button>
                    <button
                      type="button"
                      disabled={disabled}
                      aria-label={"Снять метку «" + tag.name + "»"}
                      onClick={() =>
                        ask({
                          action: { kind: "removeTopic", token: tag.token },
                          question: "Снять метку «" + tag.name + "»?",
                          detail: "В остальных чатах метка сохранится.",
                          label: "Снять метку",
                        })
                      }
                    >
                      <Icon name="close" size={15} />
                    </button>
                  </span>
                ))}
              </div>
            )}
            {view.topics.length < 12 && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (draft.success && !exists && !disabled) add(draft.data);
                }}
              >
                <input
                  aria-label="Новая метка"
                  placeholder="Например, релиз"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={36}
                  disabled={disabled}
                />
                <button
                  type="submit"
                  className="secondary"
                  disabled={disabled || !draft.success || !!exists}
                >
                  Добавить
                </button>
              </form>
            )}
            {name.trim() && !draft.success && (
              <small>
                Начни с буквы или цифры. Можно использовать пробел, точку, дефис, +, # и _.
              </small>
            )}
            {exists && <small>Эта метка уже есть у чата.</small>}
            {view.selected && !view.related.length && (
              <small role="status">В этой папке нет других доступных чатов с такой меткой.</small>
            )}
          </>
        )}
      </section>
      {links("С этой меткой", view.related)}
      {view.limited && <small>Показаны связи среди последних 200 чатов проекта.</small>}
    </>
  );
}
