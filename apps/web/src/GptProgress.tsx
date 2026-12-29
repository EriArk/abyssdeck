import type { GptFile, GptProgress as Progress } from "@codex-web/shared";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { GptMessageText } from "./GptMessageText";
import { Icon } from "./icons";

const actionIcons = {
  search: "search",
  review: "file",
  code: "terminal",
  image: "image",
  tool: "activity",
};
export function GptSteps({
  items,
  files,
  onFile,
}: {
  items: Progress[];
  files?: GptFile[];
  onFile?: (file: GptFile, stepId: string) => void;
}) {
  return items.length ? (
    <ol className="gpt-public-steps">
      {items.map((item) => (
        <li key={item.id}>
          <Icon name={item.activity ? actionIcons[item.activity] : "chat"} size={17} />
          <div className="gpt-step-body">
            <GptMessageText
              value={item.text}
              rich
              richReferences={item.richReferences}
              citationFiles={files ?? item.files}
              onArtifact={
                onFile
                  ? (source) => {
                      const file = (files ?? item.files)?.find((f) => f.url === source);
                      if (file) onFile(file, item.id);
                    }
                  : undefined
              }
              complete={item.state === "completed"}
            />
            {item.incomplete && <small className="muted"> · Ответ не завершён</small>}
          </div>
        </li>
      ))}
    </ol>
  ) : (
    <p className="muted">Для этого запроса нет публичных промежуточных сообщений.</p>
  );
}

export function GptProgress({
  items,
  running = false,
  label,
  onStop,
  live,
  files,
  onFile,
}: {
  files?: GptFile[];
  onFile?: (file: GptFile, stepId: string) => void;
  items: Progress[];
  running?: boolean;
  label?: string;
  onStop?: () => void;
  live?: Progress[];
}) {
  const [open, setOpen] = useState(false);
  const progressId = useId();
  const labelId = `${progressId}-label`;
  const details = useRef<HTMLElement>(null);
  const following = useRef(true);
  const visible = live?.length
    ? [...new Map([...items, ...live].map((item) => [item.id, item])).values()]
    : items;
  const latest = [...visible].reverse().find((item) => item.activity);
  const text = running ? (latest?.text ?? label ?? "GPT работает") : "Этапы ответа";
  // biome-ignore lint/correctness/useExhaustiveDependencies: Follow rendered public output unless the reader scrolled away.
  useLayoutEffect(() => {
    if (details.current && following.current)
      details.current.scrollTop = details.current.scrollHeight;
  }, [text, items, live, open]);
  useEffect(() => {
    if (!running) setOpen(false);
  }, [running]);
  return (
    <section className="gpt-progress-panel">
      <div className="gpt-progress">
        <button
          type="button"
          className="gpt-progress-toggle"
          aria-expanded={open}
          aria-controls={open ? progressId : undefined}
          aria-describedby={running ? labelId : undefined}
          aria-label={running ? "Ход ответа GPT" : "Этапы ответа"}
          title={text}
          onClick={() => {
            following.current = true;
            setOpen((value) => !value);
          }}
        >
          {running ? <span className="spinner" /> : <Icon name="check" size={16} />}
          {latest?.activity && <Icon name={actionIcons[latest.activity]} size={17} />}
          <span id={labelId}>{text}</span>
          <Icon name="chevron" size={16} />
        </button>
        {onStop && (
          <button
            type="button"
            className="icon-button"
            aria-label="Остановить GPT"
            title="Остановить GPT"
            onClick={onStop}
          >
            <Icon name="stop" />
          </button>
        )}
      </div>
      {open && (
        <section
          id={progressId}
          ref={details}
          className="gpt-progress-details"
          aria-label="Этапы GPT"
          onScroll={(event) => {
            const node = event.currentTarget;
            following.current = node.scrollHeight - node.scrollTop - node.clientHeight < 24;
          }}
        >
          {visible.length ? (
            <GptSteps items={visible} files={files} onFile={onFile} />
          ) : (
            <p>{label ?? "GPT работает"}</p>
          )}
        </section>
      )}
    </section>
  );
}
