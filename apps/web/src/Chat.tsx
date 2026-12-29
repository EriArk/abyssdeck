import type { IssueSource } from "@codex-web/shared";
import {
  chatQuestionReplies,
  hasUnreadCompletion,
  questionReplyDisplay,
  type ResultCategory,
  type ThreadActivity,
} from "@codex-web/shared";
import {
  type FormEvent,
  Fragment,
  memo,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import Markdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import { AccessPicker } from "./AccessPicker";
import { type ArtifactRequest, artifactSource, useArtifactComponents } from "./ArtifactMarkdown";
import { AsyncQuestions } from "./AsyncQuestions";
import { AttachmentList, useAttachments } from "./AttachmentPicker";
import { AutoTextarea } from "./AutoTextarea";
import { accountSessionStorage as sessionStorage, workspaceMediaUrl } from "./accountStorage.ts";
import { api } from "./api";
import { ChatFork, type ForkSelection } from "./ChatFork";
import { ComposerOptions, useTurnSettings } from "./ComposerOptions";
import { ConnectionRecovery, type RecoveryOutcome } from "./ConnectionRecovery";
import { ContextUsage, type ToolRequest } from "./ContextUsage";
import { CopyButton } from "./CopyButton";
import { hasChatSelection } from "./chatSelection";
import { composerShortcut } from "./composerShortcut";
import { terminalDevice } from "./DeviceWorkspaceHost";
import { useDictation } from "./Dictation";
import { GitHubLinkContext } from "./GitHubLinkContext";
import { ImageGallery, rehypeImageGallery } from "./ImageGallery";
import { useIssueCode } from "./IssueDrawer";
import { Icon } from "./icons";
import { MarkdownTable } from "./MarkdownTable";
import { MessageNavigation } from "./MessageNavigation";
import { MessageQueue, useMessageQueue } from "./MessageQueue";
import { SpeechButton, useSpeechScope } from "./MessageSpeech";
import { NativePlan } from "./NativePlan";
import { clearAcknowledgedSend, matchesPendingSend } from "./pendingSend";
import { TurnDetails } from "./TurnDetails";
import { taskEndLabel, turnFailureMessage } from "./turnOutcome";
import { useCompletionPosition } from "./useCompletionPosition";
import "./taskBoundary.css";
import "./compactChat.css";
import { ElicitationCard } from "./ElicitationCard";
import type { Approval, Attachment, Message, Result, Thread, TurnSettings } from "./types";
import { UpdateNotice } from "./UpdateNotice";
import type { ChatState } from "./useWorkspace";
import { useWebHandoff } from "./WebHandoff";
import { WorkResultHandoffs } from "./WorkResultHandoffs";
import { useThreadReviews, WorkReviewLink } from "./WorkReviewLink";

const positions = new Map<string, number>();
export const MessageText = memo(function MessageText({
  text,
  onArtifact,
  resolveImage,
  complete,
  issueSource,
}: {
  text: string;
  onArtifact?: (source: string) => void;
  resolveImage?: (source: string) => Promise<string | undefined>;
  complete?: boolean;
  issueSource?: IssueSource;
}) {
  const parentProject = useContext(GitHubLinkContext);
  const artifacts = useArtifactComponents(onArtifact, resolveImage);
  const code = useIssueCode(text, onArtifact, complete, issueSource);
  return (
    <GitHubLinkContext.Provider
      value={issueSource?.client === "codex" ? issueSource.projectId : parentProject}
    >
      <Markdown
        urlTransform={(url) =>
          terminalDevice(url) || (onArtifact && artifactSource(url))
            ? url
            : defaultUrlTransform(url)
        }
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeImageGallery]}
        components={{
          pre: code,
          table: MarkdownTable,
          ...artifacts,
        }}
      >
        {text}
      </Markdown>
    </GitHubLinkContext.Provider>
  );
});
const time = (date: string) =>
  date ? new Date(date).toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" }) : "";
export const statusLabel = (status: string) =>
  ({
    running: "Codex работает",
    starting: "Запускаем задачу",
    waiting_approval: "Нужен твой ответ",
    completed: "Готово",
    interrupted: "Остановлено",
    failed: "Нужна проверка",
    unknown: "Проверь состояние диалога",
    idle: "Готов к работе",
  })[status] ?? "Готов к работе";
