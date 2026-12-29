import { useEffect } from "react";
import { readViewport } from "./viewport";

/** Publish one coherent visual-viewport sample. iOS updates innerHeight and the
 * visual viewport at different points in the keyboard animation. Mixing them
 * with Math.min can collapse the entire workspace to a transient layout height. */
export function useViewport() {
  useEffect(() => {
    let width = window.innerWidth;
    let tallest = window.visualViewport?.height ?? window.innerHeight;
    let keyboard = false;
    let frame = 0;
    let settleFrame = 0;
    let settle = 0;
    let resized = true;
    let lastGeometry = "";
    const update = () => {
      frame = 0;
      const { height, width: visibleWidth, top, left, fullHeight, unzoomed } = readViewport();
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
      // Re-anchor the document after the keyboard or rotation. WebKit can
      // retain an old touch origin even when the fixed surface looks correct.
      // Scrollable chat, editor and dialog contents are independent of this root.
      if (
        (resized && fullHeight && !keyboard) ||
        (keyboard && unzoomed && document.documentElement.scrollTop !== 0)
      ) {
        document.documentElement.scrollTop = 0;
      }
      resized = false;
      document.documentElement.style.setProperty("--app-height", `${height}px`);
      document.documentElement.style.setProperty("--app-top", `${top}px`);
      document.documentElement.dataset.keyboard = String(keyboard);
      // Dialogs measure CSS based on --app-height. A raw resize precedes this
      // animation frame and would capture the previous orientation's height.
      const geometry = [window.innerWidth, visibleWidth, height, top, left, keyboard].join("/");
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
          const bottom = Math.min(box.bottom, height + top);
          if (controls.bottom > bottom - 4) pane.scrollTop += controls.bottom - bottom + 4;
          else if (controls.top < box.top) pane.scrollTop += controls.top - box.top;
        }
      }
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    const measure = () => {
      resized = true;
      schedule();
    };
    const resize = () => {
      measure();
      // Start the final check after painting the new layout. On slow rotations
      // a timeout started at orientationchange can expire before that paint.
      cancelAnimationFrame(settleFrame);
      window.clearTimeout(settle);
      settleFrame = requestAnimationFrame(() => {
        settleFrame = requestAnimationFrame(() => {
          measure();
          settle = window.setTimeout(measure, 500);
        });
      });
    };
    update();
    window.visualViewport?.addEventListener("resize", resize);
    window.visualViewport?.addEventListener("scroll", resize);
    window.addEventListener("scroll", schedule);
    window.addEventListener("resize", resize);
    window.addEventListener("orientationchange", resize);
    window.screen.orientation?.addEventListener("change", resize);
    window.addEventListener("pageshow", resize);
    document.addEventListener("visibilitychange", resize);
    // A keyboard can open or close without a final visualViewport resize.
    document.addEventListener("focusin", resize);
    document.addEventListener("focusout", resize);
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(settleFrame);
      window.clearTimeout(settle);
      window.visualViewport?.removeEventListener("resize", resize);
      window.visualViewport?.removeEventListener("scroll", resize);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", resize);
      window.removeEventListener("orientationchange", resize);
      window.screen.orientation?.removeEventListener("change", resize);
      window.removeEventListener("pageshow", resize);
      document.removeEventListener("visibilitychange", resize);
      document.removeEventListener("focusin", resize);
      document.removeEventListener("focusout", resize);
    };
  }, []);
}
