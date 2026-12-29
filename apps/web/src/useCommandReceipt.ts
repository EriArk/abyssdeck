import { useEffect, useRef, useState } from "react";
import { accountSessionStorage as storage } from "./accountStorage.ts";
import { ApiError, api, messageOf } from "./api";

type Receipt<T> = { state: "complete"; result: T } | { state: "pending" | "unknown" | "missing" };
const memory = new Map<string, string>();
function recall(key: string) {
  try {
    return storage.getItem(key) ?? memory.get(key);
  } catch {
    return memory.get(key);
  }
}
export const hasPendingReceipt = (key: string) => !!recall(key);
function save(key: string, id?: string) {
  if (id) memory.set(key, id);
  else memory.delete(key);
  try {
    if (id) storage.setItem(key, id);
    else storage.removeItem(key);
  } catch {}
}

// Mount per source. A pending command is reconciled by GET only, even after
// closing and reopening a dialog. No request payload or credentials are stored.
export function useCommandReceipt<T>(
  key: string,
  path: string,
  scope: Record<string, string>,
  validate: (result: T) => boolean,
) {
  const [operation, setOperation] = useState(() => recall(key));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reply, setReply] = useState<T>();
  const [pass, refresh] = useState(0);
  const alive = useRef(false),
    posting = useRef(false);
  const valid = useRef(validate);
  valid.current = validate;
  const query = new URLSearchParams(scope).toString();
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: manual status refresh
  useEffect(() => {
    if (!operation) return;
    const controller = new AbortController();
    setBusy(true);
    setError("");
    void api<Receipt<T>>(
      path + "/receipt?" + query + "&operation=" + encodeURIComponent(operation),
      { signal: controller.signal },
    )
      .then((row) => {
        if (controller.signal.aborted) return;
        if (row.state === "complete" && valid.current(row.result)) setReply(row.result);
        else
          setError(
            row.state === "pending"
              ? "Команда ещё выполняется."
              : "Результат пока не подтверждён. Автоматического повтора не будет.",
          );
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(messageOf(e));
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [path, operation, pass, query]);
  const clear = () => {
    save(key);
    setReply(undefined);
    setOperation(undefined);
    setError("");
  };
  const submit = async (body: unknown): Promise<T | undefined> => {
    if (posting.current || busy || operation) return;
    const previous = recall(key);
    if (previous) {
      setOperation(previous);
      return;
    }
    const id = crypto.randomUUID();
    posting.current = true;
    setBusy(true);
    setError("");
    save(key, id);
    try {
      const response = await api<T>(path, { method: "POST", key: id, body });
      if (!valid.current(response)) throw Error("Не удалось проверить результат команды.");
      if (!alive.current) return;
      clear();
      return response;
    } catch (e) {
      const refused =
        e instanceof ApiError &&
        e.status >= 400 &&
        e.status < 500 &&
        !["COMMAND_PENDING", "COMMAND_OUTCOME_UNKNOWN", "INVALID_RESPONSE"].includes(e.code);
      if (refused) save(key);
      if (alive.current) {
        if (!refused) setOperation(id);
        setError(messageOf(e));
      }
    } finally {
      posting.current = false;
      if (alive.current) setBusy(false);
    }
  };
  return {
    busy,
    error,
    reply,
    submit,
    clear,
    pending: !!operation,
    check: () => refresh((n) => n + 1),
  };
}