function endsTask(
  message: Message,
  next: Message | undefined,
  activeTurn: string | null,
  status: string,
): boolean {
  return (
    !!message.turnId &&
    message.turnId !== activeTurn &&
    next?.turnId !== message.turnId &&
    (!!next ||
      message.phase === "final_answer" ||
      ["completed", "interrupted", "failed"].includes(status))
  );
}
export function ApprovalCard({
  approval,
  busy,
  onDecision,
  onAnswer,
}: {
  approval: Approval;
  busy: boolean;
  onDecision: (id: string, decision: "accept" | "decline") => void;
  onAnswer: (id: string, answers: Record<string, string[]>) => void;
}) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [custom, setCustom] = useState<Record<string, boolean>>({});
  const answering = useRef(false);
  const submitAnswers = (selected: Record<string, string>) => {
    if (
      busy ||
      answering.current ||
      !(approval.questions ?? []).every((q) => selected[q.id]?.trim())
    )
      return;
    answering.current = true;
    try {
      onAnswer(approval.id, Object.fromEntries(Object.entries(selected).map(([k, v]) => [k, [v]])));
    } finally {
      // The parent owns the request receipt and its busy/error state.
      queueMicrotask(() => {
        answering.current = false;
      });
    }
  };
  const needsText = (approval.questions ?? []).some((q) => !q.options.length || custom[q.id]);
  if (approval.kind === "elicitation" && approval.elicitation)
    return (
      <ElicitationCard
        key={approval.id}
        id={approval.id}
        form={approval.elicitation}
        disabled={busy}
      />
    );
  return (
    <section className="approval" aria-label="Запрос Codex">
      <div className="eyebrow">Твоё решение</div>
      {approval.kind === "question" ? (
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            submitAnswers(answers);
          }}
        >
          {(approval.questions ?? []).map((q) => (
            <fieldset key={q.id} disabled={busy}>
              <legend className="question-accessible-title">{q.question}</legend>
              <div className="question-title" aria-hidden="true">
                {q.question}
              </div>
              {q.options.map((option) => (
                <label className="choice" key={option.label}>
                  <input
                    type="radio"
                    name={q.id}
                    checked={!custom[q.id] && answers[q.id] === option.label}
                    readOnly
                    onClick={() => {
                      if (busy || answering.current) return;
                      const next = { ...answers, [q.id]: option.label };
                      const customNext = { ...custom, [q.id]: false };
                      setCustom(customNext);
                      setAnswers(next);
                      if (
                        (approval.questions ?? []).every(
                          (question) =>
                            question.options.length &&
                            !customNext[question.id] &&
                            next[question.id],
                        )
                      )
                        submitAnswers(next);
                    }}
                  />
                  <span>
                    {option.label}
                    {option.description && <small>{option.description}</small>}
                  </span>
                </label>
              ))}
              {q.options.length > 0 && (
                <label className="choice">
                  <input
                    type="radio"
                    name={q.id}
                    checked={custom[q.id] === true}
                    onChange={() => {
                      setCustom((v) => ({ ...v, [q.id]: true }));
                      setAnswers((v) => ({ ...v, [q.id]: "" }));
                    }}
                  />
                  <span>Свой вариант</span>
                </label>
              )}
              {(!q.options.length || custom[q.id]) && (
                <input
                  autoComplete="off"
                  aria-label={`Свой ответ: ${q.question}`}
                  type={q.isSecret ? "password" : "text"}
                  value={answers[q.id] ?? ""}
                  onChange={(e) => setAnswers((v) => ({ ...v, [q.id]: e.target.value }))}
                  placeholder="Можно написать свой ответ"
                  required
                  maxLength={8000}
                />
              )}
            </fieldset>
          ))}
          {needsText && (
            <button
              type="submit"
              className="primary"
              disabled={busy || !(approval.questions ?? []).every((q) => answers[q.id]?.trim())}
            >
              Ответить
              <Icon name="send" />
            </button>
          )}
        </form>
      ) : (
        <>
          <h3>
            {approval.kind === "files"
              ? "Разрешить изменение файлов?"
              : approval.kind === "permissions"
                ? "Разрешить доступ?"
                : "Разрешить выполнение команды?"}
          </h3>
          <pre>{approval.description}</pre>
          {approval.permissions !== undefined && (
            <pre>{JSON.stringify(approval.permissions, null, 2)}</pre>
          )}
          <div className="button-row">
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => onDecision(approval.id, "decline")}
            >
              Отклонить
            </button>
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => onDecision(approval.id, "accept")}
            >
              <Icon name="check" />
              Разрешить
            </button>
          </div>
        </>
      )}
    </section>
  );
}
export function Chat({
  machineId,
  machineName,
  ownerServer,
  projectId,
  threadId,
  state,
  sending,
  sendError,
  writeBlocked,
  visible,
  busy,
  results,
  focusTurn,
  focusMessage,
  onSend,
  onStop,
  onOlder,
  onCreate,
  onDecision,
  onAnswer,
  onResult,
  onArtifact,
  onReconnect,
  onLatest,
  completion,
  canMarkSeen,
  speechVisible,
  onCapture,
  onFork,
  onFiles,
  onDesktop,
  toolRequest,
  consumeToolRequest,
  onSectionChange,
  onRelated,
  onRecent,
}: {
  onRecent: (id: string) => void;
  onRelated: (id: string) => void;
  onSectionChange: import("./ThreadManagement").SectionChange;
  toolRequest?: ToolRequest;
  consumeToolRequest?: () => void;
  onFiles?: () => void;
  onDesktop?: () => void;
  onFork?: (thread: Thread) => void;
  onCapture?: (message: Message) => void;
  completion?: ThreadActivity;
  canMarkSeen: boolean;
  speechVisible: boolean;
  machineId?: string;
  machineName?: string;
  ownerServer?: boolean;
  projectId: string;
  threadId: string;
  state: ChatState;
  sending: boolean;
  sendError: string;
  writeBlocked: boolean;
  visible: boolean;
  busy: boolean;
  results: Result[];
  focusTurn: string;
  focusMessage?: string;
  onSend: (
    text: string,
    settings: TurnSettings,
    attachments: string[],
    displayFiles?: Attachment[],
  ) => Promise<boolean>;
  onStop: () => void;
  onOlder: () => Promise<void>;
  onCreate: () => void;
  onDecision: (id: string, d: "accept" | "decline") => void;
  onAnswer: (id: string, a: Record<string, string[]>) => void;
  onResult: (id: string, category?: ResultCategory) => void;
  onArtifact?: (request: ArtifactRequest) => void;
  onReconnect: () => Promise<RecoveryOutcome>;
  onLatest: () => void;
}) {
  const speechScope = `codex:${threadId}`;
  const reviews = useThreadReviews("codex", threadId);
  useSpeechScope(speechScope, visible && speechVisible);
  const handoff = useWebHandoff(machineId, threadId);
  const queue = useMessageQueue(threadId);
  const options = useTurnSettings(projectId, threadId, state.thread.settings);
  const mediaModel = options.caps?.models.find((m) => m.id === options.selection?.model);
  const attachments = useAttachments(threadId),
    fileInput = useRef<HTMLInputElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null),
    composer = useRef<HTMLTextAreaElement>(null);
  const atBottom = useRef(true),
    previousThread = useRef(""),
    pendingHeight = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    const el = scroller.current,
      body = content.current;
    if (!el || !body || !visible) return;
    // Fonts, result chips and the software keyboard can resize a settled chat.
    // Keep following its end only while the reader has not scrolled away.
    const resize = new ResizeObserver(() => {
      if (atBottom.current && pendingHeight.current === undefined && !hasChatSelection(el))
        el.scrollTop = el.scrollHeight;
    });
    resize.observe(el);
    resize.observe(body);
    return () => resize.disconnect();
  }, [visible]);
  const seenRequest = useRef("");
  useEffect(() => {
    const el = scroller.current;
    if (
      !el ||
      !completion ||
      !hasUnreadCompletion(completion) ||
      !visible ||
      !canMarkSeen ||
      state.loading ||
      state.contextTurn ||
      state.hasNewer ||
      state.lastSeq < completion.completedSeq
    )
      return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;
    const key = `${threadId}:${completion.completedSeq}`;
    const check = () => {
      clearTimeout(timer);
      if (
        document.visibilityState !== "visible" ||
        el.scrollHeight - el.scrollTop - el.clientHeight >= 100 ||
        seenRequest.current === key
      )
        return;
      timer = setTimeout(() => {
        if (
          document.visibilityState !== "visible" ||
          el.scrollHeight - el.scrollTop - el.clientHeight >= 100
        )
          return;
        seenRequest.current = key;
        void api(`/threads/${threadId}/seen`, {
          method: "POST",
          body: { completedSeq: completion.completedSeq },
        }).catch(() => {
          seenRequest.current = "";
          if (!disposed) timer = setTimeout(check, 5000);
        });
      }, 1000);
    };
    check();
    document.addEventListener("visibilitychange", check);
    el.addEventListener("scroll", check, { passive: true });
    return () => {
      disposed = true;
      clearTimeout(timer);
      el.removeEventListener("scroll", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [
    threadId,
    completion,
    visible,
    canMarkSeen,
    state.loading,
    state.contextTurn,
    state.hasNewer,
    state.lastSeq,
  ]);
  const [detailsOpen, setDetailsOpen] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Collapse details when switching conversations.
  useEffect(() => {
    setDetailsOpen(false);
  }, [threadId]);
  const [fork, setFork] = useState<ForkSelection>();
  useEffect(() => {
    setFork((selection) =>
      selection?.threadId === threadId && selection.projectId === projectId && visible
        ? selection
        : undefined,
    );
  }, [threadId, projectId, visible]);
  const [draft, setDraft] = useState("");
  const active = ["running", "starting", "waiting_approval"].includes(state.thread.status);
  const lastMessage = state.messages.at(-1);
  const unconfirmed = state.thread.status === "unknown" && !!state.thread.activeTurnId;
  const unfinished =
    state.thread.status === "idle" &&
    !state.loading &&
    !state.contextTurn &&
    !state.hasNewer &&
    lastMessage?.role === "assistant" &&
    lastMessage.phase === "commentary" &&
    !!lastMessage.turnId;
  const showStatus = sending || queue.busy || active || unconfirmed || unfinished;
  const detailsTurn = state.thread.activeTurnId ?? (unfinished ? lastMessage?.turnId : null);
  const external = state.thread.activitySource === "external";
  const questionReplies = [
    ...state.messages
      .filter((m) => m.role === "user")
      .flatMap((m) => chatQuestionReplies(m.text) ?? []),
    ...queue.state.items.flatMap((m) => chatQuestionReplies(m.text) ?? []),
  ];
  const replyToQuestion = (text: string) =>
    handoff.run((returned) => {
      if (!options.selection || busy || queue.busy) return Promise.resolve(false);
      return active && !returned
        ? queue.reply(text, state.thread.activeTurnId)
        : onSend(text, options.selection, []);
    });
  useLayoutEffect(() => {
    try {
      setDraft(sessionStorage.getItem(`codex-draft-${threadId}`) ?? "");
    } catch {
      setDraft("");
    }
  }, [threadId]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Scroll positioning runs after message DOM changes.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !visible) return;
    if (previousThread.current !== threadId) {
      previousThread.current = threadId;
      el.scrollTop = positions.get(threadId) ?? el.scrollHeight;
      atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 100;
      return;
    }
    if (pendingHeight.current !== undefined && !state.loadingOlder) {
      el.scrollTop += el.scrollHeight - pendingHeight.current;
      pendingHeight.current = undefined;
      return;
    }
    if (atBottom.current && !hasChatSelection(el)) {
      el.scrollTop = el.scrollHeight;
    }
  }, [threadId, state.messages, state.loadingOlder, visible]);
  const liveTurn = useRef("");
  const liveScope = useRef("");
  if (liveScope.current !== threadId) {
    liveScope.current = threadId;
    liveTurn.current = "";
  }
  if (active && state.thread.activeTurnId) liveTurn.current = state.thread.activeTurnId;
  const finalMessage = state.messages.findLast(
    (m) =>
      m.turnId === liveTurn.current &&
      m.role === "assistant" &&
      m.phase !== "commentary" &&
      m.phase !== "analysis",
  );
  const completionLocked = useCompletionPosition({
    scope: threadId,
    enabled:
      visible &&
      speechVisible &&
      !state.contextTurn &&
      !state.hasNewer &&
      !focusMessage &&
      !focusTurn,
    following: atBottom,
    scroller,
    content,
    entries: liveTurn.current
      ? [
          {
            id: liveTurn.current,
            active,
            complete: state.thread.status === "completed",
            target: finalMessage?.id ?? "",
          },
        ]
      : [],
  });
  useEffect(() => {
    if (!visible || (!focusTurn && !focusMessage)) return;
    atBottom.current = false;
    requestAnimationFrame(() => {
      const target = scroller.current?.querySelector<HTMLElement>(
        focusMessage
          ? `[data-message="${CSS.escape(focusMessage)}"]`
          : `[data-turn="${CSS.escape(focusTurn)}"]`,
      );
      target?.scrollIntoView({ block: "center" });
      target?.classList.add("message-focus");
      setTimeout(() => target?.classList.remove("message-focus"), 2000);
    });
  }, [focusTurn, focusMessage, visible]);
  const saveDraft = (value: string) => {
    setDraft(value);
    try {
      sessionStorage.setItem(`codex-draft-${threadId}`, value);
      clearAcknowledgedSend("codex:" + threadId);
    } catch {
      /* Storage may be unavailable in private mode. */
    }
  };
  const dictation = useDictation(
    "codex:" + threadId,
    !!threadId && visible && speechVisible && !handoff.pending && !busy,
    draft,
    saveDraft,
    32000,
    (text) => send(text),
  );
  const pendingRetry = matchesPendingSend(
    "codex:" + threadId,
    JSON.stringify({
      threadId,
      text: draft,
      settings: options.selection,
      attachments: attachments.files.map((f) => f.id),
    }),
  );
  const send = async (dictated?: string) => {
    const value = dictated ?? draft;
    if (
      state.thread.historyMode === "saved" ||
      (dictation.locked && dictated === undefined) ||
      (!value.trim() && !attachments.files.length) ||
      busy ||
      queue.busy ||
      handoff.pending ||
      (active && !external && !pendingRetry && !queue.state.available) ||
      attachments.busy ||
      options.saving ||
      (state.loading && !(active && queue.state.available)) ||
      !options.selection
    )
      return;
    const selection = options.selection,
      fileIds = attachments.files.map((f) => f.id);
    if (
      await handoff.run((returned) =>
        active && !external && !returned && !pendingRetry
          ? queue.add(value, fileIds)
          : onSend(value, selection, fileIds, attachments.files),
      )
    ) {
      saveDraft("");
      attachments.clear();
      composer.current?.focus({ preventScroll: true });
    }
  };
  const older = async () => {
    pendingHeight.current = scroller.current?.scrollHeight;
    await onOlder();
  };
  return (
    <GitHubLinkContext.Provider value={projectId}>
      <section className="chat-pane pane" aria-label="Чат" data-visible={visible}>
        {onFork && fork?.threadId === threadId && fork.projectId === projectId && visible && (
          <ChatFork
            key={JSON.stringify([threadId, fork.turnId, fork.messageId])}
            source={fork}
            title={state.thread.title}
            onClose={() => setFork(undefined)}
            blocked={busy || sending || writeBlocked}
            onOpen={(thread) => {
              setFork(undefined);
              onFork(thread);
            }}
          />
        )}
        <div className="chat-reading-area">
          <div
            className="chat-scroll"
            ref={scroller}
            onScroll={(e) => {
              const el = e.currentTarget;
              positions.set(threadId, el.scrollTop);
              if (
                !completionLocked.current &&
                !el.dataset.messageNavigation &&
                !hasChatSelection(el)
              )
                atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 100;
            }}
          >
            <div className="chat-content" ref={content}>
              {(state.contextTurn || state.hasNewer) && (
                <div className="history-loader">
                  <span className="small muted">
                    {state.contextTurn ? "Фрагмент диалога" : "В Codex появились новые сообщения"}
                  </span>
                  <button type="button" className="secondary" onClick={onLatest}>
                    К последним сообщениям
                  </button>
                </div>
              )}
              {!threadId ? (
                <div className="empty-state chat-empty project-start">
                  <div className="empty-symbol">
                    <Icon name={ownerServer ? "server" : "chat"} size={30} />
                  </div>
                  {!ownerServer && (
                    <div className="eyebrow">{machineName || "Рабочее пространство"}</div>
                  )}
                  <h2>{ownerServer ? "Работа на сервере" : "С чего начнём?"}</h2>
                  <p>
                    {ownerServer
                      ? "Файлы и команды останутся на сервере. Компьютер можно выключить."
                      : "Выбери диалог или начни новый."}
                  </p>
                  <div className="start-actions">
                    <button
                      type="button"
                      className="primary"
                      onClick={onCreate}
                      disabled={busy || !projectId}
                    >
                      <Icon name="plus" size={18} /> Новый диалог
                    </button>
                    {onFiles && (
                      <button type="button" className="secondary" onClick={onFiles}>
                        <Icon name="folder" size={18} />
                        Файлы
                      </button>
                    )}
                    {onDesktop && (
                      <button type="button" className="secondary" onClick={onDesktop}>
                        <Icon name="remote" size={18} />
                        Рабочий стол
                      </button>
                    )}
                  </div>
                </div>
              ) : state.loading ? (
                <div className="empty-state">
                  <span className="spinner" />
                  Открываем диалог…
                </div>
              ) : (
                <>
                  {state.hasMore && (
                    <div className="history-loader">
                      <button
                        type="button"
                        className="secondary"
                        disabled={state.loadingOlder}
                        onClick={() => void older()}
                      >
                        {state.loadingOlder ? "Загружаем…" : "Загрузить предыдущие"}
                      </button>
                    </div>
                  )}
                  {!state.messages.length &&
                    !state.approvals.length &&
                    !state.hasMore &&
                    !state.error && (
                      <div className="empty-state chat-empty">
                        <div className="empty-symbol">
                          <Icon name={ownerServer ? "server" : "folder"} size={30} />
                        </div>
                        <h2>Что нужно сделать?</h2>
                        {machineName && <p>{machineName}</p>}
                      </div>
                    )}
                  {state.messages.map((message, index) => (
                    <Fragment key={message.id}>
                      <article
                        className={
                          "message " +
                          message.role +
                          " " +
                          (message.phase === "commentary" ? "commentary-message" : "")
                        }
                        key={message.id}
                        data-turn={message.turnId ?? ""}
                        data-message={message.id}
                        data-chat-message={
                          message.phase !== "commentary" && message.phase !== "analysis"
                            ? message.id
                            : undefined
                        }
                      >
                        <div className="message-meta">
                          <span className="avatar">{message.role === "user" ? "Я" : "C"}</span>
                          <strong>{message.role === "user" ? "Вы" : "Codex"}</strong>
                          <time>{time(message.createdAt)}</time>
                          {message.sendState && (
                            <small role="status">
                              {message.sendState === "sending" ? "Отправляется" : "Отправлено"}
                            </small>
                          )}
                          {message.phase === "plan" && <span className="badge">План</span>}
                          {message.phase === "commentary" && (
                            <span className="small muted">
                              {active && message.turnId === state.thread.activeTurnId
                                ? "В работе"
                                : "Ход работы"}
                            </span>
                          )}
                          <span className="message-actions">
                            {message.role === "assistant" && (
                              <SpeechButton
                                id={`${speechScope}:${message.id}`}
                                text={message.text}
                              />
                            )}
                            {onFork &&
                              !!message.turnId &&
                              message.role === "assistant" &&
                              (message.phase === "final_answer" || !message.phase) &&
                              !message.questions?.length &&
                              !message.sendState &&
                              message.text.trim() &&
                              state.thread.id === threadId &&
                              state.thread.projectId === projectId &&
                              !state.thread.bridgeDoctor &&
                              state.thread.historyMode !== "saved" &&
                              message.turnId !== state.thread.activeTurnId &&
                              !["failed", "interrupted"].includes(
                                state.turnOutcomes?.[message.turnId]?.status ?? "",
                              ) &&
                              state.messages[index + 1]?.turnId !== message.turnId && (
                                <button
                                  type="button"
                                  className="icon-button branch-answer"
                                  title="Новая ветка с этим ответом"
                                  aria-label="Новая ветка с этим ответом"
                                  onClick={() => {
                                    if (message.turnId)
                                      setFork({
                                        projectId,
                                        threadId,
                                        turnId: message.turnId,
                                        messageId: message.id,
                                        time: time(message.createdAt),
                                        excerpt:
                                          message.text.trim().slice(0, 220) +
                                          (message.text.trim().length > 220 ? "…" : ""),
                                      });
                                  }}
                                >
                                  <Icon name="branch" size={17} />
                                </button>
                              )}
                            {onCapture && !message.sendState && message.text.trim() && (
                              <button
                                type="button"
                                className="icon-button"
                                aria-label="Сохранить в заметки"
                                onClick={() => onCapture(message)}
                              >
                                <Icon name="file" size={17} />
                              </button>
                            )}
                            <CopyButton
                              text={
                                message.role === "user"
                                  ? questionReplyDisplay(message.text)
                                  : message.text
                              }
                            />
                          </span>
                        </div>
                        <div className="message-body">
                          {message.role === "assistant" && message.questions?.length ? (
                            <AsyncQuestions
                              key={`${threadId}:${message.id}:${JSON.stringify(message.questions)}`}
                              threadId={threadId}
                              messageId={message.id}
                              questions={message.questions}
                              replies={questionReplies}
                              disabled={
                                busy ||
                                sending ||
                                queue.busy ||
                                handoff.pending ||
                                !options.selection
                              }
                              onReply={replyToQuestion}
                            />
                          ) : (
                            <MessageText
                              text={
                                message.role === "user"
                                  ? questionReplyDisplay(message.text)
                                  : message.text
                              }
                              complete={
                                message.phase !== "commentary" &&
                                message.turnId !== state.thread.activeTurnId
                              }
                              resolveImage={
                                message.role === "assistant"
                                  ? async (source) =>
                                      (
                                        await api<Result>(
                                          `/threads/${encodeURIComponent(threadId)}/results/reveal`,
                                          {
                                            method: "POST",
                                            body: {
                                              source,
                                              messageId: message.id,
                                              turnId: message.turnId,
                                            },
                                          },
                                        )
                                      ).payload.url
                                  : undefined
                              }
                              onArtifact={
                                message.role === "assistant" && onArtifact
                                  ? (source) =>
                                      onArtifact({
                                        scope: threadId,
                                        endpoint: `/threads/${encodeURIComponent(threadId)}/results/reveal`,
                                        reference: {
                                          source,
                                          messageId: message.id,
                                          turnId: message.turnId,
                                        },
                                      })
                                  : undefined
                              }
                            />
                          )}
                          {!message.text &&
                            !message.attachments?.length &&
                            !message.images?.length && <span className="typing">•••</span>}
                          <AttachmentList
                            files={[
                              ...(message.attachments ?? []),
                              ...(message.images ?? []).map((image) => ({
                                ...image,
                                threadId,
                                messageId: message.id,
                                mime: "image/png",
                                bytes: 0,
                                image: true,
                                previewUrl: image.url,
                                createdAt: "",
                              })),
                            ]}
                          />
                          {message.role === "assistant" &&
                            message.phase !== "commentary" &&
                            !message.questions?.length &&
                            !/!\[[^\]]*\]\(/.test(message.text) &&
                            !state.messages
                              .slice(index + 1)
                              .some(
                                (next) =>
                                  next.role === "assistant" && next.turnId === message.turnId,
                              ) && (
                              <ImageGallery>
                                {results
                                  .filter(
                                    (result) =>
                                      result.type === "image" &&
                                      !state.messages.some(
                                        (m) => m.id === result.payload.messageId,
                                      ) &&
                                      result.turnId === message.turnId &&
                                      (!result.threadId || result.threadId === threadId) &&
                                      result.payload.url,
                                  )
                                  .map((result) => (
                                    <span
                                      key={result.id}
                                      className={
                                        /^https?:\/\//i.test(result.payload.url!)
                                          ? "message-web-image"
                                          : "message-generated-image"
                                      }
                                    >
                                      <button
                                        type="button"
                                        aria-label={result.title}
                                        onClick={() =>
                                          onArtifact
                                            ? onArtifact({ scope: threadId, result })
                                            : onResult(result.id)
                                        }
                                      >
                                        <img
                                          src={workspaceMediaUrl(result.payload.url)}
                                          alt={result.title}
                                          loading="lazy"
                                          referrerPolicy="no-referrer"
                                        />
                                      </button>
                                    </span>
                                  ))}
                              </ImageGallery>
                            )}
                        </div>
                        {message.role === "assistant" &&
                          message.phase === "plan" &&
                          state.messages.findLast((m) => m.phase === "plan")?.id === message.id && (
                            <NativePlan
                              key={threadId + ":" + message.id}
                              threadId={threadId}
                              messageId={message.id}
                              revision={`${state.thread.status}:${state.thread.activeTurnId ?? ""}:${state.messages.at(-1)?.id ?? ""}`}
                              visible={visible}
                              disabled={busy || writeBlocked || queue.busy}
                            />
                          )}
                        {message.role === "assistant" &&
                          message.phase !== "commentary" &&
                          results.some((r) => r.turnId === message.turnId) && (
                            <button
                              type="button"
                              className="result-chip"
                              onClick={() =>
                                onResult(results.find((r) => r.turnId === message.turnId)?.id ?? "")
                              }
                            >
                              <Icon name="results" size={15} />
                              Результаты этого хода
                              <Icon name="chevron" size={14} />
                            </button>
                          )}
                      </article>
                      {endsTask(
                        message,
                        state.messages[index + 1],
                        state.thread.activeTurnId,
                        state.thread.status,
                      ) && (
                        <div className="task-boundary">
                          <hr
                            aria-label={taskEndLabel(
                              message.turnId,
                              state.thread.status,
                              index === state.messages.length - 1,
                              completion,
                              state.turnOutcomes,
                            )}
                          />
                          <span aria-hidden="true">
                            {taskEndLabel(
                              message.turnId,
                              state.thread.status,
                              index === state.messages.length - 1,
                              completion,
                              state.turnOutcomes,
                            )}
                          </span>
                          <div className="task-boundary-line" aria-hidden="true" />
                          {turnFailureMessage(message.turnId, state.turnOutcomes) && (
                            <p className="task-boundary-error">
                              {turnFailureMessage(message.turnId, state.turnOutcomes)}
                            </p>
                          )}
                          {reviews
                            .filter((r) => r.turnId === message.turnId)
                            .map((r) => (
                              <WorkReviewLink
                                key={r.id}
                                scope={r.scope}
                                id={r.id}
                                state={r.state}
                              />
                            ))}
                        </div>
                      )}
                    </Fragment>
                  ))}
                  {state.approvals.map((a) => (
                    <ApprovalCard
                      key={a.id}
                      approval={a}
                      busy={busy}
                      onDecision={onDecision}
                      onAnswer={onAnswer}
                    />
                  ))}
                </>
              )}
            </div>
          </div>
        </div>
        <UpdateNotice visible={visible} busy={busy || attachments.busy} />
        {threadId && (
          <ConnectionRecovery
            key={`recovery:${threadId}`}
            needed={state.thread.status === "unknown"}
            error={state.error}
            connection={state.connection}
            disabled={busy || !visible}
            onRecover={onReconnect}
          />
        )}
        <div className="chat-status-row">
          {showStatus && (
            <div
              className={`turn-status ${state.approvals.length ? "needs-answer" : ""}`}
              role="status"
              aria-live="polite"
            >
              <button
                type="button"
                className="turn-status-toggle"
                aria-label="Ход работы"
                aria-expanded={detailsOpen}
                aria-controls="turn-details"
                onClick={() => setDetailsOpen((v) => !v)}
              >
                <span
                  className={
                    state.approvals.length
                      ? "status-dot attention"
                      : active || sending || queue.busy
                        ? "spinner"
                        : "status-dot"
                  }
                  role="img"
                  aria-label={
                    state.approvals.length
                      ? "Нужен ответ"
                      : active || sending || queue.busy
                        ? "Codex работает"
                        : unconfirmed
                          ? "Состояние работы не подтверждено"
                          : "Codex сейчас не работает"
                  }
                />
                <span>
                  {queue.busy
                    ? queue.operation === "reorder"
                      ? "Меняем порядок…"
                      : queue.operation === "change"
                        ? "Обновляем очередь…"
                        : "Передаём сообщение…"
                    : sending
                      ? attachments.files.length
                        ? "Передаём вложения…"
                        : "Отправляем сообщение…"
                      : state.approvals.length
                        ? "Codex ждёт твоего ответа"
                        : unconfirmed
                          ? "Состояние работы не подтверждено"
                          : unfinished
                            ? "Codex сейчас не работает"
                            : state.thread.activitySource === "external"
                              ? "Codex работает в другом клиенте"
                              : state.progress || statusLabel(state.thread.status)}
                </span>
                <span className="details-chevron">
                  <Icon name="chevron" size={14} />
                </span>
              </button>
              {active && (draft.trim() || attachments.files.length > 0) && (
                <button
                  type="button"
                  className="icon-button"
                  title="Остановить Codex"
                  aria-label="Остановить Codex"
                  disabled={busy || state.thread.activitySource === "external"}
                  onClick={onStop}
                >
                  <Icon name="stop" size={16} />
                </button>
              )}
              {state.approvals.length > 0 && (
                <button
                  type="button"
                  className="icon-button"
                  title="К вопросу"
                  aria-label="К вопросу"
                  onClick={() =>
                    scroller.current
                      ?.querySelector(".approval")
                      ?.scrollIntoView({ block: "center" })
                  }
                >
                  <Icon name="chat" size={16} />
                </button>
              )}
            </div>
          )}
          <ContextUsage
            key={`context:${threadId}`}
            onRecent={onRecent}
            onRelated={onRelated}
            onSectionChange={onSectionChange}
            toolRequest={toolRequest}
            consumeToolRequest={consumeToolRequest}
            projectId={projectId}
            threadId={threadId}
            title={state.thread.title}
            machineName={machineName}
            visible={visible}
            active={active}
            live={state.nativeUpdate}
            readOnly={
              state.thread.historyMode === "saved" ||
              state.thread.bridgeDoctor ||
              state.thread.id !== threadId
            }
            blocked={
              busy ||
              writeBlocked ||
              queue.busy ||
              handoff.pending ||
              pendingRetry ||
              dictation.locked ||
              unconfirmed
            }
            draft={draft}
            onDraft={(value) => {
              saveDraft(value);
              requestAnimationFrame(() => composer.current?.focus({ preventScroll: true }));
            }}
          />
          <MessageNavigation
            scope={"codex:" + threadId}
            scroller={scroller}
            following={atBottom}
            hasOlder={state.hasMore}
            loading={state.loadingOlder || state.loading}
            older={older}
            latest={() => {
              completionLocked.current = false;
              if (state.contextTurn || state.hasNewer) onLatest();
            }}
          />
        </div>
        {detailsOpen && showStatus && (
          <TurnDetails threadId={threadId} turnId={detailsTurn ?? null} />
        )}
        {handoff.panel}
        {sendError && (
          <div className="send-error" role="alert">
            <span>{sendError}</span>
            {writeBlocked && (
              <button
                type="button"
                className="secondary"
                disabled={busy || attachments.busy}
                onClick={onReconnect}
              >
                Проверить доступ
              </button>
            )}
          </div>
        )}
        {active && !queue.state.available && queue.state.message && (
          <div className="composer-error" role="status">
            {queue.state.message}
          </div>
        )}
        <MessageQueue key={`queue:${threadId}`} queue={queue} turnId={state.thread.activeTurnId} />
        {dictation.panel}
        {state.thread.historyMode === "saved" && (
          <p className="nav-empty" role="status">
            Серверный архив · Только чтение. Для продолжения создай новый чат в рабочем проекте.
          </p>
        )}
        <form
          className="composer"
          style={
            !threadId || state.thread.historyMode === "saved" ? { display: "none" } : undefined
          }
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes("Files")) e.preventDefault();
          }}
          onDrop={(e) => {
            e.preventDefault();
            if (!busy && !handoff.pending && !queue.busy)
              void attachments.add(e.dataTransfer.files);
          }}
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <ComposerOptions
            options={options}
            disabled={!threadId || state.loading || busy || active}
            effortDisabled={!threadId || (state.loading && !active) || busy}
          />
          <WorkResultHandoffs
            threadId={threadId}
            files={attachments.files}
            disabled={busy || handoff.pending || queue.busy || attachments.busy}
            onAttach={attachments.accept}
          />
          <AttachmentList
            files={attachments.files}
            disabled={busy || handoff.pending || queue.busy || attachments.busy}
            onRemove={(id) => void attachments.remove(id)}
          />
          {attachments.files.some((f) =>
            /\.(mp4|m4v|mov|webm|mkv|avi|mp3|m4a|wav|aac|ogg|opus|flac)$/i.test(f.name),
          ) && (
            <div className="composer-mode-hint">
              {[
                "Оригинал",
                mediaModel?.supportsImages &&
                  attachments.files.some((f) => /\.(mp4|m4v|mov|webm|mkv|avi)$/i.test(f.name)) &&
                  "до 6 кадров",
                mediaModel?.supportsAudio && "до 3 мин звука",
              ]
                .filter(Boolean)
                .join(" · ")}
            </div>
          )}
          {(attachments.error || attachments.busy) && (
            <div className="composer-error" role="status">
              {attachments.busy ? attachments.progress || "Загружаем вложение…" : attachments.error}
            </div>
          )}
          <div className="composer-input">
            <input
              ref={fileInput}
              className="file-input"
              type="file"
              multiple
              aria-label="Выбрать файлы или изображения"
              disabled={!threadId || busy || handoff.pending || queue.busy || attachments.busy}
              onChange={(e) => {
                if (e.target.files) void attachments.add(e.target.files);
                e.target.value = "";
              }}
            />
            <div className="composer-tools">
              <div className="composer-loading-slot">
                {(state.loading || options.loading || sending || queue.busy) && (
                  <div className="composer-loading" role="status" aria-label="Загрузка чата Codex">
                    <span className="spinner" aria-hidden="true" />
                  </div>
                )}
              </div>
              <button
                type="button"
                className="icon-button attach-button"
                aria-label="Добавить файлы или изображения"
                disabled={
                  !threadId ||
                  busy ||
                  handoff.pending ||
                  queue.busy ||
                  attachments.busy ||
                  attachments.files.length >= 8
                }
                onClick={() => fileInput.current?.click()}
              >
                <Icon name="plus" />
              </button>
              <AccessPicker
                options={options}
                disabled={
                  !threadId ||
                  state.loading ||
                  busy ||
                  (active && state.thread.activitySource === "external")
                }
              />
            </div>
            <AutoTextarea
              ref={composer}
              onPaste={(e) => {
                if (e.clipboardData.files.length) {
                  e.preventDefault();
                  if (!busy && !handoff.pending && !queue.busy)
                    void attachments.add(e.clipboardData.files);
                }
              }}
              rows={2}
              value={draft}
              onChange={(e) => saveDraft(e.target.value)}
              placeholder={threadId ? "Что нужно сделать?" : "Создай диалог, чтобы начать"}
              aria-label="Сообщение Codex"
              disabled={!threadId || handoff.pending}
              maxLength={32000}
              onKeyDown={composerShortcut}
            />
            <div className="composer-submit">
              {dictation.button}
              {active && !draft.trim() && !attachments.files.length ? (
                <button
                  type="button"
                  className="stop-button"
                  onClick={onStop}
                  disabled={busy || state.thread.activitySource === "external"}
                  aria-label="Остановить Codex"
                >
                  <Icon name="stop" />
                </button>
              ) : (
                <button
                  type="submit"
                  className="send-button"
                  disabled={
                    dictation.locked ||
                    !threadId ||
                    (!draft.trim() && !attachments.files.length) ||
                    busy ||
                    queue.busy ||
                    handoff.pending ||
                    (active && !external && !pendingRetry && !queue.state.available) ||
                    attachments.busy ||
                    (state.loading && !(active && queue.state.available)) ||
                    options.loading ||
                    options.saving ||
                    !options.selection ||
                    state.thread.status === "unknown"
                  }
                  aria-label={
                    active && !pendingRetry ? "Добавить в очередь" : "Отправить сообщение"
                  }
                >
                  <Icon name={active && !pendingRetry ? "plus" : "send"} />
                </button>
              )}
            </div>
          </div>
        </form>
      </section>
    </GitHubLinkContext.Provider>
  );
}
