import type {
  DeliveryOperation,
  ProjectGit as GitState,
  ProjectDiff,
  ProjectRepository,
  ReviewTarget,
} from "@codex-web/shared";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { AutoTextarea } from "./AutoTextarea";
import { accountLocalStorage as localStorage } from "./accountStorage.ts";
import { api, messageOf } from "./api";
import { CopyButton } from "./CopyButton";
import { FileActionKey } from "./FileActionKey";
import { GitDiff } from "./GitDiff";
import { GitHubFilesButton } from "./GitHubFiles";
import { Icon } from "./icons";
import { PanelDivider } from "./PanelDivider";
import { openProjectDelivery } from "./ProjectDeliveryHost";
import { ProjectRepositoryView } from "./ProjectRepositoryView";
import { GitReview } from "./ThreadActions";
import { useWorkspaceDialog } from "./useWorkspaceDialog";
import { useWindowDismiss } from "./windowMotion";
import "./project-git.css";

type Section = "changes" | "history" | "branches" | "releases" | "info";
type Change = GitState["changes"][number];
const statusNames: Record<string, string> = {
  M: "Изменён",
  A: "Добавлен",
  D: "Удалён",
  R: "Переименован",
  C: "Скопирован",
  T: "Сменился тип",
  U: "Конфликт",
  "?": "Не отслеживается",
};

function isConflict({ index, working }: Change) {
  return ["DD", "AU", "UD", "UA", "DU", "AA", "UU"].includes(index + working);
}

function shortStatus(change: Change) {
  if (isConflict(change)) return "Конфликт";
  const code = change.index.trim() || change.working.trim();
  return statusNames[code] ?? code;
}

