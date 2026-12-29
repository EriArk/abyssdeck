import type { ProjectDirectory } from "@codex-web/shared";
import { Icon } from "./icons";
import { maxFolderSearch } from "./useProjectFileNavigation";

export function ProjectFileListFooter({
  directory,
  offset,
  search,
  filter,
  busy,
  onClear,
  onPage,
}: {
  directory: ProjectDirectory | null;
  offset: number;
  search: string;
  filter: string;
  busy: boolean;
  onClear: () => void;
  onPage: (next: number) => void;
}) {
  const start = directory?.offset ?? offset;
  const count = directory?.entries.length ?? 0;
  const next = directory?.nextOffset;
  const paged = start > 0 || next != null;
  const total = directory?.total;
  const summary =
    paged && count
      ? `${start + 1}–${start + count}${total === undefined ? "" : ` из ${total}`}`
      : `${total === undefined ? "На странице" : filter ? "Найдено" : "Всего"} · ${total ?? count}`;
  const tooLong = search.length > maxFolderSearch;
  return (
    <>
      {directory?.truncated && (
        <p className="project-file-limit">
          Проверены первые 5000 элементов. Другую папку можно открыть по пути.
        </p>
      )}
      <div className="project-file-summary" data-paged={paged}>
        <output title={filter ? `Поиск «${filter}» в текущей папке` : "Поиск в папке — /"}>
          {tooLong ? `До ${maxFolderSearch} символов` : directory ? summary : ""}
        </output>
        {(filter || search) && (
          <button
            type="button"
            className="project-file-clear"
            aria-label="Очистить поиск"
            onClick={onClear}
          >
            <Icon name="close" size={16} />
            <span>Сбросить</span>
          </button>
        )}
        {paged && (
          <div className="project-file-pager">
            <button
              type="button"
              className="icon-button"
              disabled={busy || !start}
              aria-label="Назад"
              title="Предыдущая страница"
              onClick={() => onPage(Math.max(0, start - 100))}
            >
              <Icon name="back" />
            </button>
            <button
              type="button"
              className="icon-button"
              disabled={busy || next == null}
              aria-label="Ещё файлы"
              title="Следующая страница"
              onClick={() => next != null && onPage(next)}
            >
              <Icon name="chevron" />
            </button>
          </div>
        )}
      </div>
    </>
  );
}
