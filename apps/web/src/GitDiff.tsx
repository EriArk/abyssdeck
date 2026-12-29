import { type CSSProperties, memo, useMemo, useRef, useState } from "react";
import { FileActionKey } from "./FileActionKey";
import { type Cell, diffPreview, maxDiffLines, type Row } from "./gitDiffModel";
import "./git-diff.css";

export { diffRows } from "./gitDiffModel";
export const GitDiff = memo(function GitDiff({
  text,
  paired = false,
  truncated = false,
}: {
  text: string;
  paired?: boolean;
  truncated?: boolean;
}) {
  const root = useRef<HTMLElement>(null);
  const [index, setIndex] = useState(0);
  const [showHeader, setShowHeader] = useState(false);
  const { rows, header, hunks, added, removed, digits, clipped } = useMemo(
    () => diffPreview(text, paired),
    [text, paired],
  );
  const jump = (i: number) => {
    const next = root.current?.querySelectorAll(".git-diff-hunk")[i];
    if (next) {
      setIndex(i);
      next.scrollIntoView({ block: "start" });
    }
  };

  return (
    <section
      ref={root}
      className="git-diff"
      data-paired={paired}
      aria-label="Сравнение файлов"
      style={{ "--git-digits": `${digits}ch` } as CSSProperties}
    >
      {(clipped || truncated) && (
        <p className="git-diff-limit">
          {clipped ? `Показаны первые ${maxDiffLines} строк.` : "Загружено начало diff — 256 КБ."}{" "}
          Счётчики учитывают только видимые строки.
          {clipped && " Копируется весь полученный diff."}
        </p>
      )}
      {!!hunks && (
        <div className="git-diff-summary">
          <span className="git-diff-counts">
            <strong title="Добавлено строк">+{added}</strong>
            <strong title="Удалено строк">−{removed}</strong>
          </span>
          {header && (
            <FileActionKey
              className="git-diff-header"
              icon="code"
              label="Заголовок diff"
              aria-expanded={showHeader}
              onClick={() => setShowHeader(!showHeader)}
            />
          )}
          {hunks > 1 && (
            <div className="git-hunk-controls">
              <FileActionKey
                icon="arrow-up"
                label="Предыдущий фрагмент"
                disabled={index === 0}
                onClick={() => jump(index - 1)}
              />
              <span aria-live="polite">
                {index + 1} / {hunks}
              </span>
              <FileActionKey
                icon="arrow-down"
                label="Следующий фрагмент"
                disabled={index === hunks - 1}
                onClick={() => jump(index + 1)}
              />
            </div>
          )}
        </div>
      )}
      {header && showHeader && <pre className="git-diff-meta">{header}</pre>}
      {paired && (
        <div className="git-diff-pair git-diff-labels">
          <span>До</span>
          <span>После</span>
        </div>
      )}
      <DiffLines rows={rows} paired={paired} />
    </section>
  );
});

// Keep the code mounted when jumping between hunks or toggling the raw header.
const DiffLines = memo(function DiffLines({
  rows,
  paired,
}: {
  rows: ReturnType<typeof diffPreview>["rows"];
  paired: boolean;
}) {
  const cell = (value: Cell | undefined, row?: Row) => (
    <div className={`git-diff-cell ${value?.kind ?? "empty"}`}>
      {row && (
        <span className="git-line-number" aria-hidden="true">
          {row.before?.line}
        </span>
      )}
      <span className="git-line-number" aria-hidden="true">
        {row ? row.after?.line : value?.line}
      </span>
      <span className="git-line-sign">
        {value?.kind === "added" ? "+" : value?.kind === "removed" ? "−" : " "}
      </span>
      <code>{value?.text ?? ""}</code>
    </div>
  );

  return rows.map((row) =>
    row.meta !== undefined ? (
      <pre className={row.hunk ? "git-diff-meta git-diff-hunk" : "git-diff-meta"} key={row.key}>
        {row.meta}
      </pre>
    ) : paired ? (
      <div className="git-diff-pair" key={row.key}>
        {cell(row.before)}
        {cell(row.after)}
      </div>
    ) : (
      <div key={row.key}>{cell(row.after ?? row.before, row)}</div>
    ),
  );
});
