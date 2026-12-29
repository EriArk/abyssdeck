import { useEffect } from "react";

/** Publish one coherent visual-viewport sample. iOS updates innerHeight and the
 * visual viewport at different points in the keyboard animation. Mixing them
 * with Math.min can collapse the entire workspace to a transient layout height. */
export function useViewport() {
  useEffect(() => {
    let width = window.innerWidth;
    let tallest = window.visualViewport?.height ?? window.innerHeight;
    let keyboard = false;
    let frame = 0;
    let lastGeometry = "";
    const update = () => {
      const viewport = window.visualViewport;
      const height = viewport ? viewport.height : window.innerHeight;
      // A hidden/restoring WebKit page may temporarily have no viewport.
      // Keep the last usable sample until the browser publishes a real one.
      if (!Number.isFinite(height) || height <= 0) return;
      if (Math.abs(window.innerWidth - width) > 80) {
        width = window.innerWidth;
        tallest = height;
      } else tallest = Math.max(tallest, height);
      const editing = document.activeElement?.matches(
        "textarea, input:not([type=checkbox]):not([type=radio]), [contenteditable=true]",
      );
      keyboard =
        window.innerHeight - height > 150 || (tallest - height > 150 && (!!editing || keyboard));
      const top = viewport?.offsetTop ?? 0;
      document.documentElement.style.setProperty("--app-height", `${height}px`);
      document.documentElement.style.setProperty(
        "--app-top",
        `${Number.isFinite(top) ? Math.max(0, top) : 0}px`,
      );
      document.documentElement.dataset.keyboard = String(keyboard);
      // Dialogs measure CSS based on --app-height. A raw resize precedes this
      // animation frame and would capture the previous orientation's height.
      const geometry = [
        window.innerWidth,
        viewport?.width,
        height,
        top,
        viewport?.offsetLeft,
        keyboard,
      ].join("/");
      if (lastGeometry !== geometry) {
        lastGeometry = geometry;
        window.dispatchEvent(new Event("workspace-viewport"));
      }
      const available = height <= 300 ? "tiny" : height <= 540 ? "short" : "normal";
      if (document.documentElement.dataset.chatHeight !== available) {
        document.documentElement.dataset.chatHeight = available;
        window.dispatchEvent(new Event("workspace-chat-height"));
      }
      // With a landscape keyboard the chat frame can be shorter than its
      // controls. Keep the active input row in that frame without scrolling
      // the conversation, the document, other editors or the remote desktop.
      if (keyboard && document.activeElement?.matches("textarea")) {
        const row = document.activeElement.closest(".composer-input, .gpt-input-row");
        const pane = row?.closest<HTMLElement>(".chat-pane, .gpt-chat");
        if (row && pane && pane.scrollHeight > pane.clientHeight) {
          const box = pane.getBoundingClientRect();
          const controls = row.getBoundingClientRect();
          const bottom = Math.min(box.bottom, height + Math.max(0, top));
          if (controls.bottom > bottom - 4) pane.scrollTop += controls.bottom - bottom + 4;
          else if (controls.top < box.top) pane.scrollTop += controls.top - box.top;
        }
      }
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    };
    update();
    window.visualViewport?.addEventListener("resize", schedule);
    window.visualViewport?.addEventListener("scroll", schedule);
    window.addEventListener("resize", schedule);
    window.addEventListener("pageshow", schedule);
    document.addEventListener("visibilitychange", schedule);
    document.addEventListener("focusin", schedule);
    document.addEventListener("focusout", schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.visualViewport?.removeEventListener("resize", schedule);
      window.visualViewport?.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("pageshow", schedule);
      document.removeEventListener("visibilitychange", schedule);
      document.removeEventListener("focusin", schedule);
      document.removeEventListener("focusout", schedule);
    };
  }, []);
}
