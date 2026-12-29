import { useEffect, useRef, useState } from "react";
import { AutoTextarea } from "./AutoTextarea";
import { Icon } from "./icons";
import { type ClipboardClient, pasteRemoteText } from "./remoteClipboard";

export function RemotePaste({
  id,
  machineName,
  client,
  onClose,
  releaseKeys,
}: {
  id: string;
  machineName?: string;
  client: ClipboardClient;
  onClose: () => void;
  releaseKeys: () => void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const generation = useRef(0),
    transfer = useRef<AbortController | null>(null);
  const [text, setText] = useState(""),
    [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false),
    [error, setError] = useState("");
  const multiline = !busy && text.includes("\n");
  useEffect(() => {
    const cancel = () => {
      generation.current++;
      transfer.current?.abort();
      if (document.hidden) onClose();
    };
    document.addEventListener("visibilitychange", cancel);
    return () => {
      generation.current++;
      transfer.current?.abort();
      document.removeEventListener("visibilitychange", cancel);
    };
  }, [onClose]);
  const readClipboard = async () => {
    const target = field.current;
    if (!target) return;
    const request = ++generation.current,
      start = target.selectionStart,
      end = target.selectionEnd;
    setReading(true);
    setError("");
    try {
      const value = await navigator.clipboard.readText();
      if (request !== generation.current || !target.isConnected || document.hidden) return;
      target.setRangeText(value, start, end, "end");
      setText(target.value);
      target.focus({ preventScroll: true });
    } catch {
      if (request !== generation.current || !target.isConnected || document.hidden) return;
      setError("Вставь текст в поле через меню устройства или Ctrl+V.");
      target.focus({ preventScroll: true });
    } finally {
      if (request === generation.current) setReading(false);
    }
  };
  const send = async () => {
    if (transfer.current || !text) return;
    generation.current++;
    setReading(false);
    const controller = new AbortController();
    transfer.current = controller;
    setBusy(true);
    setError("");
    releaseKeys();
    try {
      await pasteRemoteText(client, text, controller.signal);
      if (!controller.signal.aborted) onClose();
    } catch (e) {
      if (!controller.signal.aborted)
        setError(e instanceof Error ? e.message : "Не удалось вставить текст.");
    } finally {
      transfer.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  return (
    <fieldset
      id={id}
      className="remote-card remote-control-panel remote-paste-panel"
      aria-label="Вставка текста"
    >
      <div className="remote-control-heading">
        <div>
          <strong>Вставить текст</strong>
          {machineName && <small title={machineName}>{machineName}</small>}
        </div>
        <button
          type="button"
          className="remote-fab"
          aria-label="Закрыть вставку текста"
          title={busy ? "Остановить вставку и закрыть" : "Закрыть вставку текста"}
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      <div className="remote-paste-content">
        <div className="remote-panel-body">
          <AutoTextarea
            ref={field}
            aria-label="Текст для удалённого компьютера"
            aria-describedby={multiline ? `${id}-hint ${id}-warning` : `${id}-hint`}
            placeholder="Введи или вставь текст"
            value={text}
            disabled={busy}
            spellCheck={false}
            autoComplete="off"
            onKeyDownCapture={(event) => event.stopPropagation()}
            onKeyUpCapture={(event) => event.stopPropagation()}
            onKeyPressCapture={(event) => event.stopPropagation()}
            onCompositionStartCapture={(event) => event.stopPropagation()}
            onCompositionEndCapture={(event) => event.stopPropagation()}
            onInputCapture={(event) => {
              // Guacamole listens on the pane before React's bubbling handlers.
              // Local paste preparation must never reach that remote keyboard.
              event.stopPropagation();
              generation.current++;
              setReading(false);
              setError("");
              setText(event.currentTarget.value);
            }}
            onChange={() => {}}
          />
          <p className="remote-hint" id={`${id}-hint`}>
            {busy
              ? "При остановке уже введённый текст останется на компьютере."
              : "Текст попадёт в активное поле на компьютере. Перенос строки — Enter, табуляция — Tab."}
          </p>
          {error && <p role="alert">{error}</p>}
        </div>
        <div className="remote-paste-actions">
          {multiline && <strong id={`${id}-warning`}>Enter может выполнить команду</strong>}
          {busy ? (
            <button type="button" onClick={onClose}>
              <Icon name="stop" size={17} />
              Остановить
            </button>
          ) : (
            <button
              type="button"
              disabled={reading}
              aria-label="Из буфера"
              aria-busy={reading}
              onClick={() => void readClipboard()}
            >
              {reading ? <span className="spinner" /> : <Icon name="paste" size={17} />}
              {reading ? "Читаем…" : "Из буфера"}
            </button>
          )}
          <button
            type="button"
            className="primary"
            aria-busy={busy}
            disabled={busy || !text}
            onClick={() => void send()}
          >
            {busy ? "Вставляем…" : "Вставить"}
          </button>
        </div>
      </div>
    </fieldset>
  );
}
