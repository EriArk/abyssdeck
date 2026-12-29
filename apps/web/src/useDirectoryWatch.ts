import type { ProjectDirectory } from "@codex-web/shared";
import { type RefObject, useEffect, useRef } from "react";
import { ApiError, api } from "./api";

type WatchProps = {
  dialog: RefObject<HTMLDialogElement | null>;
  base: string;
  enabled: boolean;
  listing: string;
  directory: ProjectDirectory | null;
  apply: (data: ProjectDirectory) => void;
};

/** A directory refresh must not trigger a second preview read, reset a draft,
 * steal scroll/focus or invalidate a pending save. It replaces only this list. */
export function useDirectoryWatch({
  dialog,
  base,
  enabled,
  listing,
  directory,
  apply,
}: WatchProps) {
  const watch = directory?.watch;
  const path = directory?.path;
  const latest = useRef(directory);
  latest.current = directory;
  useEffect(() => {
    const element = dialog.current;
    if (!enabled || !element || !watch || path === undefined) return;
    let session: AbortController | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let resume = false;
    let ending = false;
    let attempts = 0;
    const visible = () =>
      !ending &&
      element.open &&
      element.dataset.windowMinimized !== "true" &&
      document.visibilityState === "visible";
    const close = () => {
      if (retry) clearTimeout(retry);
      retry = undefined;
      if (session) {
        resume = true;
        session.abort();
        session = undefined;
      }
    };
    const connect = () => {
      if (!visible()) {
        close();
        return;
      }
      if (session || retry) return;
      const controller = new AbortController();
      const { signal } = controller;
      session = controller;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let refreshing = false,
        dirty = false,
        unsupported = false;
      const refresh = async () => {
        timer = undefined;
        if (signal.aborted || !visible()) return;
        if (refreshing) {
          dirty = true;
          return;
        }
        refreshing = true;
        try {
          const data = await api<ProjectDirectory>(listing, { signal });
          if (signal.aborted || !visible()) return;
          if (data.watch !== watch || data.path !== path) {
            close();
            return;
          }
          apply(data);
        } catch {
          // Keep the mounted list and any editors. Manual refresh reports errors.
        } finally {
          refreshing = false;
          if (dirty && !signal.aborted) {
            dirty = false;
            timer ??= setTimeout(refresh, 350);
          }
        }
      };
      const invalidate = () => {
        timer ??= setTimeout(refresh, 125);
      };
      const onRecord = (value: unknown) => {
        if (signal.aborted || !visible() || !value || typeof value !== "object") return;
        const row = value as {
          ready?: boolean;
          changed?: boolean;
          modifiedAtMs?: number | null;
          available?: boolean;
        };
        if (row.available === false) {
          unsupported = true;
          return;
        }
        if (row.ready) {
          attempts = 0;
          if (
            resume ||
            (row.modifiedAtMs !== null && row.modifiedAtMs !== latest.current?.modifiedAtMs)
          )
            invalidate();
          resume = false;
        }
        if (row.changed) invalidate();
      };
      signal.addEventListener(
        "abort",
        () => {
          if (timer) clearTimeout(timer);
        },
        { once: true },
      );
      void api<void>(base + "/files/watch?" + new URLSearchParams({ path, watch }), {
        onRecord,
        signal,
        timeoutMs: 86400000,
      })
        .catch((e) => {
          if (e instanceof ApiError && [400, 401, 403, 404, 409].includes(e.status))
            unsupported = true;
        })
        .finally(() => {
          if (signal.aborted) return;
          close();
          if (unsupported || !visible() || attempts >= 4) return;
          retry = setTimeout(
            () => {
              retry = undefined;
              connect();
            },
            1000 * 2 ** attempts++,
          );
        });
    };
    const observer = new MutationObserver(connect);
    observer.observe(element, {
      attributes: true,
      attributeFilter: ["open", "data-window-minimized"],
    });
    document.addEventListener("visibilitychange", connect);
    window.addEventListener("pagehide", close);
    window.addEventListener("pageshow", connect);
    window.addEventListener("online", connect);
    const end = () => {
      ending = true;
      close();
    };
    window.addEventListener("private-session-ended", end);
    connect();
    return () => {
      end();
      observer.disconnect();
      document.removeEventListener("visibilitychange", connect);
      window.removeEventListener("pagehide", close);
      window.removeEventListener("pageshow", connect);
      window.removeEventListener("online", connect);
      window.removeEventListener("private-session-ended", end);
    };
  }, [apply, dialog, base, path, watch, listing, enabled]);
}
