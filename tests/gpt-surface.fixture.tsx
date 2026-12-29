import { createRoot } from "react-dom/client";
import { applyCachedPersonalScale, hydratePersonalScale } from "../apps/web/src/PersonalScale";
import { applyTheme } from "../apps/web/src/theme";
import { useViewport } from "../apps/web/src/useViewport";
import "../apps/web/src/compactChat.css";
import "../apps/web/src/fonts.css";
import "../apps/web/src/styles.css";
import "../apps/web/src/workspace.css";
import "../apps/web/src/themes.css";
import "../apps/web/src/compact.css";
import "../apps/web/src/queue.css";
import "../apps/web/src/messageImages.css";
import "../apps/web/src/motion.css";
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
import { GptWorkspace } from "../apps/web/src/GptWorkspace";

function Fixture() {
  useViewport();
  return (
    <GptWorkspace
      settings={false}
      overlayOpen={false}
      onNotificationHandled={() => {}}
      onSettings={() => {}}
      onRemote={() => {}}
      onCodex={() => {}}
      onNotebook={(request) => {
        document.documentElement.dataset.capture = JSON.stringify(request.capture?.target);
      }}
    />
  );
}

const root = document.getElementById("root");
if (!root) throw Error("Missing GPT fixture root");
applyTheme("crt-green");
applyCachedPersonalScale();
window.addEventListener("fixture-scale", (event) => {
  if (event instanceof CustomEvent) hydratePersonalScale(event.detail);
});
createRoot(root).render(<Fixture />);
