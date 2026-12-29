import type {
  CatalogLookup,
  CatalogPreview,
  NativeInventory as Inventory,
  NativeCatalogItem as Item,
  NativeCatalogKind as Kind,
  NativeCatalogGroup,
  NativeCatalogSection as Section,
} from "@codex-web/shared";
import { useEffect, useMemo, useRef, useState } from "react";
import { ApiError, api } from "./api";
import { Icon } from "./icons";
import "./nativeInventory.css";

const sections: Record<Kind, [string, string, string]> = {
  skills: [
    "Навыки",
    "library",
    "Навыки доступны в папке проекта. Упоминание в начале сообщения помогает Codex выбрать нужный навык.",
  ],
  apps: [
    "Приложения",
    "grid",
    "Статус учитывает настройки Codex. Список команд зависит от подключённых серверов.",
  ],
  plugins: [
    "Плагины",
    "package",
    "Установленные плагины и связанные с ними навыки, команды и обработчики.",
  ],
  mcp: ["MCP-серверы", "server", "Подключения и команды, которые Codex видит сейчас."],
  models: ["Модели", "layers", "Форматы ввода и уровни рассуждения из каталога Codex."],
  modes: ["Режимы работы", "plan", "Режим для сообщения можно выбрать в редакторе чата."],
  hooks: [
    "Обработчики",
    "bolt",
    "Действия при событиях в папке проекта. Изменённые и неподтверждённые обработчики требуют проверки.",
  ],
  profiles: [
    "Права доступа",
    "lock",
    "Разрешённые профили можно использовать с учётом политики Codex.",
  ],
  providers: [
    "Поставщики моделей",
    "remote",
    "Поставщики, настроенные в Codex на этом компьютере.",
  ],
  capabilities: [
    "Возможности поставщика",
    "sparkles",
    "Поддержка у текущего поставщика Codex. Для отдельного запроса могут действовать ограничения.",
  ],
  config: [
    "Настройки проекта",
    "settings",
    "Значения по умолчанию для папки проекта. В чате могут действовать другие настройки.",
  ],
  features: ["Функции Codex", "shapes", "Текущее состояние функций и стадия их разработки."],
};
const kinds = Object.keys(sections) as Kind[];
type Props = {
  projectId: string;
  threadId?: string;
  visible: boolean;
  insert?: (marker: string) => void;
  maxInsert?: number;
  machineName?: string;
};
type Choice = Kind | "all" | "draft";
type Snapshot = {
  groups: Partial<Record<Kind, Section>>;
  errors: Inventory["unsupportedTools"];
  pending: boolean;
  error: string;
};
const initial: Snapshot = { groups: {}, errors: [], pending: true, error: "" };
function normalize(text?: string) {
  return (text ?? "").toLocaleLowerCase("ru").replaceAll("ё", "е");
}
// Legacy engines can append unrestricted text from historical tool events.
function activityName(name: string) {
  return (
    /^[a-zA-Z0-9_.:-]{1,200}$/.test(name) &&
    !/^(?:sk-|gh[pousr]_|github_pat_)|(?:credential|secret|token|password|api[_-]?key|authorization):/i.test(
      name,
    )
  );
}

