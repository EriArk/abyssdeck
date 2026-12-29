import { useState } from "react";
import { createRoot } from "react-dom/client";
import type { NotebookRequest } from "../apps/web/src/Notebook";
import { applyCachedPersonalScale } from "../apps/web/src/PersonalScale";
import { ProjectCorePanel } from "../apps/web/src/ProjectCore";
import { ProjectOverviewModal } from "../apps/web/src/ProjectOverviewModal";
import { useViewport } from "../apps/web/src/useViewport";
import "../apps/web/src/window-dock.css";
import "../apps/web/src/fonts.css";
import "../apps/web/src/styles.css";
import "../apps/web/src/workspace.css";
import "../apps/web/src/themes.css";
import "../apps/web/src/compact.css";
import "../apps/web/src/materials.css";
import "../apps/web/src/tablet.css";
import "../apps/web/src/polymer.css";
import "../apps/web/src/accent-colors.css";
import "../apps/web/src/viewport-controls.css";
import "../apps/web/src/workspace-window.css";
import "../apps/web/src/theme-variants.css";
import "../apps/web/src/device-chassis.css";
import "../apps/web/src/workspace-panels.css";
import "../apps/web/src/navigation-surface.css";
import "../apps/web/src/chat-surface.css";

function Fixture() {
  useViewport();
  const [client, setClient] = useState<"codex" | "gpt" | null>(null);
  const [core, setCore] = useState<NotebookRequest | null>(null);
  const report = (value: unknown) => {
    document.documentElement.dataset.action = JSON.stringify(value);
  };
  return (
    <>
      <textarea aria-label="Исходный черновик" />
      <button type="button" onClick={() => setClient("codex")}>
        Codex
      </button>
      <button type="button" onClick={() => setClient("gpt")}>
        GPT
      </button>
      {client && (
        <ProjectOverviewModal
          scope={{ client, projectId: "atlas", name: document.title }}
          onClose={() => setClient(null)}
          onTarget={report}
          onNotebook={(request) => (request.mode === "core" ? setCore(request) : report(request))}
          {...(client === "codex"
            ? {
                onFiles: () => report("files"),
                onGit: () => report("git"),
                onNew: () => report("new"),
                onMachines: () => report("machines"),
                onRemote: () => report("remote"),
                onResults: () => report("results"),
                onProjectGpt: () => report("discuss"),
              }
            : { cachedThreads: [] })}
        />
      )}
      {core && <ProjectCorePanel request={core} onClose={() => setCore(null)} />}
    </>
  );
}

const root = document.getElementById("root");
if (!root) throw Error("Missing overview fixture root");
applyCachedPersonalScale();
createRoot(root).render(<Fixture />);
