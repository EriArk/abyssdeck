import {
  type GoalStatus,
  type NativeWork,
  type ReviewTarget,
  reviewTargetSchema,
  type ThreadAction,
  type ThreadActionResult,
  type ThreadActions,
} from "@codex-web/shared";
import { useEffect, useRef, useState } from "react";
import { accountSessionStorage as storage } from "./accountStorage.ts";
import { ApiError, api, messageOf } from "./api";
import { ChatUsageReader } from "./ChatUsageReader";
import { Icon } from "./icons";
import type { NativeUpdate } from "./useWorkspace";
import { useWorkspaceDialog } from "./useWorkspaceDialog";
import { WindowHeading } from "./WindowHeading";
import "./threadActions.css";

export type ActionTab = "goal" | "review" | "compact";
export const actionTabs = {
  tools: "Каталог",
  goal: "Цель",
  review: "Проверка",
  compact: "Контекст",
};
const labels: Record<GoalStatus, string> = {
  active: "В работе",
  paused: "На паузе",
  blocked: "Нужна помощь",
  usageLimited: "Достигнут лимит аккаунта",
  budgetLimited: "Израсходован бюджет",
  complete: "Выполнена",
};
const number = (n: number) => n.toLocaleString("ru-RU");
type Props = {
  threadId: string;
  projectId: string;
  title: string;
  tab: ActionTab;
  active?: boolean;
  blocked?: boolean;
  usage?: NativeWork["usage"];
  review?: ReviewTarget;
  live?: NativeUpdate;
};
type Draft = { objective: string; budget: string };
function loadDraft(key: string): Draft | undefined {
  try {
    const v = JSON.parse(storage.getItem(key) ?? "null");
    if (typeof v?.objective === "string" && typeof v?.budget === "string") return v;
  } catch {}
}
function saveDraft(key: string, value?: Draft) {
  try {
    if (!value) storage.removeItem(key);
    else storage.setItem(key, JSON.stringify(value));
  } catch {}
}

const reviewOptions = {
  uncommittedChanges: "Незакоммиченные изменения",
  baseBranch: "Сравнение с веткой",
  commit: "Один коммит",
  custom: "Своё задание",
};
function reviewText(v?: ReviewTarget) {
  if (v?.type === "baseBranch") return v.branch;
  if (v?.type === "commit") return v.sha;
  if (v?.type === "custom") return v.instructions;
  return "";
}
const resultText: Record<ThreadAction["kind"], string> = {
  saveGoal: "Цель сохранена.",
  pauseGoal: "Автопродолжение приостановлено. Текущий ход может завершиться.",
  startGoal: "Цель запущена. Ход работы виден в чате.",
  clearGoal: "Цель удалена. Переписка сохранена.",
  compact: "Codex принял запрос на сжатие. Дождись завершения хода.",
  review: "Проверка запущена. Ответ появится в этом чате.",
};

type Receipt =
  | { state: "pending" | "unknown" | "missing" }
  | { state: "complete"; result: ThreadActionResult };
type Dispatch = { operation: string; kind: ThreadAction["kind"] };
function remember(key: string, value?: Dispatch) {
  try {
    if (value) storage.setItem(key, JSON.stringify(value));
    else storage.removeItem(key);
  } catch {}
}
function remembered(key: string): Dispatch | undefined {
  try {
    const v = JSON.parse(storage.getItem(key) ?? "null");
    if (
      typeof v?.operation === "string" &&
      /^[a-f0-9-]{36}$/.test(v.operation) &&
      Object.hasOwn(resultText, v.kind)
    )
      return v;
  } catch {}
}
function replyText(reply: ThreadActionResult) {
  const status = reply.goal?.status;
  return status &&
    ((reply.kind === "startGoal" && status !== "active") ||
      (reply.kind === "pauseGoal" && status !== "paused"))
    ? labels[status]
    : resultText[reply.kind];
}