// Build links only from explicit native IDs in the same mounted snapshot.
// A display name, command prefix or matching label is not proof of ownership.
function linkCatalog(groups: Snapshot["groups"]) {
  const plugins = new Map<
    string,
    { skills: string[]; servers: string[]; hooks: string[]; tools: Set<string> }
  >();
  for (const p of groups.plugins?.items ?? [])
    if (p.pluginId)
      plugins.set(p.pluginId, { skills: [], servers: [], hooks: [], tools: new Set() });
  for (const skill of groups.skills?.items ?? [])
    if (skill.pluginId) {
      plugins
        .get(skill.pluginId)
        ?.skills.push(skill.name + (skill.unavailable ? " · " + skill.state : ""));
    }
  for (const hook of groups.hooks?.items ?? [])
    if (hook.pluginId) plugins.get(hook.pluginId)?.hooks.push(hook.name);
  for (const server of groups.mcp?.items ?? []) {
    const plugin = server.pluginId ? plugins.get(server.pluginId) : undefined;
    if (plugin) {
      plugin.servers.push(server.name);
      for (const tool of server.tools ?? []) plugin.tools.add(tool);
    }
  }
  const linked = { ...groups };
  if (groups.mcp) {
    const names = new Set<string>(),
      ambiguous = new Set<string>();
    for (const { name } of groups.mcp.items) {
      if (names.has(name)) ambiguous.add(name);
      names.add(name);
    }
    // Old activity records identify the server by name, without an environment.
    linked.mcp = {
      ...groups.mcp,
      items: groups.mcp.items.map((s) =>
        s.lastUse && (ambiguous.has(s.name) || !activityName(s.lastUse.name))
          ? { ...s, lastUse: undefined }
          : s,
      ),
    };
  }
  if (groups.plugins)
    linked.plugins = {
      ...groups.plugins,
      items: groups.plugins.items.map((p) => {
        const links = p.pluginId && plugins.get(p.pluginId);
        if (!links) return p;
        const facts = [...(p.facts ?? [])];
        if (links.skills.length) facts.push({ label: "Навыки", value: links.skills.join(", ") });
        if (links.servers.length)
          facts.push({ label: "Серверы MCP", value: links.servers.join(", ") });
        if (links.hooks.length) facts.push({ label: "Обработчики", value: links.hooks.join(", ") });
        return { ...p, facts, tools: [...links.tools].sort() };
      }),
    };
  return linked;
}