function describeChange(change: Change) {
  const { index, working } = change;
  if (index === "?") return "Не отслеживается";
  if (isConflict(change)) return "Конфликт";
  if (working === index) return `${shortStatus(change)} · индекс и рабочая копия`;
  return [
    index.trim() && `Индекс — ${statusNames[index]?.toLowerCase() ?? index}`,
    working.trim() && `Рабочая копия — ${statusNames[working]?.toLowerCase() ?? working}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

function initialSelection(change?: Change) {
  return {
    path: change?.path ?? "",
    staged: !!change && !change.working.trim() && !!change.index.trim() && change.index !== "?",
  };
}

function pathParts(path: string) {
  const parts = path.split("/").filter(Boolean);
  const name = parts.pop();
  return { name, directory: parts.join("/") || "Корень" };
}

function Empty({
  title,
  hint,
  icon = "repository",
}: {
  title: string;
  hint?: string;
  icon?: string;
}) {
  return (
    <div className="git-empty">
      <Icon name={icon} size={23} />
      <strong>{title}</strong>
      {hint && <span>{hint}</span>}
    </div>
  );
}

type Draft = { message: string; paths: string[]; updatedAt?: number; completedOperation?: string };
function load(key: string): Draft {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "null");
    if (
      typeof v?.message === "string" &&
      Array.isArray(v.paths) &&
      v.paths.every((p: unknown) => typeof p === "string")
    )
      return v;
  } catch {}
  return { message: "", paths: [] };
}
export function ProjectGit({
  projectId,
  projectName,
  reviewThread,
  onBack,
  onOpenFiles,
}: {
  projectId: string;
  projectName: string;
  reviewThread?: { id: string; title: string; blocked: boolean };
  onBack: () => void;
  onOpenFiles: (path: string) => void;
}) {
  const [review, setReview] = useState<{ threadId: string; target: ReviewTarget }>();
  useEffect(() => {
    setReview((previous) => (previous?.threadId === reviewThread?.id ? previous : undefined));
  }, [reviewThread?.id]);
  const dialog = useRef<HTMLDialogElement>(null);
  useWorkspaceDialog(dialog, true, "project-git");
  const dismiss = useWindowDismiss(dialog);
  const [section, setSection] = useState<Section>("changes"),
    [revision, setRevision] = useState(0);
  const [git, setGit] = useState<GitState | null>(null),
    [repository, setRepository] = useState<ProjectRepository | null>(null);
  const [busy, setBusy] = useState(true),
    [error, setError] = useState(""),
    [repositoryError, setRepositoryError] = useState("");
  const [{ path: selected, staged }, setSelection] = useState(() => initialSelection()),
    [commit, setCommit] = useState(""),
    [branch, setBranch] = useState("");
  const [phoneDetail, setPhoneDetail] = useState(false),
    [paired, setPaired] = useState(false);
  const [filter, setFilter] = useState<string | null>(null);
  const [writing, setWriting] = useState(true);
  const entries = useRef<HTMLDivElement>(null);
  const draftKey = `git-workspace-draft:${projectId}`;
  const [draft, setDraft] = useState(() => load(draftKey));
  const base = `/projects/${encodeURIComponent(projectId)}`;
  const persist = (next: Draft) => {
    next = { ...next, updatedAt: Date.now() };
    setDraft(next);
    try {
      localStorage.setItem(draftKey, JSON.stringify(next));
    } catch {}
  };
  useEffect(() => {
    const complete = (e: Event) => {
      const detail = (e as CustomEvent<{ projectId: string; operation: DeliveryOperation }>).detail;
      if (detail.projectId !== projectId) return;
      setRevision((v) => v + 1);
      const op = detail.operation;
      if (op.kind === "commit" && op.state === "completed")
        setDraft((old) => {
          if (old.completedOperation === op.id) return old;
          const stale = (old.updatedAt ?? 0) > op.updatedAt;
          const next = {
            ...old,
            completedOperation: op.id,
            message: !stale && old.message === op.input.message ? "" : old.message,
            paths: stale ? old.paths : old.paths.filter((p) => !op.input.paths.includes(p)),
          };
          try {
            localStorage.setItem(draftKey, JSON.stringify(next));
          } catch {}
          return next;
        });
    };
    window.addEventListener("project-delivery-completed", complete);
    return () => window.removeEventListener("project-delivery-completed", complete);
  }, [projectId, draftKey]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: explicit refresh re-reads the exact project.
  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    setError("");
    setRepositoryError("");
    void api<GitState>(`${base}/git`, { signal: controller.signal })
      .then((value) => {
        if (controller.signal.aborted) return;
        setGit(value);
        setSelection((old) =>
          value.changes.some((c) => c.path === old.path) ? old : initialSelection(value.changes[0]),
        );
        setCommit((old) =>
          value.commits.some((c) => c.id === old) ? old : (value.commits[0]?.id ?? ""),
        );
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(messageOf(e));
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    void api<ProjectRepository>(`${base}/git/repository`, { signal: controller.signal })
      .then((value) => {
        if (!controller.signal.aborted) {
          setRepository(value);
          setBranch((old) =>
            value.branches.some((b) => b.name === old)
              ? old
              : (value.branches.find((b) => b.current)?.name ?? value.branches[0]?.name ?? ""),
          );
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setRepositoryError(messageOf(e));
      });
    return () => controller.abort();
  }, [base, revision]);
  const change = git?.changes.find((c) => c.path === selected),
    currentCommit = git?.commits.find((c) => c.id === commit);
  const currentBranch = repository?.branches.find((b) => b.name === branch);
  const available = new Set(git?.changes.filter((c) => !c.path.endsWith("/")).map((c) => c.path));
  const paths = draft.paths.filter((path) => available.has(path));
  const checked = new Set(paths);
  const commitChoice = (path: string, detail = false) => (
    <label
      className={detail ? "git-check git-detail-check" : "git-check"}
      title={path.endsWith("/") ? "Папка" : "Включить файл в коммит"}
    >
      <input
        type="checkbox"
        aria-label={`Включить ${path} в коммит`}
        checked={checked.has(path)}
        disabled={!available.has(path)}
        onChange={(e) =>
          persist({
            ...draft,
            paths: e.target.checked
              ? [...new Set([...draft.paths, path])]
              : draft.paths.filter((p) => p !== path),
          })
        }
      />
      {detail && "В коммит"}
    </label>
  );
  const query = filter?.trim().toLowerCase();
  const changes = (git?.changes ?? []).filter(
    (c) =>
      !query ||
      c.path.toLowerCase().includes(query) ||
      c.previousPath?.toLowerCase().includes(query),
  );
  const position = changes.findIndex((c) => c.path === selected);
  const selectChange = (c: Change) => {
    setSelection(initialSelection(c));
    setPhoneDetail(true);
  };
  const stepChange = (offset: number) => {
    const next = changes[position + offset];
    if (!next) return;
    selectChange(next);
    entries.current
      ?.querySelectorAll(".git-entry")
      [position + offset]?.scrollIntoView({ block: "nearest" });
  };
  const returnToList = () => {
    setPhoneDetail(false);
    requestAnimationFrame(() => {
      const selected = entries.current?.querySelector<HTMLButtonElement>(
        '.git-entry > button[aria-pressed="true"]',
      );
      selected?.focus({ preventScroll: true });
      selected?.scrollIntoView({ block: "nearest" });
    });
  };
  const activePath = pathParts(selected);
  const branchName = git?.detached ? "Отдельный коммит" : git?.branch || "Без ветки";
  const repositoryName = repository?.remote
    ? `${repository.remote.owner}/${repository.remote.repo}`
    : repository?.name;
  const clean = !git?.dirty && !git?.hiddenCount;
  const openSection = (value: Section) => {
    setSection(value);
    setPhoneDetail(false);
    if (value !== section) setFilter(null);
  };
  const launch = (kind: "commit" | "push") =>
    openProjectDelivery({
      projectId,
      projectName,
      launch: { id: crypto.randomUUID(), kind, paths, message: draft.message },
    });
  return (
    <dialog
      ref={dialog}
      tabIndex={-1}
      className="project-files notebook-dialog workspace-window project-tool-window project-git-window"
      data-tool="git"
      data-window-source={projectId}
      aria-label="Git проекта"
      onCancel={(e) => {
        e.preventDefault();
        dismiss(onBack);
      }}
    >
      <header className="inspector-heading notebook-heading">
        <Icon name="repository" />
        <div>
          <strong>Git</strong>
          <small title={projectName}>{projectName}</small>
        </div>
        <FileActionKey label="Файлы репозитория" icon="folder" onClick={() => onOpenFiles("")} />
        <FileActionKey
          label="О репозитории"
          icon="help"
          disabled={!git?.repository}
          aria-pressed={section === "info"}
          onClick={() => openSection("info")}
        />
        <FileActionKey
          label="Обновить Git"
          icon="refresh"
          disabled={busy}
          onClick={() => setRevision((v) => v + 1)}
        />
        <FileActionKey label="Закрыть Git" icon="close" onClick={() => dismiss(onBack)} />
      </header>
      <div className="git-source-bar">
        {git?.repository && (
          <button
            type="button"
            className="git-branch"
            onClick={() => openSection("branches")}
            title={`Ветки · ${branchName}${git.upstream ? ` → ${git.upstream}` : ""}`}
            aria-label={
              git.upstream
                ? `${branchName} → ${git.upstream} · впереди ${git.ahead ?? "—"}, позади ${git.behind ?? "—"}`
                : branchName
            }
          >
            <Icon name="branch" size={18} />
            <span>
              <strong>{branchName}</strong>
              <small>{git.upstream || "Без upstream"}</small>
            </span>
            {git.upstream && (
              <span className="git-distance" title="Впереди / позади upstream">
                <span>↑ {git.ahead ?? "—"}</span>
                <span>↓ {git.behind ?? "—"}</span>
              </span>
            )}
            <Icon name="chevron" size={16} />
          </button>
        )}
        <div className="git-actions">
          {reviewThread && git?.repository && (
            <button
              type="button"
              className="secondary"
              aria-label="Проверка кода"
              title="Проверка кода в Codex"
              disabled={busy}
              onClick={() =>
                setReview({
                  threadId: reviewThread.id,
                  target:
                    section === "history" && currentCommit
                      ? { type: "commit", sha: currentCommit.id }
                      : section === "branches" && currentBranch
                        ? { type: "baseBranch", branch: currentBranch.name }
                        : { type: "uncommittedChanges" },
                })
              }
            >
              <Icon name="search" size={17} />
              Ревью
            </button>
          )}
          {git?.repository && (
            <button
              type="button"
              className="secondary"
              aria-label="Отправить коммиты"
              title="Отправить коммиты"
              disabled={!git.branch || busy}
              onClick={() => launch("push")}
            >
              <Icon name="upload" size={17} />
              Push
            </button>
          )}
          <button
            type="button"
            className="secondary"
            onClick={() => openProjectDelivery({ projectId, projectName })}
          >
            <Icon name="package" size={17} />
            Доставка
          </button>
        </div>
      </div>
      {git?.repository && (
        <nav className="git-section-tabs" aria-label="Информация Git">
          {(
            [
              ["changes", "Изменения"],
              ["history", "История"],
              ["branches", "Ветки"],
              ["releases", "Релизы"],
            ] as const
          ).map(([id, label]) => (
            <button
              type="button"
              key={id}
              aria-pressed={section === id}
              onClick={() => openSection(id)}
            >
              <span>{label}</span>
              {id === "changes" && !!git?.changes.length && <small>{git.changes.length}</small>}
            </button>
          ))}
        </nav>
      )}
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      {!git && busy && (
        <p className="git-information" role="status">
          <span className="spinner" /> Читаю Git…
        </p>
      )}
      {git && !git.repository && (
        <div className="git-information">
          <Empty title="В этой папке нет Git-репозитория" hint="Файлы проекта доступны без Git." />
          <FileActionKey
            label="Файлы проекта"
            compact={false}
            icon="folder"
            onClick={() => onOpenFiles("")}
          />
        </div>
      )}
      {git?.repository &&
        (["changes", "history", "branches"].includes(section) ? (
          <div className="git-workspace" data-detail={phoneDetail}>
            <aside className="git-side">
              <header className="git-list-heading">
                {section === "changes" && filter !== null ? (
                  <>
                    <input
                      type="search"
                      aria-label="Поиск по пути файла"
                      placeholder="Имя или путь"
                      value={filter}
                      autoFocus
                      onChange={(e) => setFilter(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          e.preventDefault();
                          e.stopPropagation();
                          setFilter(null);
                        }
                      }}
                    />
                    <small>
                      {changes.length}/{git.changes.length}
                    </small>
                    <FileActionKey
                      label="Закрыть поиск по пути"
                      icon="close"
                      onClick={() => setFilter(null)}
                    />
                  </>
                ) : (
                  <>
                    <strong>
                      {section === "changes"
                        ? "Рабочая копия"
                        : section === "history"
                          ? "Коммиты"
                          : "Ветки"}
                    </strong>
                    <small>
                      {section === "changes"
                        ? git.changes.length
                        : section === "history"
                          ? git.commits.length
                          : repository?.branches.length}
                    </small>
                    {section === "changes" && !!git.changes.length && (
                      <FileActionKey
                        label="Найти файл"
                        icon="search"
                        onClick={() => setFilter("")}
                      />
                    )}
                  </>
                )}
              </header>
              <div className="git-entries" key={section} ref={entries}>
                {section === "changes" &&
                  changes.map((c) => {
                    const { name, directory } = pathParts(c.path);
                    const status = describeChange(c);
                    return (
                      <div key={c.path} className="git-entry" data-selected={c.path === selected}>
                        {commitChoice(c.path)}
                        <button
                          type="button"
                          aria-pressed={c.path === selected}
                          title={c.path}
                          aria-label={`${c.path} · ${status}`}
                          onClick={() => selectChange(c)}
                        >
                          <span>
                            <strong>
                              {name}
                              {c.path.endsWith("/") && "/"}
                            </strong>
                            <small>{c.path.includes("/") ? directory : shortStatus(c)}</small>
                          </span>
                          <code
                            className="git-status-code"
                            title={status}
                            data-conflict={isConflict(c)}
                          >
                            <span data-code={c.index}>{c.index.trim() || "·"}</span>
                            <span data-code={c.working}>{c.working.trim() || "·"}</span>
                          </code>
                        </button>
                      </div>
                    );
                  })}
                {section === "changes" && !!git.changes.length && !!query && !changes.length && (
                  <Empty
                    icon="search"
                    title="Совпадений нет"
                    hint="Попробуй часть имени или пути."
                  />
                )}
                {section === "changes" && !git.changes.length && (
                  <Empty
                    icon={clean ? "check" : "file"}
                    title={clean ? "Нет изменений" : "Нет доступных изменений"}
                  />
                )}
                {section === "changes" && !!git.hiddenCount && (
                  <p className="muted">Скрыто служебных путей — {git.hiddenCount}</p>
                )}
                {section === "history" &&
                  git.commits.map((c) => (
                    <div className="git-entry" data-selected={c.id === commit} key={c.id}>
                      <button
                        type="button"
                        aria-pressed={c.id === commit}
                        title={c.subject}
                        onClick={() => {
                          setCommit(c.id);
                          setPhoneDetail(true);
                        }}
                      >
                        <span>
                          <strong>{c.subject}</strong>
                          <small>
                            {c.id} · {new Date(c.date).toLocaleDateString("ru")}
                            {c.author && ` · ${c.author}`}
                          </small>
                        </span>
                      </button>
                    </div>
                  ))}
                {section === "history" && !git.commits.length && (
                  <Empty icon="history" title="Коммитов пока нет" />
                )}
                {section === "branches" &&
                  repository?.branches.map((b) => (
                    <div className="git-entry" data-selected={b.name === branch} key={b.name}>
                      <button
                        type="button"
                        aria-pressed={b.name === branch}
                        title={b.name}
                        onClick={() => {
                          setBranch(b.name);
                          setPhoneDetail(true);
                        }}
                      >
                        <span>
                          <strong>{b.name}</strong>
                          <small>{b.current ? "Текущая ветка" : b.upstream || "Локальная"}</small>
                        </span>
                        {b.current && <Icon name="check" size={16} />}
                      </button>
                    </div>
                  ))}
                {section === "branches" && repositoryError && <p role="alert">{repositoryError}</p>}
                {section === "branches" && !repository && !repositoryError && (
                  <p role="status">Читаю ветки…</p>
                )}
                {section === "branches" &&
                  repository &&
                  !repositoryError &&
                  !repository.branches.length && <Empty icon="branch" title="Веток пока нет" />}
              </div>
              <div className="git-commit-form" hidden={section !== "changes"}>
                <button
                  className="git-commit-toggle"
                  type="button"
                  aria-expanded={writing}
                  onClick={() => setWriting(!writing)}
                >
                  <Icon name="chevron" size={16} />
                  <strong>Коммит</strong>
                  <small>
                    Выбрано {paths.length} из {available.size}
                  </small>
                </button>
                <div hidden={!writing} className="git-commit-input">
                  <AutoTextarea
                    aria-label="Описание коммита"
                    placeholder="Описание коммита"
                    value={draft.message}
                    maxLength={2000}
                    onChange={(e) => persist({ ...draft, message: e.target.value })}
                  />
                  {query && changes.filter((c) => checked.has(c.path)).length < paths.length && (
                    <small>В коммит войдут и отмеченные файлы вне поиска.</small>
                  )}
                  <button
                    type="button"
                    className="primary"
                    disabled={!paths.length || !draft.message.trim() || !git.branch || busy}
                    onClick={() => launch("commit")}
                  >
                    <Icon name="check" size={16} />
                    Проверить коммит
                  </button>
                </div>
              </div>
            </aside>
            <PanelDivider
              target=".git-side"
              peer=".git-detail"
              storageKey="git-file-list"
              variable="--git-list-width"
              label="Ширина списка Git"
              min={190}
              max={460}
              peerMin={300}
            />
            <article className="git-detail">
              <header className="git-detail-heading">
                <FileActionKey
                  label="К списку Git"
                  icon="back"
                  className="git-phone-back"
                  onClick={returnToList}
                />
                <div>
                  <strong
                    title={
                      section === "changes"
                        ? selected
                        : section === "history"
                          ? currentCommit?.subject
                          : branch
                    }
                  >
                    {section === "changes"
                      ? activePath.name || "Рабочая копия"
                      : section === "history"
                        ? (currentCommit?.subject ?? "История")
                        : branch || "Ветки"}
                  </strong>
                  <small>
                    {section === "changes"
                      ? selected && activePath.directory
                      : section === "history"
                        ? currentCommit?.id
                        : currentBranch?.upstream}
                  </small>
                </div>
                {section === "changes" && position >= 0 && changes.length > 1 && (
                  <div className="git-file-step">
                    <FileActionKey
                      label="Предыдущий файл"
                      icon="back"
                      disabled={!position}
                      onClick={() => stepChange(-1)}
                    />
                    <small>
                      {position + 1}/{changes.length}
                    </small>
                    <FileActionKey
                      label="Следующий файл"
                      icon="chevron"
                      disabled={position === changes.length - 1}
                      onClick={() => stepChange(1)}
                    />
                  </div>
                )}
                {section === "changes" && selected && (
                  <FileActionKey
                    label="Открыть в Файлах"
                    icon="folder"
                    onClick={() => onOpenFiles(selected)}
                  />
                )}
              </header>
              <div
                className="git-detail-scroll"
                key={section === "changes" ? selected : section === "history" ? commit : branch}
              >
                {section === "changes" && change && !selected.endsWith("/") && (
                  <ChangeDiff
                    key={JSON.stringify([base, selected, staged, revision])}
                    base={base}
                    change={change}
                    staged={staged}
                    paired={paired}
                    onStaged={(value) => setSelection({ path: selected, staged: value })}
                    onPair={() => setPaired((v) => !v)}
                    choice={commitChoice(selected, true)}
                  />
                )}
                {section === "changes" && selected.endsWith("/") && (
                  <Empty
                    icon="folder"
                    title="Папка"
                    hint="Открой папку в Файлах, чтобы посмотреть содержимое."
                  />
                )}
                {section === "changes" && !selected && (
                  <Empty
                    icon={clean ? "check" : "file"}
                    title={clean ? "Рабочая копия без изменений" : "Нет доступных файлов"}
                    hint={clean ? "Новые изменения появятся здесь после обновления." : undefined}
                  />
                )}
                {section === "history" && !currentCommit && (
                  <Empty
                    icon="history"
                    title="История пуста"
                    hint="Здесь появятся последние коммиты проекта."
                  />
                )}
                {section === "branches" && !currentBranch && repository && !repositoryError && (
                  <Empty icon="branch" title="Нет локальных веток для просмотра" />
                )}
                {section === "history" && currentCommit && (
                  <div className="git-commit-detail">
                    <h2>{currentCommit.subject}</h2>
                    <div className="git-commit-id">
                      <code>{currentCommit.id}</code>
                      <CopyButton text={currentCommit.id} label="Копировать коммит" />
                    </div>
                    <p>{currentCommit.author}</p>
                    <time dateTime={currentCommit.date}>
                      {new Date(currentCommit.date).toLocaleString("ru")}
                    </time>
                    {repository?.remote && (
                      <p>
                        <a
                          href={`${repository.remote.url}/commit/${currentCommit.id}`}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Изменения коммита на GitHub <Icon name="external" size={15} />
                        </a>
                      </p>
                    )}
                  </div>
                )}
                {section === "branches" && currentBranch && (
                  <div className="git-commit-detail">
                    <h2>{currentBranch.name}</h2>
                    <p>
                      {currentBranch.current ? "Текущая ветка рабочей копии" : "Локальная ветка"}
                    </p>
                    <p>
                      {currentBranch.upstream
                        ? `Upstream · ${currentBranch.upstream}`
                        : "Upstream не задан"}
                    </p>
                    {!!repository?.tags.length && (
                      <details>
                        <summary>Теги · {repository.tags.length}</summary>
                        {repository.tags.map((t) => (
                          <p key={t.name}>
                            <strong>{t.name}</strong>
                            <small>{t.subject}</small>
                          </p>
                        ))}
                      </details>
                    )}
                  </div>
                )}
              </div>
            </article>
          </div>
        ) : (
          <div className="git-information">
            {section === "info" && (
              <>
                <div className="git-repository-context">
                  <Icon name="repository" />
                  <div>
                    <strong>{repositoryName || projectName}</strong>
                    {repositoryName && repositoryName !== projectName && (
                      <small>{projectName}</small>
                    )}
                    <small>
                      {branchName}
                      {git.upstream && ` → ${git.upstream}`}
                    </small>
                    {repository?.subdirectory && <small>{repository.subdirectory}</small>}
                  </div>
                </div>
                <div className="git-information-actions">
                  <FileActionKey
                    compact={false}
                    label="Файлы рабочей копии"
                    icon="folder"
                    onClick={() => onOpenFiles("")}
                  />
                  <GitHubFilesButton projectId={projectId} projectName={projectName} />
                </div>
              </>
            )}
            <ProjectRepositoryView
              compact
              visible
              projectId={projectId}
              projectName={projectName}
              git={git}
              revision={revision}
              section={section === "releases" ? "releases" : "overview"}
              onSection={() => {}}
              changes={null}
            />
          </div>
        ))}
      {reviewThread && review?.threadId === reviewThread.id && (
        <GitReview
          key={reviewThread.id}
          projectId={projectId}
          threadId={reviewThread.id}
          title={reviewThread.title}
          blocked={reviewThread.blocked}
          review={review.target}
          onClose={() => setReview(undefined)}
        />
      )}
    </dialog>
  );
}

// Keyed by project, exact path, source and refresh so stale content cannot be
// displayed or copied under a new selection, even before effect cleanup.
function ChangeDiff({
  base,
  change,
  staged,
  paired,
  onStaged,
  onPair,
  choice,
}: {
  base: string;
  change: Change;
  staged: boolean;
  paired: boolean;
  onStaged: (value: boolean) => void;
  onPair: () => void;
  choice: ReactNode;
}) {
  const [diff, setDiff] = useState<ProjectDiff | null>(null);
  const [error, setError] = useState("");
  const { path, previousPath } = change;
  useEffect(() => {
    const controller = new AbortController();
    void api<ProjectDiff>(
      `${base}/git/diff?path=${encodeURIComponent(path)}&staged=${staged ? 1 : 0}`,
      { signal: controller.signal },
    )
      .then((value) => {
        if (controller.signal.aborted) return;
        if (value.path !== path || value.staged !== staged) {
          setError("Ответ не соответствует выбранному файлу или источнику. Обнови Git.");
          return;
        }
        setDiff(value);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(messageOf(e));
      });
    return () => controller.abort();
  }, [base, path, staged]);
  return (
    <>
      <div className="git-diff-tools">
        <div className="git-diff-source">
          <button
            type="button"
            aria-pressed={!staged}
            title="Рабочая копия относительно индекса"
            onClick={() => onStaged(false)}
          >
            Рабочая копия
          </button>
          <button
            type="button"
            aria-pressed={staged}
            title="Индекс относительно HEAD"
            onClick={() => onStaged(true)}
          >
            Индекс
          </button>
        </div>
        <FileActionKey
          label={paired ? "Разница одним списком" : "Разница рядом"}
          icon={paired ? "list" : "panel-right"}
          aria-pressed={paired}
          onClick={onPair}
        />
        {diff && <CopyButton text={diff.text} label="Копировать diff" />}
      </div>
      <div className="git-path-status">
        <details>
          <summary title="Показать полный путь">{describeChange(change)}</summary>
          <span className="git-path">{path}</span>
        </details>
        {choice}
        {previousPath && <span className="git-path">Прежнее имя — {previousPath}</span>}
      </div>
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      {!diff && !error && (
        <p role="status">
          <span className="spinner" /> Загружаю изменения…
        </p>
      )}
      {diff &&
        (diff.text ? (
          <GitDiff text={diff.text} paired={paired} truncated={diff.truncated} />
        ) : (
          <Empty
            icon="file"
            title={
              staged
                ? "Нет текстовых изменений в индексе"
                : "Нет текстовых изменений в рабочей копии"
            }
            hint={
              change.index === "?"
                ? "Git ещё не отслеживает файл. Открой его в Файлах."
                : staged && change.working.trim()
                  ? "Проверь вкладку «Рабочая копия»."
                  : !staged && change.index.trim()
                    ? "Проверь вкладку «Индекс»."
                    : undefined
            }
          />
        ))}
    </>
  );
}
