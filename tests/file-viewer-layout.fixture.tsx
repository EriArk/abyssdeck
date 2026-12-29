import { useState } from "react";
import { createRoot } from "react-dom/client";
import { DownloadLink } from "../apps/web/src/DownloadLink";
import { FileViewerDialog } from "../apps/web/src/FileViewerDialog";
import { ResultFilePreview } from "../apps/web/src/ResultFilePreview";
import { useViewport } from "../apps/web/src/useViewport";
import { WindowDock } from "../apps/web/src/WindowDock";
import "../apps/web/src/fonts.css";
import "../apps/web/src/styles.css";
import "../apps/web/src/themes.css";
import "../apps/web/src/compact.css";
import "../apps/web/src/materials.css";
import "../apps/web/src/polymer.css";
import "../apps/web/src/accent-colors.css";
import "../apps/web/src/viewport-controls.css";
import "../apps/web/src/theme-variants.css";
import "../apps/web/src/device-chassis.css";
import "../apps/web/src/workspace-panels.css";
import "../apps/web/src/personal-scale.css";
import "../apps/web/src/navigation-surface.css";
import "../apps/web/src/chat-surface.css";

const name = "Итоговая_версия_плана_выставки_на_набережной_с_правками_куратора_12_декабря.md";
const entry = new File(["Пример"], "README", { type: "text/plain" });

function Fixture() {
  useViewport();
  const [index, setIndex] = useState(127);
  const [open, setOpen] = useState(false);
  const [archive, setArchive] = useState(false);
  const [nested, setNested] = useState(false);
  return (
    <>
      <input aria-label="Черновик" />
      <button type="button" onClick={() => setOpen(true)}>
        Открыть
      </button>
      <WindowDock />
      {open && (
        <ResultFilePreview
          result={{
            id: String(index),
            title: name,
            threadId: "thread",
            turnId: String(index),
            type: "file",
            createdAt: "2026-12-12",
            payload: { url: `/api/artifacts/viewer-${index}`, mime: "text/markdown" },
          }}
          navigation={{
            index,
            count: 256,
            previous: () => setIndex(index - 1),
            next: () => setIndex(index + 1),
          }}
          onSource={() => setOpen(false)}
          onClose={() => setOpen(false)}
        />
      )}
      <button type="button" onClick={() => setArchive(true)}>
        Открыть архив
      </button>
      {archive && (
        <FileViewerDialog name="Планы.zip" onClose={() => setArchive(false)}>
          <button type="button" onClick={() => setNested(true)}>
            Вложенный файл
          </button>
          {nested && (
            <FileViewerDialog
              name={entry.name}
              file={entry}
              description={"Материалы проекта ".repeat(20)}
              onClose={() => setNested(false)}
              actions={
                <DownloadLink preparedFile={entry} directDownload>
                  Скачать
                </DownloadLink>
              }
            >
              <p>Пример</p>
            </FileViewerDialog>
          )}
        </FileViewerDialog>
      )}
    </>
  );
}

const root = document.getElementById("root");
if (!root) throw Error("Missing fixture root");
createRoot(root).render(<Fixture />);
