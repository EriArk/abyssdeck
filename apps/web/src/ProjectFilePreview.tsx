import { useEffect, useState } from "react";
import { workspaceUrl } from "./accountStorage.ts";
import { messageOf } from "./api";
import { FilePreview } from "./FilePreview";
import { previewKind } from "./filePreviewRegistry";
import { Icon } from "./icons";

// Preview only small files automatically. Explicit Open retains the full download flow.
const limit = 2 * 1024 * 1024;
export function ProjectFilePreview({
  projectId,
  path,
  size: listedSize,
  modifiedAt,
  visible,
  toolbarTarget,
}: {
  projectId: string;
  path: string;
  size?: number;
  modifiedAt?: number;
  visible: boolean;
  toolbarTarget?: HTMLElement | null;
}) {
  // The parent keys this panel by exact selection and explicit refresh. A
  // background directory event alone may not replace its mounted document.
  const [snapshot, setSnapshot] = useState({ size: listedSize, modifiedAt });
  const size = snapshot.size;
  useEffect(() => {
    if (size === undefined && listedSize !== undefined)
      setSnapshot({ size: listedSize, modifiedAt });
  }, [listedSize, modifiedAt, size]);
  const changed =
    listedSize !== undefined && (size !== listedSize || snapshot.modifiedAt !== modifiedAt);
  const [file, setFile] = useState<File | null>(null),
    [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const explicit = ["technical", "pdf", "html", "audio", "video", "package"].includes(
    previewKind({ name: path, type: "", size: size ?? 0 }),
  );
  useEffect(() => {
    setFile(null);
    setUrl("");
    setError("");
    if (!visible || !path || snapshot.size === undefined || snapshot.size > limit || explicit)
      return;
    const controller = new AbortController();
    let objectUrl = "";
    void (async () => {
      const response = await fetch(
        workspaceUrl(
          `/api/projects/${encodeURIComponent(projectId)}/files/content?path=${encodeURIComponent(path)}`,
        ),
        {
          credentials: "same-origin",
          redirect: "error",
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]),
        },
      );
      if (!response.ok || !response.body)
        throw Error("Не удалось прочитать файл. Открой его повторно.");
      const reader = response.body.getReader(),
        chunks: Uint8Array<ArrayBuffer>[] = [];
      let bytes = 0;
      try {
        while (true) {
          const item = await reader.read();
          if (item.done) break;
          bytes += item.value.length;
          if (bytes > limit) throw Error("Файл вырос. Используй «Открыть файл» для просмотра.");
          chunks.push(item.value);
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
      if (controller.signal.aborted) return;
      const next = new File(chunks, path.split("/").at(-1) || "Файл", {
        type: "application/octet-stream",
      });
      objectUrl = URL.createObjectURL(next);
      setFile(next);
      setUrl(objectUrl);
    })().catch((e) => {
      if (!controller.signal.aborted) setError(messageOf(e));
    });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [projectId, path, snapshot, visible, explicit]);
  return (
    <aside className="inspector-preview" aria-label="Содержимое файла">
      <header>
        <Icon name="file" />
        <strong>{path || "Просмотр файла"}</strong>
      </header>
      {changed && (file || error) && (
        <button
          type="button"
          className="secondary refresh-file-snapshot"
          onClick={() => setSnapshot({ size: listedSize, modifiedAt })}
        >
          <Icon name="refresh" size={16} /> Файл изменён · Обновить просмотр
        </button>
      )}
      {!path ? (
        <p className="inspector-empty">Выбери файл в списке слева</p>
      ) : error ? (
        <p role="status">{error}</p>
      ) : size === undefined || size > limit || explicit ? (
        <p>Для этого файла используй «Открыть файл» рядом с его именем.</p>
      ) : file ? (
        <FilePreview
          key={url}
          file={file}
          objectUrl={url}
          source={`/api/projects/${encodeURIComponent(projectId)}/files/content?path=${encodeURIComponent(path)}`}
          toolbarTarget={toolbarTarget}
        />
      ) : (
        <p role="status">
          <span className="spinner" /> Читаю файл…
        </p>
      )}
    </aside>
  );
}
