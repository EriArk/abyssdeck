import type { FileRequest, FileSnapshot } from "@codex-web/shared";
import { useEffect, useRef, useState } from "react";
import { accountLocalStorage as storage } from "./accountStorage";
import { ApiError, api, messageOf } from "./api";
import { CopyButton } from "./CopyButton";
import { FileActionKey } from "./FileActionKey";
import { Icon } from "./icons";
import { useWorkspaceDialog } from "./useWorkspaceDialog";
import "./project-file-actions.css";

const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const parent = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));

export function FileManagerActions({
  projectId,
  projectName,
  capability,
  checkout,
  folder,
  request,
  onTransfer,
  onConsume,
  onDone,
}: {
  projectId: string;
  projectName: string;
  capability: string;
  checkout: string;
  folder: string;
  request: string;
  onTransfer: (op: "copy" | "move", path: string) => void;
  onConsume: () => void;
  onDone: (path?: string, edit?: boolean) => void;
}) {
  const [mode, setMode] = useState<"menu" | "create" | "mkdir" | "move" | "delete" | null>(null),
    [source, setSource] = useState<FileSnapshot | null>(null),
    [name, setName] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null),
    nameField = useRef<HTMLInputElement>(null),
    pending = useRef<FileRequest | null>(null);
  const active = useRef(true),
    writing = useRef(false);
  const [recovery, setRecovery] = useState(false);
  const storageKey = `file-operation:${projectId}:${checkout}`;
  useEffect(() => {
    active.current = true;
    try {
      pending.current = JSON.parse(storage.getItem(storageKey) ?? "null");
      setRecovery(!!pending.current);
    } catch {}
    return () => {
      active.current = false;
    };
  }, [storageKey]);
  useWorkspaceDialog(dialog, !!mode);
  useEffect(() => {
    const input = nameField.current;
    if (!input || !dialog.current?.open) return;
    input.focus();
    const extension = input.value.lastIndexOf(".");
    input.setSelectionRange(
      0,
      mode === "move" && source?.kind === "file" && extension > 0 ? extension : input.value.length,
    );
  }, [mode, source?.kind]);
  const url = `/projects/${encodeURIComponent(projectId)}/file-tools`;
  const join = (parent: string, value: string) => (parent ? `${parent}/${value}` : value);
  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    setMode("menu");
    setSource(null);
    setError("");
    void api<FileSnapshot>(`${url}?op=stat&path=${encodeURIComponent(request)}`, {
      signal: controller.signal,
    })
      .then((value) => {
        if (controller.signal.aborted) return;
        if (value.path !== request || (checkout && value.checkout !== checkout)) {
          setError("Рабочая копия изменилась. Открой файлы заново.");
          return;
        }
        setSource(value);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(messageOf(e));
      });
    return () => controller.abort();
  }, [request, url, checkout]);
  const close = () => {
    if (!busy) {
      setMode(null);
      onConsume();
    }
  };
  const back = () => {
    if (mode === "move" || mode === "delete") {
      setError("");
      setMode("menu");
    } else close();
  };
  const execute = async (body: Omit<FileRequest, "id">) => {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    setError("");
    try {
      if (!pending.current) pending.current = { ...body, id: crypto.randomUUID() };
      const operation = pending.current;
      storage.setItem(storageKey, JSON.stringify(operation));
      const result = await api<FileSnapshot>(url, {
        method: "POST",
        body: { ...operation, capability },
      });
      pending.current = null;
      storage.removeItem(storageKey);
      if (!active.current) return;
      setRecovery(false);
      setMode(null);
      onConsume();
      onDone(
        operation.op === "delete" || result.kind === "directory" ? undefined : result.path,
        operation.op === "create",
      );
    } catch (e) {
      if (
        e instanceof ApiError &&
        e.status >= 400 &&
        e.status < 500 &&
        !["FILE_UNKNOWN", "FILE_LOCKED", "FILE_SCOPE_CHANGED"].includes(e.code)
      ) {
        pending.current = null;
        storage.removeItem(storageKey);
      }
      if (active.current) {
        setRecovery(!!pending.current);
        setError(messageOf(e));
      }
    } finally {
      writing.current = false;
      if (active.current) setBusy(false);
    }
  };
  const creating = mode === "create" || mode === "mkdir";
  const subject = recovery ? pending.current?.path : creating ? "" : request;
  const location = subject ? parent(subject) : folder;
  const invalidName =
    name.trim() === "." || name.trim() === ".."
      ? "Укажи другое имя."
      : /[/\\]/.test(name)
        ? "Введи имя без пути."
        : "";
  const title = recovery
    ? "Проверка операции"
    : mode === "create"
      ? "Новый файл"
      : mode === "mkdir"
        ? "Новая папка"
        : mode === "move"
          ? "Переименование"
          : mode === "delete"
            ? "Подтверждение удаления"
            : source?.kind === "directory"
              ? "Действия с папкой"
              : "Действия с файлом";
  return (
    <>
      {recovery && (
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() => pending.current && void execute(pending.current)}
        >
          Проверить файловую операцию
        </button>
      )}
      <FileActionKey
        type="button"
        icon="file-plus"
        label="Новый файл"
        disabled={busy || recovery}
        onClick={() => {
          setName("");
          setError("");
          setMode("create");
        }}
      />
      <FileActionKey
        type="button"
        icon="folder-plus"
        label="Новая папка"
        disabled={busy || recovery}
        onClick={() => {
          setName("");
          setError("");
          setMode("mkdir");
        }}
      />
      {!mode && error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      <dialog
        ref={dialog}
        tabIndex={-1}
        className="workspace-window file-action-dialog"
        aria-label="Действия с файлами"
        onCancel={(e) => {
          e.preventDefault();
          e.stopPropagation();
          close();
        }}
      >
        <header className="panel-heading">
          <div>
            <strong>{title}</strong>
            <small title={projectName}>{projectName}</small>
          </div>
          <button
            type="button"
            className="icon-button"
            disabled={busy}
            aria-label="Закрыть действия с файлом"
            onClick={close}
          >
            <Icon name="close" />
          </button>
        </header>
        <div className="project-file-action-body">
          <div className="project-file-location">
            <Icon
              name={
                subject && source?.path === subject && source.kind === "file" ? "file" : "folder"
              }
            />
            <div>
              {subject && <strong dir="auto">{leaf(subject)}</strong>}
              <span dir="auto">{location || "Корень проекта"}</span>
            </div>
            <CopyButton text={subject || location} label="Копировать путь" />
          </div>
          {recovery && (
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => pending.current && void execute(pending.current)}
            >
              Проверить файловую операцию
            </button>
          )}
          {mode === "menu" && source && !recovery && (
            <div className="file-action-menu">
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  onTransfer("copy", source.path);
                  close();
                }}
              >
                <Icon name="copy" size={18} />
                Копировать
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  onTransfer("move", source.path);
                  close();
                }}
              >
                <Icon name="scissors" size={18} />
                Вырезать
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setName(leaf(source.path));
                  setMode("move");
                }}
              >
                <Icon name="edit" size={18} />
                Переименовать
              </button>
              <button type="button" className="danger" onClick={() => setMode("delete")}>
                <Icon name="trash" size={18} />
                Удалить
              </button>
            </div>
          )}
          {mode === "menu" && !source && !error && !recovery && (
            <p role="status">
              <span className="spinner" /> Открываю…
            </p>
          )}
          {mode === "delete" && source && !recovery && (
            <>
              <p>
                Удалить «<bdi>{source.path}</bdi>»
                {source.kind === "directory" ? " и всё содержимое папки" : ""}?
              </p>
              <div className="project-file-confirm">
                <button type="button" className="secondary" disabled={busy} onClick={back}>
                  Отмена
                </button>
                <button
                  type="button"
                  className="danger"
                  disabled={busy}
                  onClick={() =>
                    void execute({
                      op: "delete",
                      path: source.path,
                      fingerprint: source.fingerprint,
                    })
                  }
                >
                  Удалить
                </button>
              </div>
            </>
          )}
          {!recovery && (creating || mode === "move") && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!name.trim() || invalidName) return;
                if (mode === "move" && source)
                  void execute({
                    op: "move",
                    path: source.path,
                    fingerprint: source.fingerprint,
                    target: join(parent(source.path), name.trim()),
                  });
                else if (mode === "create" || mode === "mkdir")
                  void execute({
                    op: mode,
                    path: join(folder, name.trim()),
                    ...(mode === "create" ? { text: "" } : {}),
                  });
              }}
            >
              <label>
                {mode === "move" ? "Новое имя" : "Имя"}
                <input
                  ref={nameField}
                  autoComplete="off"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  aria-label="Имя файла или папки"
                  aria-invalid={!!invalidName}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  disabled={busy}
                />
              </label>
              {invalidName && <p role="alert">{invalidName}</p>}
              <div className="project-file-confirm">
                <button type="button" className="secondary" onClick={back} disabled={busy}>
                  Отмена
                </button>
                <button
                  type="submit"
                  className="primary"
                  disabled={
                    busy ||
                    !name.trim() ||
                    !!invalidName ||
                    (mode === "move" && name.trim() === leaf(request))
                  }
                >
                  {mode === "move" ? "Переименовать" : "Создать"}
                </button>
              </div>
            </form>
          )}
          {error && (
            <p className="notice" role="alert">
              {error}
            </p>
          )}
        </div>
      </dialog>
    </>
  );
}