export function NativeInventory(props: Props) {
  if (!props.projectId || !props.visible) return null;
  // Remount the entire reader, including search, when either identity changes.
  return <InventoryReader key={JSON.stringify([props.projectId, props.threadId])} {...props} />;
}
function InventoryReader({ projectId, threadId, insert, maxInsert, machineName }: Props) {
  const [data, setData] = useState(initial);
  const [query, setQuery] = useState("");
  const [discovering, setDiscovering] = useState(false);
  const [kind, setKind] = useState<Choice>("all");
  const [onlyAvailable, setOnlyAvailable] = useState(false);
  const [retry, setRetry] = useState(0);
  const pendingReload = useRef(false);
  const prefix = "/projects/" + encodeURIComponent(projectId) + "/native-inventory";
  const suffix = threadId ? "?threadId=" + encodeURIComponent(threadId) : "";
  const previewUrl = prefix + "/preview" + suffix;
  // biome-ignore lint/correctness/useExhaustiveDependencies: retry is an explicit repeat of the exact same read.
  useEffect(() => {
    const controller = new AbortController(),
      signal = controller.signal;
    const refresh = pendingReload.current;
    pendingReload.current = false;
    setData(initial);
    let done = false;
    const update = (patch: Partial<Snapshot>) => {
      if (!signal.aborted) setData((old) => ({ ...old, ...patch }));
    };
    function accept(group: NativeCatalogGroup) {
      if (signal.aborted) return;
      const list = [group, ...(group.related ?? [])];
      setData((old) => {
        const groups = { ...old.groups };
        for (const section of list) {
          if (kinds.includes(section.kind) && Array.isArray(section.items))
            groups[section.kind] = section;
        }
        return { ...old, groups };
      });
    }
    const failure = refresh
      ? "Переподключение MCP не подтверждено. Обнови список, чтобы проверить состояние."
      : "Не удалось прочитать каталог Codex. Обнови список.";
    const receive = (raw: unknown) => {
      if (!raw || typeof raw !== "object" || signal.aborted || done) return;
      const row = raw as {
        group?: NativeCatalogGroup;
        unsupportedTools?: Inventory["unsupportedTools"];
        done?: boolean;
        error?: string;
      };
      if (row.group) accept(row.group);
      if (row.done || row.error) {
        done = true;
        update({
          pending: false,
          errors: row.unsupportedTools ?? [],
          error: row.error ? failure : "",
        });
      }
    };
    async function load() {
      try {
        await api<void>(prefix + "/stream" + suffix, {
          method: refresh ? "POST" : "GET",
          onRecord: receive,
          signal,
          timeoutMs: 95000,
        });
        if (!done) update({ pending: false, error: "Не все разделы успели загрузиться." });
      } catch (e) {
        if (signal.aborted) return;
        // Old engines expose only the three original lists. A write is never replayed.
        if (!refresh && e instanceof ApiError && e.status === 404) {
          const value = await api<Inventory>(prefix + suffix, { signal, timeoutMs: 65000 });
          for (const group of value.groups) accept(group);
          update({ errors: value.unsupportedTools ?? [], pending: false });
        } else throw e;
      }
    }
    void load().catch(() => update({ pending: false, error: failure }));
    return () => controller.abort();
  }, [prefix, suffix, retry]);
  const needle = normalize(query.trim());
  const groups = useMemo(() => linkCatalog(data.groups), [data.groups]);
  const draftOnly = kind === "draft" && !!insert;
  const filter = draftOnly || onlyAvailable || !!needle;
  const visibleGroups = useMemo(
    () =>
      kinds.flatMap((k) => {
        const group = groups[k];
        if (!group || (kind !== "all" && kind !== "draft" && kind !== k)) return [];
        const items = group.items.filter(
          (item) =>
            (!draftOnly || (!!item.insert && !item.unavailable)) &&
            (!onlyAvailable || !item.unavailable) &&
            (!needle ||
              [
                item.name,
                item.description,
                item.detail,
                item.state,
                item.insert,
                item.appId,
                sections[k][0],
                ...(item.facts ?? []).flatMap((f) => [f.label, f.value]),
                ...(item.tools ?? []),
              ].some((text) => normalize(text).includes(needle))),
        );
        return items.length || kind === k || !filter ? [{ ...group, items }] : [];
      }),
    [groups, needle, kind, onlyAvailable, draftOnly, filter],
  );
  const total = visibleGroups.reduce((sum, group) => sum + group.items.length, 0);
  const history = data.errors.filter((tool) => activityName(tool.name));
  const finished = kinds.filter((k) => groups[k]);
  const unavailable = finished.filter((k) => !groups[k]?.available).length;
  const missing = !data.pending && kind !== "all" && kind !== "draft" && !groups[kind];
  function reload(refresh: boolean) {
    pendingReload.current = refresh;
    setRetry((n) => n + 1);
  }
  function reset() {
    setKind("all");
    setQuery("");
    setOnlyAvailable(false);
  }
  return (
    <div className="native-inventory" data-test="native-inventory">
      <div className="inventory-search">
        <div className="inventory-field">
          <Icon name="search" size={18} />
          <input
            type="search"
            aria-label="Поиск по инструментам"
            placeholder="Найти инструмент"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            maxLength={200}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
          />
        </div>
        <button
          type="button"
          className="icon-button"
          title="Обновить список"
          aria-label="Обновить список инструментов"
          disabled={data.pending}
          onClick={() => reload(false)}
        >
          <Icon name="refresh" size={18} />
        </button>
      </div>
      <div className="inventory-controls">
        <select
          aria-label="Раздел инструментов"
          value={kind}
          onChange={(e) => setKind(e.target.value as Choice)}
        >
          <option value="all">Все разделы</option>
          {insert && <option value="draft">Для черновика</option>}
          {kinds
            .filter((k) => data.pending || groups[k] || kind === k)
            .map((k) => (
              <option key={k} value={k}>
                {sections[k][0]}
                {groups[k]?.available ? " · " + groups[k]?.items.length : ""}
              </option>
            ))}
        </select>
        <label className="inventory-available">
          <input
            type="checkbox"
            aria-label="Только доступные"
            checked={draftOnly || onlyAvailable}
            disabled={draftOnly}
            onChange={(e) => setOnlyAvailable(e.target.checked)}
          />
          Доступные
        </label>
      </div>
      <div className="inventory-summary" role="status">
        {machineName && <span title={machineName}>{machineName}</span>}
        <span>
          {discovering
            ? "Каталог Codex"
            : data.pending
              ? "Загрузка разделов…"
              : filter || kind !== "all"
                ? "Найдено " + total
                : unavailable
                  ? "Недоступно разделов · " + unavailable
                  : "Разделов " + finished.length}
        </span>
      </div>
      {data.error && <p role="alert">{data.error}</p>}
      {draftOnly && !!total && (
        <p className="inventory-hint">
          Упоминание добавится в начало черновика. Сообщение останется у тебя до отправки.
        </p>
      )}
      {!discovering && !visibleGroups.length && !data.pending && !data.error && (
        <div className="inventory-empty">
          <p>
            {missing
              ? "В этом Codex нет такого раздела."
              : filter
                ? "Совпадений нет."
                : "Codex не вернул список инструментов."}
          </p>
          {(filter || missing) && (
            <button type="button" className="secondary" onClick={reset}>
              Сбросить фильтры
            </button>
          )}
        </div>
      )}
      {needle.length >= 2 &&
        query.trim().length <= 100 &&
        !onlyAvailable &&
        (kind === "all" || kind === "apps" || kind === "plugins") && (
          <CatalogRead
            key={JSON.stringify([kind, query, retry])}
            url={previewUrl}
            lookup={{ kind: "search", scope: kind, query: query.trim() }}
            onOpen={setDiscovering}
            label="Искать в каталоге Codex"
          />
        )}
      {!discovering && !!visibleGroups.length && (
        <div className="inventory-list">
          {visibleGroups.map((group) => (
            <InventorySection
              key={JSON.stringify([group.kind, kind, needle, onlyAvailable])}
              group={group}
              previewUrl={previewUrl}
              expanded={kind !== "all" || !!needle}
              filter={needle}
              filtered={filter}
              insert={insert}
              maxInsert={maxInsert}
              reset={reset}
            />
          ))}
        </div>
      )}
      {history.length > 0 && (kind === "all" || kind === "mcp") && !filter && (
        <details className="tool-errors">
          <summary>История ошибок в проекте · {history.length}</summary>
          <ul>
            {history.map((tool) => (
              <li key={tool.name}>
                {tool.name} · {tool.count}
                {tool.lastAt && (
                  <time dateTime={tool.lastAt}>
                    {" "}
                    · {new Date(tool.lastAt).toLocaleString("ru")}
                  </time>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      {(kind === "mcp" || (kind === "all" && !filter)) && (
        <button
          type="button"
          className="secondary inventory-reload"
          disabled={data.pending}
          onClick={() => reload(true)}
        >
          Переподключить MCP
        </button>
      )}
    </div>
  );
}

type Draft = Pick<Props, "insert" | "maxInsert"> & { previewUrl: string };
function InventorySection({
  group,
  previewUrl,
  filter,
  filtered,
  expanded,
  insert,
  maxInsert,
  reset,
}: {
  group: Section;
  filter: string;
  filtered: boolean;
  expanded: boolean;
  reset: () => void;
} & Draft) {
  const [limit, setLimit] = useState(25);
  const [open, setOpen] = useState(expanded);
  const [title, icon, hint] = sections[group.kind];
  return (
    <details
      className="inventory-section"
      data-kind={group.kind}
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        <Icon name={icon} size={18} />
        <span>{title}</span>
        <small>
          {group.available
            ? group.items.length + (group.more ? "+" : "")
            : group.failure === "timeout"
              ? "Тайм-аут"
              : "Недоступно"}
        </small>
        <Icon name="chevron" size={16} />
      </summary>
      {open && (
        <div className="inventory-content">
          {!!group.problems && <p role="status">Замечания при чтении · {group.problems}</p>}
          {!group.available ? (
            <p>
              {group.failure === "unsupported"
                ? "Этот Codex не поддерживает раздел."
                : group.failure === "timeout"
                  ? "Codex не ответил вовремя. Обнови список позже."
                  : "Не удалось получить данные этого раздела."}
            </p>
          ) : !group.items.length ? (
            <div className="inventory-empty">
              <p>{filtered ? "Совпадений нет." : "Список пуст."}</p>
              {filtered && (
                <button type="button" className="secondary" onClick={reset}>
                  Сбросить фильтры
                </button>
              )}
            </div>
          ) : (
            <>
              {(!filtered || ["config", "capabilities"].includes(group.kind)) && (
                <p className="inventory-hint">{hint}</p>
              )}
              <ul>
                {group.items.slice(0, limit).map((item, index) => (
                  <InventoryRow
                    // biome-ignore lint/suspicious/noArrayIndexKey: Some native entries share every public field. The list is scoped by source and filter.
                    key={item.name + index}
                    item={item}
                    previewUrl={previewUrl}
                    filter={filter}
                    insert={insert}
                    maxInsert={maxInsert}
                  />
                ))}
              </ul>
            </>
          )}
          {group.items.length > limit && (
            <button type="button" className="secondary" onClick={() => setLimit((n) => n + 25)}>
              Показать ещё · {group.items.length - limit}
            </button>
          )}
          {group.more && <p className="inventory-hint">Показана первая часть списка Codex.</p>}
        </div>
      )}
    </details>
  );
}

function InventoryRow({
  item,
  filter,
  insert,
  maxInsert,
  previewUrl,
}: { item: Item; filter: string } & Draft) {
  const last = item.lastUse,
    marker = item.insert;
  const matches = filter
    ? item.tools?.filter((tool) => normalize(tool).includes(filter))
    : undefined;
  const tools = matches?.length ? matches : item.tools;
  const fits = marker && marker.length <= (maxInsert ?? 32000);
  return (
    <li className="inventory-card" data-disabled={!!item.unavailable}>
      <div className="inventory-title">
        <strong>{item.name}</strong>
        <small>{item.state}</small>
      </div>
      {item.description && <p>{item.description}</p>}
      {item.detail && <small className="inventory-detail">{item.detail}</small>}
      {!!item.facts?.length && (
        <dl>
          {item.facts.map((fact) => (
            <div key={fact.label}>
              <dt>{fact.label}</dt>
              <dd>{fact.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {last && (
        <p className="inventory-last">
          Последний вызов в чате · {last.name} ·{" "}
          {last.success === null ? "нет результата" : last.success ? "выполнен" : "ошибка"} ·{" "}
          <time dateTime={last.at}>{new Date(last.at).toLocaleString("ru")}</time>
        </p>
      )}
      {!!tools?.length && <Commands tools={tools} expanded={!!matches?.length} />}
      {!item.unavailable && item.appId && (
        <CatalogRead
          key={item.appId}
          url={previewUrl}
          lookup={{ kind: "app", id: item.appId }}
          label="Описание команд"
          name={item.name}
        />
      )}
      {!item.unavailable && item.pluginId && item.insert?.startsWith("[@") && (
        <CatalogRead
          key={item.pluginId}
          url={previewUrl}
          lookup={{ kind: "plugin", id: item.pluginId }}
          label="Состав плагина"
          name={item.name}
        />
      )}
      {insert && marker && !item.unavailable && (
        <button
          type="button"
          className="secondary inventory-insert"
          disabled={!fits}
          aria-label={"Вставить в черновик · " + item.name}
          onClick={() => insert(marker)}
        >
          <Icon name="plus" size={16} />
          {fits ? "В черновик" : "Не хватает места в черновике"}
        </button>
      )}
    </li>
  );
}

function Commands({ tools, expanded }: { tools: string[]; expanded: boolean }) {
  const [open, setOpen] = useState(expanded);
  const [limit, setLimit] = useState(20);
  return (
    <details
      className="inventory-commands"
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        <Icon name="terminal" size={16} />
        Команды · {tools.length}
        <Icon name="chevron" size={15} />
      </summary>
      {open && (
        <div>
          {tools.slice(0, limit).map((t) => (
            <code key={t}>{t}</code>
          ))}
          {tools.length > limit && (
            <button className="secondary" type="button" onClick={() => setLimit((n) => n + 20)}>
              Ещё команды · {tools.length - limit}
            </button>
          )}
        </div>
      )}
    </details>
  );
}

/** Only an explicit button asks Codex about an app or a marketplace.
 * A changing search, workspace or dialog drops the response with the reader. */
function CatalogRead({
  lookup,
  url,
  label,
  name,
  onOpen,
}: {
  onOpen?: (open: boolean) => void;
  lookup: CatalogLookup;
  url: string;
  label: string;
  name?: string;
}) {
  const active = useRef<AbortController | null>(null);
  const [state, setState] = useState<{ data?: CatalogPreview; error?: string; busy?: boolean }>({});
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState(10);
  useEffect(
    () => () => {
      active.current?.abort();
      onOpen?.(false);
    },
    [onOpen],
  );
  async function toggle() {
    onOpen?.(!open);
    if (open) {
      setOpen(false);
      active.current?.abort();
      active.current = null;
      if (!state.data) setState({});
      return;
    }
    setOpen(true);
    if (state.data || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setState({ busy: true });
    try {
      const data = await api<CatalogPreview>(url, {
        method: "POST",
        body: lookup,
        signal: controller.signal,
      });
      if (!controller.signal.aborted) setState({ data });
    } catch (error) {
      if (controller.signal.aborted) return;
      setState({
        error:
          error instanceof ApiError && error.code === "CATALOG_CHANGED"
            ? "Состав каталога изменился. Обнови список."
            : "Не удалось получить сведения из Codex.",
      });
    } finally {
      if (active.current === controller) active.current = null;
    }
  }
  const data = state.data;
  const caption = !open
    ? label
    : state.busy
      ? "Отменить"
      : lookup.kind === "search"
        ? "К моим инструментам"
        : "Свернуть";
  return (
    <div className="inventory-preview">
      <button
        type="button"
        className="secondary"
        aria-expanded={open}
        aria-label={name ? caption + " · " + name : caption}
        onClick={() => void toggle()}
      >
        <Icon name={open ? "chevron" : lookup.kind === "search" ? "search" : "library"} size={16} />
        {caption}
      </button>
      {open && (
        <div>
          {state.busy && <p role="status">Запрашиваю сведения…</p>}
          {state.error && <p role="alert">{state.error}</p>}
          {data?.description && <p>{data.description}</p>}
          {data && (
            <>
              {lookup.kind === "search" && (
                <p className="inventory-hint" role="status">
                  {data.items.length
                    ? "Найдено " + data.items.length
                    : "В каталоге совпадений нет."}
                </p>
              )}
              {data.items.length === 0 && !data.description && lookup.kind !== "search" && (
                <p>У Codex нет подробного описания.</p>
              )}
              {data.items.length > 0 && (
                <ul>
                  {data.items.slice(0, limit).map((i, n) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: A read is an immutable snapshot and public descriptions may repeat.
                    <li key={i.name + n}>
                      <strong>{i.name}</strong>
                      <small>{i.label}</small>
                      {i.description && <p>{i.description}</p>}
                    </li>
                  ))}
                </ul>
              )}
              {limit < data.items.length && (
                <button className="secondary" type="button" onClick={() => setLimit((n) => n + 20)}>
                  Ещё · {data.items.length - limit}
                </button>
              )}
              {data.incomplete && <p className="inventory-hint">Доступна часть каталога.</p>}
            </>
          )}
        </div>
      )}
    </div>
  );
}
