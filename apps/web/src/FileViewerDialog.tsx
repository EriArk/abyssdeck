import { type ReactNode, useCallback, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FileLaunch } from "./FileLaunch";
import { CompactFileActions, FileWorkspaceContext } from "./fileWorkspaceContext";
import { Icon } from "./icons";
import { PanelDivider } from "./PanelDivider";
import { useWorkspaceDialog } from "./useWorkspaceDialog";
import { ViewerEditButton } from "./ViewerEditButton";
import { HelpButton } from "./WorkspaceHelp";
import { useWindowDismiss } from "./windowMotion";
import "./file-viewer.css";
import "./workspace-window.css";

const sizeNumber = new Intl.NumberFormat("ru", { maximumFractionDigits: 2 });

function sizeLabel(bytes: number) {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 ** 2) return `${sizeNumber.format(bytes / 1024)} КБ`;
  return `${sizeNumber.format(bytes / 1024 ** 2)} МБ`;
}

/** Presentation only. An artifact title or a path containing "version=index" isn't a Git ref. */
function sourceLabel(source: string) {
  const query = source.match(/^\/api\/projects\/[a-zA-Z0-9_-]+\/files\/content\?([^#]+)$/)?.[1];
  if (!query) return "Сохранённый файл";
  return new URLSearchParams(query).get("version") === "index" ? "Индекс Git" : "Рабочая копия";
}

/** One mounted workspace for the original, format tools and optional in-place editor. */
export function FileViewerDialog({
  name,
  file,
  source,
  onClose,
  children,
  actions,
  draft = false,
  editProvided = false,
  navigation,
  editLabel,
  description,
}: {
  name: string;
  file?: File | null;
  source?: string;
  onClose: () => void;
  children: ReactNode;
  actions?: ReactNode;
  draft?: boolean;
  editProvided?: boolean;
  navigation?: ReactNode;
  editLabel?: string;
  description?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const propertiesId = useId();
  const propertiesButton = useRef<HTMLButtonElement>(null);
  const propertiesPane = useRef<HTMLElement>(null);
  const [properties, setProperties] = useState(false),
    [expanded, setExpanded] = useState(false),
    [editing, setEditing] = useState(false),
    [contentStatus, setContentStatus] = useState(""),
    [editorHost, setEditorHost] = useState<HTMLDivElement | null>(null);
  const closeGuard = useRef<((complete: () => void) => void) | null>(null);
  // Reveal the editor and its close decisions without collapsing a docked side panel.
  const uncoverContent = useCallback(() => {
    if (propertiesPane.current && getComputedStyle(propertiesPane.current).position === "absolute")
      setProperties(false);
  }, []);
  const workspace = useMemo(
    () => ({
      editorHost,
      setEditing(value: boolean) {
        if (value) uncoverContent();
        setEditing(value);
      },
      setContentStatus,
      closeGuard,
    }),
    [editorHost, uncoverContent],
  );
  useWorkspaceDialog(dialog, true, "file-viewer");
  const dismiss = useWindowDismiss(dialog);
  const close = () => {
    if (closeGuard.current) {
      uncoverContent();
      closeGuard.current(() => dismiss(onClose));
    } else dismiss(onClose);
  };
  const format = (file?.name || name).match(/[^./\\]\.([a-z0-9]{1,10})$/i)?.[1]?.toUpperCase();
  const origin = source && sourceLabel(source);
  const size = file && sizeLabel(file.size);
  const context = description ?? (draft ? "Предпросмотр черновика" : origin || "Просмотр файла");
  const metadata = [format, size].filter(Boolean).join(" · ");
  const details = metadata ? `${metadata} · ${context}` : context;
  return createPortal(
    <FileWorkspaceContext.Provider value={workspace}>
      <CompactFileActions.Provider value={false}>
        <dialog
          ref={dialog}
          className="file-viewer-dialog"
          data-help-context="files"
          data-expanded={expanded}
          aria-label="Просмотр файла"
          tabIndex={-1}
          onCancel={(event) => {
            event.preventDefault();
            event.stopPropagation();
            close();
          }}
        >
          <header className="file-viewer-heading">
            <span className="file-viewer-mark" aria-hidden="true">
              <Icon name="file" size={21} />
            </span>
            <div className="file-viewer-title">
              <strong title={name} dir="auto">
                {name}
              </strong>
              <small title={details}>
                {metadata}
                <span
                  className={metadata && !draft && !description ? "file-viewer-origin" : undefined}
                >
                  {metadata && " · "}
                  {context}
                </span>
              </small>
            </div>
            <div className="file-viewer-window-controls">
              <HelpButton topic="files" />
              <button
                ref={propertiesButton}
                type="button"
                className="icon-button"
                aria-label="Свойства файла"
                title="Свойства файла"
                aria-pressed={properties}
                aria-expanded={properties}
                aria-controls={properties ? propertiesId : undefined}
                onClick={() => setProperties(!properties)}
              >
                <Icon name="panel-right" />
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label={expanded ? "Восстановить окно" : "Развернуть окно"}
                title={expanded ? "Восстановить окно" : "Развернуть окно"}
                onClick={() => setExpanded(!expanded)}
              >
                <Icon name={expanded ? "minimize" : "expand"} />
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label="Закрыть просмотр"
                title="Закрыть просмотр"
                onClick={close}
              >
                <Icon name="close" />
              </button>
            </div>
          </header>
          <div className="file-workspace-rail">
            {navigation}
            <fieldset className="file-viewer-actions" aria-label="Действия с файлом">
              <CompactFileActions.Provider value={true}>
                {!draft && !editProvided && (
                  <ViewerEditButton name={name} source={source} file={file} label={editLabel} />
                )}
                {!draft && <FileLaunch name={name} source={source} />}
                {actions}
              </CompactFileActions.Provider>
            </fieldset>
          </div>
          <div className="file-viewer-body" data-properties={properties}>
            {properties && (
              <PanelDivider
                target=".file-viewer-properties"
                peer=".file-viewer-content"
                storageKey="viewer-properties"
                label="Ширина свойств файла"
                min={180}
                max={420}
                trailing
              />
            )}
            <section
              className="file-viewer-content"
              aria-label="Содержимое файла"
              onFocusCapture={(event) => {
                // Focus inside a nested viewer's portal belongs to that viewer.
                if (event.currentTarget.contains(event.target)) uncoverContent();
              }}
            >
              <div className="file-viewer-original" hidden={editing}>
                {children}
              </div>
              <div className="file-viewer-editor" ref={setEditorHost} hidden={!editing} />
            </section>
            {properties && (
              <aside
                ref={propertiesPane}
                id={propertiesId}
                className="file-viewer-properties"
                aria-label="Свойства"
              >
                <div className="file-properties-heading">
                  <strong>Свойства</strong>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Скрыть свойства"
                    title="Скрыть свойства"
                    onClick={() => {
                      setProperties(false);
                      propertiesButton.current?.focus({ preventScroll: true });
                    }}
                  >
                    <Icon name="close" size={18} />
                  </button>
                </div>
                <dl>
                  <dt>Имя</dt>
                  <dd dir="auto">{name}</dd>
                  {description && (
                    <>
                      <dt>Описание</dt>
                      <dd>{description}</dd>
                    </>
                  )}
                  <dt>Формат</dt>
                  <dd>{format || "Файл"}</dd>
                  {size && (
                    <>
                      <dt>Размер</dt>
                      <dd>{size}</dd>
                    </>
                  )}
                  {origin && (
                    <>
                      <dt>Источник</dt>
                      <dd>{origin}</dd>
                    </>
                  )}
                </dl>
              </aside>
            )}
          </div>
          {(contentStatus || draft) && (
            <footer className="file-viewer-footer">
              {contentStatus || "Без сохранения в проект"}
            </footer>
          )}
        </dialog>
      </CompactFileActions.Provider>
    </FileWorkspaceContext.Provider>,
    document.body,
  );
}