export function ThreadActionPanel({
  threadId,
  projectId,
  tab,
  usage,
  blocked,
  review,
  live,
  active,
}: Props) {
  const path = "/threads/" + encodeURIComponent(threadId) + "/actions";
  const key = "codex-goal-draft:" + JSON.stringify([projectId, threadId]);
  const operationKey = "codex-control:" + JSON.stringify([projectId, threadId, tab]);
  const [uncertain, setUncertain] = useState<Dispatch | undefined>(() => remembered(operationKey));
  const [outcome, setOutcome] = useState<Receipt["state"]>();
  const [view, setView] = useState<ThreadActions>();
  const [revision, reload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [draft, setDraft] = useState<Draft | undefined>(() => loadDraft(key));
  const [confirmation, setConfirmation] = useState<{
    action: ThreadAction;
    revision: string;
    description: string;
  }>();
  const [type, setType] = useState<ReviewTarget["type"]>(review?.type ?? "uncommittedChanges");
  const reviewKey = "codex-review-draft:" + JSON.stringify([projectId, threadId]);
  const [values, setValues] = useState<Record<string, string>>(() => ({
    custom: loadDraft(reviewKey)?.objective ?? "",
    [type]: reviewText(review),
  }));
  const issuing = useRef(false);
  const current = useRef(true);
  const confirmBox = useRef<HTMLFieldSetElement>(null);
  useEffect(() => {
    if (confirmation) confirmBox.current?.scrollIntoView({ block: "nearest" });
  }, [confirmation]);
  const compactEvent = useRef(0);
  const goalEvent = live?.goal?.status;
  const lastGoal = useRef(live?.goal);
  useEffect(() => {
    if (live?.goal === lastGoal.current) return;
    lastGoal.current = live?.goal;
    const updated = live?.goal;
    if (!updated) return;
    setView((v) =>
      v?.goal &&
      v.goal.status === updated.status &&
      v.goal.createdAt === updated.createdAt &&
      v.goal.objective === updated.objective &&
      v.goal.tokenBudget === updated.tokenBudget
        ? { ...v, goal: updated }
        : v,
    );
  }, [live?.goal]);
  useEffect(() => {
    current.current = true;
    return () => {
      current.current = false;
    };
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Recheck the exact source on status changes and after an explicit refresh.
  useEffect(() => {
    const controller = new AbortController();
    setPending(true);
    void api<ThreadActions>(path + "?projectId=" + encodeURIComponent(projectId), {
      signal: controller.signal,
    })
      .then((value) => {
        if (controller.signal.aborted) return;
        if (value.threadId !== threadId || value.projectId !== projectId)
          throw Error("Выбранный чат изменился.");
        setView(value);
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setView(undefined);
          setError(messageOf(e));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setPending(false);
      });
    return () => controller.abort();
  }, [path, projectId, threadId, revision, goalEvent, active]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: A disconnected write is reconciled by its receipt, never resubmitted.
  useEffect(() => {
    if (!uncertain) return;
    const controller = new AbortController();
    setOutcome(undefined);
    void api<Receipt>(
      path + "/receipt?" + new URLSearchParams({ projectId, operation: uncertain.operation }),
      { signal: controller.signal },
    )
      .then((receipt) => {
        if (controller.signal.aborted) return;
        if (receipt.state === "complete" && receipt.result.kind === uncertain.kind) {
          remember(operationKey);
          setUncertain(undefined);
          setNote(replyText(receipt.result));
          setError("");
          reload((n) => n + 1);
        } else setOutcome(receipt.state === "complete" ? "unknown" : receipt.state);
      })
      .catch(() => {
        if (!controller.signal.aborted) setOutcome("unknown");
      });
    return () => controller.abort();
  }, [uncertain, path, projectId, operationKey, revision]);
  const goal = view?.goal;
  const base = { objective: goal?.objective ?? "", budget: String(goal?.tokenBudget ?? "") };
  const form = draft ?? base;
  const edited = form.objective.trim() !== base.objective || form.budget !== base.budget;
  const budget = form.budget ? Number(form.budget) : null;
  const validBudget =
    budget == null || (/^[1-9][0-9]*$/.test(form.budget) && Number.isSafeInteger(budget));
  const edit = (value?: Draft) => {
    setDraft(value);
    saveDraft(key, value);
    setConfirmation(undefined);
  };
  const text = values[type] ?? "";
  const target = reviewTargetSchema.safeParse(
    type === "custom"
      ? { type, instructions: text }
      : type === "baseBranch"
        ? { type, branch: text }
        : type === "commit"
          ? { type, sha: text }
          : { type },
  );
  const disabled = busy || !!blocked || pending || !view || !!uncertain;
  const idle = !!view?.idle && goal?.status !== "active";
  const send = async (action: ThreadAction) => {
    if (!view || issuing.current || disabled) return;
    issuing.current = true;
    const operation = crypto.randomUUID();
    remember(operationKey, { operation, kind: action.kind });
    if (action.kind === "compact") compactEvent.current = live?.compactEvent ?? 0;
    setBusy(true);
    setError("");
    setNote("");
    setConfirmation(undefined);
    try {
      const reply = await api<ThreadActionResult>(path, {
        method: "POST",
        key: operation,
        body: { projectId, revision: view.revision, action },
      });
      if (!current.current) return;
      if (reply.kind !== action.kind) throw Error("Не удалось подтвердить команду.");
      remember(operationKey);
      if (reply.kind === "saveGoal" || reply.kind === "clearGoal") edit();
      if (action.kind === "review" && action.target.type === "custom") saveDraft(reviewKey);
      setNote(replyText(reply));
      reload((v) => v + 1);
    } catch (e) {
      if (current.current) {
        setView(undefined);
        if (
          e instanceof ApiError &&
          e.status >= 400 &&
          e.status < 500 &&
          !["COMMAND_PENDING", "COMMAND_OUTCOME_UNKNOWN", "INVALID_RESPONSE"].includes(e.code)
        )
          remember(operationKey);
        else setUncertain({ operation, kind: action.kind });
        setError(messageOf(e) + " Автоматического повтора не будет.");
      }
    } finally {
      issuing.current = false;
      if (current.current) setBusy(false);
    }
  };
  const ask = (action: ThreadAction, description: string) => {
    if (view) setConfirmation({ action, description, revision: view.revision });
  };
  return (
    <section className="thread-controls" aria-label={actionTabs[tab]} data-tool={tab}>
      <header>
        <div>
          {!review && (
            <strong>
              {tab === "goal"
                ? "Цель чата"
                : tab === "review"
                  ? "Проверка кода"
                  : "Сжатие контекста"}
            </strong>
          )}
          {view?.machineName && (
            <small>
              {view.machineName}
              {tab === "review" ? " · " + view.cwd : ""}
            </small>
          )}
        </div>
        <button
          type="button"
          className="icon-button"
          aria-label="Обновить состояние чата"
          disabled={busy || pending}
          onClick={() => {
            setError("");
            setConfirmation(undefined);
            reload((v) => v + 1);
          }}
        >
          <Icon name="refresh" size={18} />
        </button>
      </header>
      {!view && pending && <p role="status">Проверяю состояние чата…</p>}
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      {uncertain && (
        <div className="action-confirm" role="status">
          {!outcome
            ? "Проверяю результат команды…"
            : outcome === "pending"
              ? "Сервер ещё обрабатывает команду. Обнови состояние через некоторое время."
              : "Результат не подтверждён. Сначала проверь, что изменилось в чате."}
          {(outcome === "missing" || outcome === "unknown") && (
            <button
              type="button"
              className="secondary"
              onClick={() => {
                remember(operationKey);
                setUncertain(undefined);
                setOutcome(undefined);
                setError("");
                reload((n) => n + 1);
              }}
            >
              Состояние проверено
            </button>
          )}
        </div>
      )}
      {note && (
        <p role="status" className="action-note">
          {tab === "compact" && live?.compacted && (live.compactEvent ?? 0) > compactEvent.current
            ? "Codex сжал контекст. Новый объём появится после обновления счётчика."
            : note}
        </p>
      )}
      {view && (
        <>
          {tab === "goal" &&
            (!view.goalsAvailable ? (
              <p>Цели недоступны в этой версии Codex.</p>
            ) : (
              <>
                {goal && (
                  <section className="goal-state">
                    <strong>{labels[goal.status]}</strong>
                    <span>
                      {number(goal.tokensUsed)}
                      {goal.tokenBudget ? " из " + number(goal.tokenBudget) : ""} токенов ·{" "}
                      {Math.floor(goal.timeUsedSeconds / 60)} мин {goal.timeUsedSeconds % 60} с
                    </span>
                    {goal.tokenBudget && (
                      <meter
                        aria-label="Бюджет цели"
                        max={goal.tokenBudget}
                        value={Math.min(goal.tokensUsed, goal.tokenBudget)}
                      />
                    )}
                    {edited && <p>{goal.objective}</p>}
                  </section>
                )}
                <label>
                  Что должно быть готово
                  <textarea
                    value={form.objective}
                    disabled={busy || goal?.status === "active"}
                    rows={5}
                    maxLength={4000}
                    onChange={(e) => edit({ ...form, objective: e.target.value })}
                    placeholder="Например, исправить поворот экрана и проверить обе ориентации"
                  />
                </label>
                <label>
                  Бюджет токенов
                  <input
                    inputMode="numeric"
                    maxLength={16}
                    placeholder="Без заданного лимита"
                    value={form.budget}
                    disabled={busy || goal?.status === "active"}
                    onChange={(e) => edit({ ...form, budget: e.target.value })}
                  />
                  {!validBudget && (
                    <small role="alert">
                      Введи целое положительное число или оставь поле пустым.
                    </small>
                  )}
                </label>
                <div className="action-buttons">
                  {goal?.status === "active" ? (
                    <button
                      type="button"
                      className="primary"
                      disabled={disabled || !view.pauseAvailable}
                      onClick={() => void send({ kind: "pauseGoal" })}
                    >
                      Поставить на паузу
                    </button>
                  ) : (
                    <>
                      {(!goal || edited || goal.status === "complete") && (
                        <button
                          type="button"
                          className="primary"
                          disabled={disabled || !idle || !form.objective.trim() || !validBudget}
                          onClick={() => {
                            const replace =
                              !!goal &&
                              (goal.status === "complete" ||
                                goal.objective !== form.objective.trim());
                            const action: ThreadAction = {
                              kind: "saveGoal",
                              objective: form.objective.trim(),
                              tokenBudget: budget,
                              replace,
                            };
                            if (replace)
                              ask(action, "Заменить цель и обнулить счётчики времени и токенов?");
                            else void send(action);
                          }}
                        >
                          Сохранить цель
                        </button>
                      )}
                      {goal && !edited && goal.status !== "complete" && (
                        <button
                          type="button"
                          className="primary"
                          disabled={
                            disabled ||
                            !idle ||
                            (!!goal.tokenBudget && goal.tokensUsed >= goal.tokenBudget)
                          }
                          onClick={() =>
                            ask(
                              { kind: "startGoal" },
                              "Запустить цель? Codex сможет самостоятельно начинать следующие ходы и расходовать токены.",
                            )
                          }
                        >
                          Запустить цель
                        </button>
                      )}
                      {goal && !edited && (
                        <button
                          type="button"
                          className="secondary"
                          disabled={disabled || !idle}
                          onClick={() =>
                            ask(
                              { kind: "clearGoal" },
                              "Удалить цель и её счётчики? Сообщения останутся в чате.",
                            )
                          }
                        >
                          Удалить цель
                        </button>
                      )}
                    </>
                  )}
                  {edited && (
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => edit()}
                      disabled={busy}
                    >
                      Сбросить правки
                    </button>
                  )}
                </div>
                {goal?.status === "budgetLimited" && (
                  <small>Для продолжения увеличь или убери бюджет.</small>
                )}
                {goal?.status !== "active" && (
                  <small>
                    После запуска Codex сможет продолжать работу между твоими сообщениями.
                  </small>
                )}
              </>
            ))}
          {tab === "review" && (
            <>
              <label>
                Что проверить
                <select
                  value={type}
                  disabled={busy}
                  onChange={(e) => {
                    setType(e.target.value as ReviewTarget["type"]);
                    setConfirmation(undefined);
                  }}
                >
                  {Object.entries(reviewOptions).map(([v, l]) => (
                    <option key={v} value={v} disabled={!view.projectFolder && v !== "custom"}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
              {type === "custom" && (
                <label>
                  Задание для проверки
                  <textarea
                    value={text}
                    rows={4}
                    maxLength={4000}
                    disabled={busy}
                    onChange={(e) => {
                      saveDraft(reviewKey, { objective: e.target.value, budget: "" });
                      setValues({ ...values, [type]: e.target.value });
                      setConfirmation(undefined);
                    }}
                  />
                </label>
              )}
              {(type === "commit" || type === "baseBranch") && (
                <label>
                  {type === "commit" ? "Хэш коммита" : "Базовая ветка"}
                  <input
                    placeholder={type === "commit" ? "a1b2c3d" : "main"}
                    value={text}
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    maxLength={240}
                    disabled={busy}
                    onChange={(e) => {
                      setValues({ ...values, [type]: e.target.value });
                      setConfirmation(undefined);
                    }}
                  />
                  {text && !target.success && (
                    <small role="alert">
                      Проверь {type === "commit" ? "хэш коммита" : "название ветки"}.
                    </small>
                  )}
                </label>
              )}
              {!view.projectFolder && type !== "custom" && (
                <small>
                  Для проверки Git открой чат в корневой папке проекта или задай свою задачу.
                </small>
              )}
              <p>
                Проверка займёт один ход и появится в этом чате. Ничего не публикуется на GitHub.
              </p>
              <button
                type="button"
                className="primary"
                disabled={
                  disabled || !idle || !target.success || (!view.projectFolder && type !== "custom")
                }
                onClick={() => {
                  if (target.success) void send({ kind: "review", target: target.data });
                }}
              >
                Запустить проверку
              </button>
            </>
          )}
          {tab === "compact" && (
            <>
              {usage && (
                <section className="goal-state">
                  <strong>
                    {number(usage.input)}
                    {usage.capacity ? " из " + number(usage.capacity) : ""} токенов
                  </strong>
                  {usage.capacity ? (
                    <meter
                      aria-label="Контекст чата"
                      max={usage.capacity}
                      value={Math.min(usage.input, usage.capacity)}
                    />
                  ) : null}
                </section>
              )}
              <p>
                Codex заменит часть рабочего контекста кратким резюме. Переписка останется доступна.
                Для продолжения могут понадобиться подробности из старых сообщений.
              </p>
              <button
                type="button"
                className="primary"
                disabled={disabled || !idle}
                onClick={() =>
                  ask(
                    { kind: "compact" },
                    "Сжать сейчас? Некоторые детали могут не попасть в резюме.",
                  )
                }
              >
                Сжать контекст
              </button>
              <ChatUsageReader
                key={JSON.stringify([projectId, threadId])}
                threadId={threadId}
                projectId={projectId}
              />
            </>
          )}
          {view.fullAccess && tab !== "compact" && (
            <small>У этого чата полный доступ к машине.</small>
          )}
          {!idle && (!view.pauseAvailable || tab !== "goal") && (
            <small>
              Дождись завершения текущей работы
              {goal?.status === "active" ? " и приостанови цель" : ""}.
            </small>
          )}
          {confirmation && (
            <fieldset
              ref={confirmBox}
              className="action-confirm"
              aria-label="Подтверждение действия"
            >
              <strong>{confirmation.description}</strong>
              <div className="action-buttons">
                <button
                  type="button"
                  className="secondary"
                  onClick={() => setConfirmation(undefined)}
                >
                  Отмена
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={disabled || !idle || confirmation.revision !== view.revision}
                  onClick={() => void send(confirmation.action)}
                >
                  Подтвердить
                </button>
              </div>
            </fieldset>
          )}
        </>
      )}
    </section>
  );
}

export function GitReview({ onClose, ...props }: Omit<Props, "tab"> & { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useWorkspaceDialog(ref, true, "git-review");
  return (
    <dialog
      ref={ref}
      className="space-dialog workspace-window codex-actions git-review-window"
      aria-label="Проверка кода"
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
    >
      <WindowHeading title="Проверка в Codex" context={props.title} onClose={onClose} />
      <div className="codex-action-body shared-scroll">
        <ThreadActionPanel {...props} tab="review" />
      </div>
    </dialog>
  );
}
