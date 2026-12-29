import {
  type CatalogLookup,
  type CatalogPreview,
  HubError,
  type InventoryKind,
  type NativeCatalogItem as Item,
  type NativeCatalogKind as Kind,
  type NativeCatalogGroup,
  type NativeCatalogSection as Section,
} from "@codex-web/shared";

type Row = Record<string, unknown>;
type AppTools = Map<string, Set<string>>;
type Request = (method: string, params: Record<string, unknown>) => Promise<unknown>;
type Observe = (value: NativeCatalogGroup) => void;
const limit = 400;
const obj = (v: unknown): Row =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {};
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.slice(0, limit + 1).map(obj) : []);
const key = (v: unknown) =>
  typeof v === "string" && /^[a-zA-Z0-9_.:-]{1,150}$/.test(v) && !sensitive(v) ? v : "";
const pluginId = (v: unknown) =>
  typeof v === "string" &&
  /^[a-zA-Z0-9_.:-]{1,150}(?:@[a-zA-Z0-9_.:-]{1,150})?$/.test(v) &&
  !sensitive(v)
    ? v
    : "";

// Native descriptions are plain text only. Drop a suspect field as a whole before
// truncating it. Never project links, prompts, filesystem locations or diagnostics.
function sensitive(value: string) {
  return /[\\/\p{Cc}\p{Cf}]|(?:%2f|%5c)|\b(?:bearer\s+|sk-[a-z0-9_-]{10}|gh[pousr]_|github_pat_|x-amz-|[a-z_-]*(?:token|secret|password|authorization|api[_-]?key|signature|credential)\s*[:=])|-----BEGIN /iu.test(
    value,
  );
}
/** Also use for stored activity/error names added after the native snapshot. */
export function inventoryToolName(value: unknown): string {
  return typeof value === "string" && /^[a-zA-Z0-9_.:-]{1,200}$/.test(value) && !sensitive(value)
    ? value
    : "";
}
function label(value: unknown, max = 120) {
  if (typeof value !== "string" || value.length > 8192) return "";
  const clean = value.trim().replace(/\s+/g, " ");
  return sensitive(clean) ? "" : clean.slice(0, max);
}
function directory(value: unknown) {
  if (typeof value !== "string" || !value || value.length > 4096 || value.includes("\0")) return "";
  if (/^[a-z]:[\\/]/i.test(value) || value.startsWith("\\\\")) {
    return value.replaceAll("\\", "/").replace(/\/$/, "").toLowerCase();
  }
  return value.startsWith("/") ? value.replace(/(.)\/$/, "$1") : "";
}
const sameFolder = (value: unknown, cwd: string) =>
  !!directory(cwd) && directory(value) === directory(cwd);
function mapped(value: unknown, labels: Record<string, string>) {
  return typeof value === "string" && Object.hasOwn(labels, value) ? (labels[value] ?? "") : "";
}
function facts(...fields: [string, string | undefined][]) {
  const values = fields.flatMap(([label, value]) => (value ? [{ label, value }] : []));
  return values.length ? { facts: values } : {};
}
function effort(value: unknown) {
  return (
    mapped(value, {
      none: "Без рассуждения",
      minimal: "Минимальное",
      low: "Низкое",
      medium: "Среднее",
      high: "Высокое",
      xhigh: "Очень высокое",
      max: "Максимум",
      ultra: "Ультра",
      persistent: "Длительный режим",
    }) || key(value)
  );
}

function skillRow(s: Row, duplicate: boolean): Item {
  const marker = key(s.name);
  const owner = pluginId(s.pluginId);
  const enabled = s.enabled === true;
  const display = obj(s.interface);
  const servers = rows(obj(s.dependencies).tools)
    .filter((t) => t.type === "mcp")
    .map((t) => key(t.value))
    .filter(Boolean)
    .slice(0, 12);
  return {
    name: label(display.displayName) || label(s.name),
    description:
      label(display.shortDescription, 500) ||
      label(s.shortDescription, 500) ||
      label(s.description, 500),
    state: !enabled ? "Выключен" : duplicate ? "Имя повторяется" : "Доступен",
    unavailable: !enabled || duplicate,
    detail: [
      marker && "$" + marker,
      mapped(s.scope, {
        user: "Личный",
        repo: "Проект",
        system: "Системный",
        admin: "Организация",
      }),
    ]
      .filter(Boolean)
      .join(" · "),
    ...facts(["Плагин", owner], ["Требуется MCP", servers.join(", ")]),
    ...(owner ? { pluginId: owner } : {}),
    ...(enabled && !duplicate && /^[a-zA-Z_]/.test(marker) && validPath(s.path)
      ? { insert: "$" + marker }
      : {}),
  };
}
function validPath(path: unknown): path is string {
  return typeof path === "string" && path.length > 0 && path.length <= 4096 && !path.includes("\0");
}

function hookRow(s: Row): Item {
  const owner = pluginId(s.pluginId);
  const event = key(s.eventName);
  const name = mapped(event, {
    preModelRequest: "Перед запросом к модели",
    postModelRequest: "После ответа модели",
    preToolUse: "Перед вызовом инструмента",
    postToolUse: "После вызова инструмента",
    permissionRequest: "Запрос разрешения",
    preCompact: "Перед сжатием контекста",
    postCompact: "После сжатия контекста",
    sessionStart: "Начало сессии",
    sessionEnd: "Конец сессии",
    userPromptSubmit: "Отправка сообщения",
    subagentStart: "Запуск субагента",
    subagentStop: "Остановка субагента",
    stop: "Остановка",
    interrupt: "Прерывание",
  });
  const source = mapped(s.source, {
    user: "Пользователь",
    project: "Проект",
    system: "Система",
    plugin: "Плагин",
    mdm: "Организация",
    sessionFlags: "Параметры сессии",
    cloudRequirements: "Требования организации",
    cloudManagedConfig: "Облачная политика",
    legacyManagedConfigFile: "Локальная политика",
    legacyManagedConfigMdm: "Политика устройства",
  });
  const trust = mapped(s.trustStatus, {
    managed: "Управляется политикой",
    trusted: "Доверенный",
    untrusted: "Не подтверждён",
    modified: "Изменён",
  });
  return {
    name: name || event,
    description: [source, trust].filter(Boolean).join(" · "),
    state: s.enabled === true ? "Включён" : "Выключен",
    unavailable:
      s.enabled !== true || s.trustStatus === "untrusted" || s.trustStatus === "modified",
    detail: name ? event : "",
    ...facts(
      [
        "Тип",
        mapped(s.handlerType, {
          command: s.async === true ? "Фоновая команда" : "Команда",
          mcpTool: "Инструмент MCP",
          prompt: "Запрос к модели",
          agent: "Агент",
        }),
      ],
      ["Плагин", owner],
      [
        "Тайм-аут",
        typeof s.timeoutSec === "number" && Number.isSafeInteger(s.timeoutSec) && s.timeoutSec >= 0
          ? s.timeoutSec + " с"
          : "",
      ],
    ),
    ...(owner ? { pluginId: owner } : {}),
  };
}

function pluginRow(p: Row): Item {
  const id = pluginId(p.id);
  const display = obj(p.interface);
  const reason =
    p.availability === "DISABLED_BY_ADMIN"
      ? "Отключён администратором"
      : mapped(p.disabledReason, {
          disabled_by_admin: "Отключён администратором",
          plan_not_eligible: "Недоступен на этом тарифе",
          required_app_unavailable: "Нет нужного приложения",
          unknown: "Недоступен",
        });
  const enabled =
    p.enabled === true &&
    !reason &&
    !p.disabledReason &&
    (p.availability === undefined || p.availability === "AVAILABLE");
  return {
    name: label(display.displayName) || label(p.name),
    description: label(display.shortDescription, 500) || label(display.longDescription, 500),
    state: reason || (enabled ? "Включён" : "Выключен"),
    unavailable: !enabled,
    detail: id,
    ...facts(
      ["Версия", key(p.localVersion)],
      [
        "Вход",
        mapped(p.authPolicy, {
          ON_INSTALL: "При установке",
          ON_USE: "При использовании",
        }),
      ],
    ),
    ...(id ? { pluginId: id } : {}),
    ...(enabled && key(p.name) && id ? { insert: "[@" + p.name + "](plugin://" + id + ")" } : {}),
  };
}
function appRow(a: Row): Item {
  const id = key(a.id);
  const name = label(a.runtimeName) || id;
  const usable = a.enabled === true && a.callable === true;
  return {
    name,
    state: usable ? "Доступно" : a.enabled === false ? "Выключено" : "Нет доступных команд",
    unavailable: !usable,
    description: usable ? "Codex проверит вход при обращении к сервису." : "",
    ...(id ? { appId: id } : {}),
    ...(usable && id && (a.runtimeName || id) === name && /^[\p{L}\p{N}_. -]{1,100}$/u.test(name)
      ? { insert: "[$" + name + "](app://" + id + ")" }
      : {}),
  };
}

function serverRow(s: Row, budget: { tools: number }, apps?: AppTools): Item {
  const tools: string[] = [];
  const catalog = obj(s.tools);
  let count = 0,
    more = false;
  for (const name in catalog) {
    if (!Object.hasOwn(catalog, name)) continue;
    if (++count > limit || budget.tools <= 0) {
      more = true;
      break;
    }
    if (!inventoryToolName(name)) continue;
    budget.tools--;
    tools.push(name);
    const meta = obj(obj(catalog[name])._meta);
    // Only these two fields are defined as connector IDs by mcpServerStatus/list.
    const id = key(meta.connector_id ?? meta.connectorId);
    if (
      id &&
      apps &&
      (!meta.connectorId || meta.connectorId === id) &&
      !s.toolsError &&
      s.authStatus !== "notLoggedIn" &&
      (s.runtimeStatus == null || s.runtimeStatus === "connected")
    ) {
      const commands = apps.get(id) ?? new Set<string>();
      commands.add(name);
      apps.set(id, commands);
    }
  }
  const owner = pluginId(s.pluginId);
  const connection =
    s.runtimeStatus === "failed"
      ? "Ошибка подключения"
      : s.runtimeStatus === "disabled"
        ? "Выключен"
        : s.runtimeStatus === "authenticationRequired" || s.authStatus === "notLoggedIn"
          ? "Требуется вход"
          : s.toolsError
            ? "Ошибка чтения инструментов"
            : mapped(s.runtimeStatus, {
                connected: "Подключён",
                starting: "Подключается",
                notStarted: "Не запущен",
                cancelled: "Подключение отменено",
              }) || "Подключение не подтверждено";
  const name = label(s.name, 200);
  return {
    name: name === s.name ? name : "",
    description: !tools.length && !more && !s.toolsError ? "Нет команд" : "",
    state: connection,
    unavailable: connection !== "Подключён" || (!tools.length && !more),
    tools: tools.sort(),
    ...facts(["Плагин", owner], ["Версия", key(obj(s.serverInfo).version)]),
    ...(owner ? { pluginId: owner } : {}),
    ...(more ? { detail: "Список команд показан частично." } : {}),
  };
}

function modelRow(m: Row): Item {
  const inputs = Array.isArray(m.inputModalities) ? m.inputModalities : [];
  const tiers = rows(m.serviceTiers)
    .slice(0, 12)
    .map((t) => label(t.name, 60) || key(t.id))
    .filter(Boolean);
  const fallback = Array.isArray(m.additionalSpeedTiers)
    ? m.additionalSpeedTiers.slice(0, 12).map(key).filter(Boolean)
    : [];
  const efforts = rows(m.supportedReasoningEfforts)
    .slice(0, 20)
    .map((t) => effort(t.reasoningEffort))
    .filter(Boolean);
  const formats = [
    inputs.includes("text") && "Текст",
    inputs.includes("image") && "Изображения",
    inputs.includes("audio") && "Звук",
  ]
    .filter(Boolean)
    .join(", ");
  const name = label(m.displayName) || key(m.id) || key(m.model);
  return {
    name,
    description: label(m.description, 500),
    state: m.isDefault === true ? "По умолчанию" : "Доступна",
    detail: [key(m.model) !== name && key(m.model), formats].filter(Boolean).join(" · "),
    ...facts(
      ["Рассуждение", efforts.join(", ")],
      ["Базовый уровень", effort(m.defaultReasoningEffort)],
      ["Скорость", (tiers.length ? tiers : fallback).join(", ")],
      ["Базовый тариф", key(m.defaultServiceTier)],
      ["Субагенты", mapped(m.multiAgentVersion, { v1: "v1", v2: "v2", disabled: "Выключены" })],
      ["Специализация", label(m.modelSpecialty)],
      ["Замена", key(obj(m.upgradeInfo).model) || key(m.upgrade)],
    ),
  };
}

function featureRow(f: Row): Item {
  const id = key(f.name);
  const stage = mapped(f.stage, {
    stable: "Стабильная",
    beta: "Бета",
    underDevelopment: "В разработке",
    deprecated: "Устарела",
    removed: "Удалена",
  });
  return {
    name: label(f.displayName) || id,
    description: label(f.description, 500),
    detail: [
      f.displayName && id,
      f.stage !== "removed" && stage,
      f.stage !== "removed" &&
        typeof f.defaultEnabled === "boolean" &&
        (f.defaultEnabled ? "Включена по умолчанию" : "По умолчанию выключена"),
    ]
      .filter(Boolean)
      .join(" · "),
    state:
      f.stage === "removed"
        ? "Удалена"
        : f.enabled === true
          ? "Включена"
          : f.enabled === false
            ? "Выключена"
            : "Нет данных",
    unavailable: f.enabled !== true || f.stage === "removed",
  };
}

// Only predefined choices and numeric limits from the effective cwd layer.
// A project default is not the permission decision or model of a running turn.
function configuration(c: Row): Item[] {
  const items: Item[] = [];
  function add(name: string, state: string, description = "") {
    if (state) items.push({ name, state, description });
  }
  add("Модель", key(c.model));
  add("Уровень рассуждения", effort(c.model_reasoning_effort));
  add(
    "Подробность ответов",
    mapped(c.model_verbosity, { low: "Кратко", medium: "Обычно", high: "Подробно" }),
  );
  add(
    "Работа с файлами",
    mapped(c.sandbox_mode, {
      "read-only": "Только чтение",
      "workspace-write": "Запись в проекте",
      "danger-full-access": "Полный доступ",
    }),
  );
  add(
    "Запросы разрешений",
    mapped(c.approval_policy, {
      untrusted: "Для непроверенных команд",
      "on-request": "По запросу Codex",
      never: "Не запрашивать",
    }),
  );
  add(
    "Проверка разрешений",
    mapped(c.approvals_reviewer, {
      user: "Пользователь",
      auto_review: "Автоматически",
      guardian_subagent: "Субагент",
    }),
  );
  add(
    "Поиск в интернете",
    mapped(c.web_search, {
      live: "В реальном времени",
      disabled: "Выключен",
      cached: "Из кэша",
      indexed: "По индексу",
    }),
  );
  const limits: [string, unknown][] = [
    ["Окно контекста", c.model_context_window],
    ["Порог сжатия", c.model_auto_compact_token_limit],
  ];
  for (const [name, n] of limits) {
    if (typeof n === "number" && Number.isSafeInteger(n) && n > 0)
      add(name, n.toLocaleString("ru-RU") + " токенов");
  }
  return items;
}

// Native cursors belong to exactly this method, thread and read. Keep a
// useful partial catalog even when an older server fails on a later page.
async function catalogPages(
  request: Request,
  method: string,
  params: Row,
  extract: (result: Row) => Row[],
) {
  let more = false,
    problems = 0;
  const result: Row[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (;;) {
    try {
      const response = obj(
        await request(method, { ...params, limit: 100, ...(cursor ? { cursor } : {}) }),
      );
      const page = extract(response);
      result.push(...page.slice(0, limit + 1 - result.length));
      const token = response.nextCursor;
      if (token == null || token === "") break;
      if (
        typeof token !== "string" ||
        token.length > 1024 ||
        seen.has(token) ||
        seen.size >= 3 ||
        !page.length ||
        result.length >= limit
      ) {
        more = true;
        break;
      }
      seen.add(token);
      cursor = token;
    } catch (error) {
      if (!result.length) throw error;
      more = true;
      problems++;
      break;
    }
  }
  if (result.length > limit) more = true;
  return { rows: result.slice(0, limit), more, problems };
}

async function readSection(
  kind: Kind,
  request: Request,
  cwd: string,
  threadId?: string,
  apps?: AppTools,
): Promise<Section> {
  const project = { cwds: [cwd] },
    thread = threadId ? { threadId } : {};
  let data: Row = {};
  let items: Item[];
  let problems = 0,
    more = false;
  function list(value: unknown) {
    if (!Array.isArray(value)) throw new Error("Missing native inventory");
    if (value.length > limit) more = true;
    return rows(value);
  }
  async function pages(method: string, params: Row, extract = (result: Row) => list(result.data)) {
    const page = await catalogPages(request, method, params, extract);
    more ||= page.more;
    problems += page.problems;
    return page.rows;
  }
  switch (kind) {
    case "skills":
    case "hooks": {
      data = obj(
        await request(
          kind + "/list",
          kind === "skills" ? { ...project, forceReload: false } : project,
        ),
      );
      const entries = list(data.data).filter((e) => sameFolder(e.cwd, cwd));
      if (!entries.length) throw new Error("Missing working directory");
      const records: Row[] = [];
      for (const e of entries) {
        problems += rows(e.errors).length + rows(e.warnings).length;
        records.push(...list(e[kind]).slice(0, limit + 1 - records.length));
        if (records.length > limit) break;
      }
      if (kind === "hooks") items = records.map(hookRow);
      else {
        const names = new Map<unknown, number>();
        for (const skill of records)
          if (skill.enabled === true && validPath(skill.path))
            names.set(skill.name, (names.get(skill.name) ?? 0) + 1);
        items = records.map((s) => skillRow(s, (names.get(s.name) ?? 0) > 1));
      }
      break;
    }
    case "plugins": {
      try {
        data = obj(await request("plugin/installed", project));
      } catch (e) {
        if (!(e instanceof HubError && e.code === "CODEX_METHOD_UNSUPPORTED")) throw e;
        data = obj(
          await request("plugin/list", {
            ...project,
            forceRefetch: false,
            marketplaceKinds: ["local"],
          }),
        );
      }
      problems = rows(data.marketplaceLoadErrors).length;
      items = [];
      for (const m of list(data.marketplaces)) {
        items.push(
          ...list(m.plugins)
            .filter((p) => p.installed === true)
            .slice(0, limit + 1 - items.length)
            .map(pluginRow),
        );
        if (items.length > limit) break;
      }
      break;
    }
    case "mcp": {
      const servers = await pages("mcpServerStatus/list", {
        detail: "toolsAndAuthOnly",
        ...thread,
      });
      const budget = { tools: 1600 };
      items = servers.map((s) => serverRow(s, budget, apps));
      break;
    }
    case "apps":
      data = obj(await request("app/installed", { ...thread, forceRefresh: false }));
      items = list(data.apps).map(appRow);
      break;
    case "models":
      items = (await pages("model/list", { includeHidden: false }))
        .filter((m) => !m.hidden)
        .map(modelRow);
      break;
    case "features": {
      const records = await pages(
        "experimentalFeature/list",
        { compact: true, ...thread },
        (page) =>
          Array.isArray(page.states) && page.states.length
            ? page.states
                .slice(0, limit + 1)
                .map((s: unknown) =>
                  Array.isArray(s)
                    ? { name: s[0], stage: s[1], enabled: s[2], defaultEnabled: s[3] }
                    : obj(s),
                )
            : list(page.data),
      );
      items = records.map(featureRow);
      break;
    }
    case "profiles":
      items = (await pages("permissionProfile/list", { cwd })).map((p) => ({
        name: key(p.id),
        description:
          label(p.description, 500) ||
          mapped(p.id, {
            ":read-only": "Только чтение файлов.",
            ":workspace-write": "Запись в рабочей папке.",
            ":danger-full-access": "Полный доступ к компьютеру.",
          }),
        state: p.allowed === true ? "Разрешён" : "Недоступен",
        unavailable: p.allowed !== true,
      }));
      break;
    case "providers":
      data = obj(await request("modelProvider/list", {}));
      items = list(data.data).map((p) => ({
        name: label(p.name) || key(p.id),
        description: mapped(obj(p.settings).type, {
          openai: "OpenAI",
          customGateway: "Собственный шлюз",
          bedrock: "Amazon Bedrock",
          gcp: "Google Cloud",
        }),
        detail: key(p.id),
        state: p.id && p.id === data.defaultProviderId ? "По умолчанию" : "Настроен",
      }));
      break;
    case "capabilities": {
      data = obj(await request("modelProvider/capabilities/read", {}));
      const capabilities: [string, unknown][] = [
        ["Создание изображений", data.imageGeneration],
        ["Поиск в интернете", data.webSearch],
      ];
      items = capabilities.flatMap(([name, value]) =>
        typeof value === "boolean"
          ? [
              {
                name,
                state: value ? "Поддерживается" : "Нет поддержки",
                unavailable: !value,
                description: "",
              },
            ]
          : [],
      );
      if (!items.length) throw new Error("Unknown provider capabilities");
      break;
    }
    case "modes":
      data = obj(await request("collaborationMode/list", {}));
      items = list(data.data).map((m) => ({
        name: mapped(m.mode, { default: "Работа", plan: "План" }) || label(m.name),
        description: mapped(m.mode, {
          default: "Codex выполняет задачу с учётом выданных разрешений.",
          plan: "Codex уточняет задачу и предлагает план действий.",
        }),
        detail: [key(m.mode), key(m.model), effort(m.reasoning_effort)].filter(Boolean).join(" · "),
        state: "Доступен",
      }));
      break;
    case "config":
      data = obj(await request("config/read", { cwd, includeLayers: false, excludeOrigins: true }));
      if (!data.config || typeof data.config !== "object" || Array.isArray(data.config))
        throw new Error("Unknown configuration");
      items = configuration(obj(data.config));
      break;
  }
  const publicItems = items.filter((i) => i.name);
  problems += items.length - publicItems.length;
  return {
    kind,
    available: true,
    more: !!data?.nextCursor || more || items.length > limit,
    items: publicItems.slice(0, limit),
    ...(problems ? { problems } : {}),
  };
}

// The RPC transport has its own timeout, but one stalled optional read should
// not keep the catalog pending or cause a second read after the deadline.
async function boundedSection<K extends Kind>(
  kind: K,
  request: Request,
  cwd: string,
  threadId?: string,
  apps?: AppTools,
): Promise<Section & { kind: K }> {
  const deadline = Date.now() + 10000;
  const timeout = new Error("Inventory deadline");
  try {
    if (!directory(cwd)) throw new Error("Invalid project folder");
    const bounded: Request = async (method, params) => {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw timeout;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          request(method, params),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(timeout), remaining);
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    };
    return { ...(await readSection(kind, bounded, cwd, threadId, apps)), kind };
  } catch (error) {
    const code = error instanceof HubError ? error.code : "";
    return {
      kind,
      available: false,
      more: false,
      items: [],
      failure:
        error === timeout || code === "CODEX_REQUEST_TIMEOUT"
          ? "timeout"
          : code === "CODEX_METHOD_UNSUPPORTED"
            ? "unsupported"
            : "unavailable",
    };
  }
}

const categories: [InventoryKind, Kind?][] = [
  ["skills"],
  ["plugins"],
  ["mcp"],
  ["apps"],
  ["hooks"],
  ["models", "modes"],
  ["profiles", "config"],
  ["features"],
  ["providers", "capabilities"],
];

/** Keep the order and the stream IDs for old clients. Related sections have
 * their own availability. They never depend on a marketplace or connector read. */
export async function readNativeInventory(
  request: Request,
  cwd: string,
  threadId?: string,
  observe?: Observe,
): Promise<NativeCatalogGroup[]> {
  // Connector IDs in arbitrary MCP metadata stay inside this read. Only the
  // tools of a matching, callable app may be added to the public app card.
  const commands: AppTools = new Map();
  const mcp = boundedSection("mcp", request, cwd, threadId, commands);
  return Promise.all(
    categories.map(async ([kind, related]) => {
      const [group, extra] = await Promise.all([
        kind === "mcp" ? mcp : boundedSection(kind, request, cwd, threadId),
        related && boundedSection(related, request, cwd, threadId),
      ]);
      if (kind === "apps" && group.items.length && (await mcp).available) {
        for (const item of group.items) {
          const tools = item.appId && !item.unavailable ? commands.get(item.appId) : undefined;
          if (tools?.size) item.tools = [...tools].sort();
        }
      }
      const packet = extra ? { ...group, related: [extra] } : group;
      observe?.(packet);
      return packet;
    }),
  );
}

/** Resolve explicit leading mentions from this project's own native inventory.
 * No file path or plugin configuration comes from the browser. Ordinary prose
 * and fenced code are never scanned for executable instructions. */
export async function nativeMentions(
  request: Request,
  cwd: string,
  threadId: string,
  prompt: string,
) {
  const result: { type: "skill" | "mention"; name: string; path: string }[] = [];
  let text = prompt.trimStart();
  let skills: Row[] | undefined, apps: Row[] | undefined;
  for (let n = 0; n < 8; n++) {
    // Plugin links are interpreted directly by Codex. Consume the exact
    // marker here so a following skill or app can still be bound.
    const plugin =
      /^\[@[a-zA-Z0-9_.:-]{1,150}\]\(plugin:\/\/[a-zA-Z0-9_.:-]{1,150}(?:@[a-zA-Z0-9_.:-]{1,150})?\)(?:\s|$)/.exec(
        text,
      );
    if (plugin) {
      text = text.slice(plugin[0].length).trimStart();
      continue;
    }
    const skill = /^\$([a-zA-Z_][a-zA-Z0-9_.:-]{0,149})(?:\s|$)/.exec(text);
    const app =
      /^\[\$([\p{L}\p{N}_. -]{1,100})\]\(app:\/\/([a-zA-Z0-9_.:-]{1,150})\)(?:\s|$)/u.exec(text);
    if (!skill && !app) break;
    if (skill) {
      skills ??= rows(
        obj(
          await request("skills/list", { cwds: [cwd], forceReload: false }).catch((err) => {
            if (err instanceof HubError && err.code === "CODEX_METHOD_UNSUPPORTED") return {};
            throw err;
          }),
        ).data,
      )
        .filter((e) => sameFolder(e.cwd, cwd))
        .flatMap((e) => rows(e.skills));
      const found = skills.filter(
        (s) => s.name === skill[1] && s.enabled === true && validPath(s.path),
      );
      const match = found.length === 1 ? found[0] : undefined;
      if (
        match &&
        validPath(match.path) &&
        skill[1] &&
        !result.some((x) => x.type === "skill" && x.path === match.path)
      )
        result.push({ type: "skill", name: skill[1], path: match.path });
      text = text.slice(skill[0].length).trimStart();
    } else if (app) {
      apps ??= rows(obj(await request("app/installed", { threadId, forceRefresh: false })).apps);
      const found = apps.find(
        (a) =>
          a.id === app[2] &&
          (a.runtimeName || a.id) === app[1] &&
          a.enabled === true &&
          a.callable === true,
      );
      if (!found || !app[1])
        throw new HubError(
          409,
          "APP_UNAVAILABLE",
          "Приложение больше не доступно в этом чате. Проверь выбор в инструментах.",
        );
      if (!result.some((x) => x.type === "mention" && x.path === "app://" + found.id))
        result.push({
          type: "mention",
          name: app[1],
          path: "app://" + found.id,
        });
      text = text.slice(app[0].length).trimStart();
    }
  }
  return result;
}

// A preview is an explicit catalog read. It never returns invocation targets,
// marketplace paths, OAuth links, examples, instructions or provider errors.
export async function previewCatalog(
  request: Request,
  cwd: string,
  threadId: string | undefined,
  lookup: CatalogLookup,
): Promise<CatalogPreview> {
  const thread = threadId ? { threadId } : {};
  const unavailable = () =>
    new HubError(409, "CATALOG_CHANGED", "Состав каталога изменился. Обнови список инструментов.");
  const entries = (value: unknown) => {
    if (!Array.isArray(value)) throw unavailable();
    return rows(value);
  };
  if (!directory(cwd)) throw unavailable();
  if (lookup.kind === "search") {
    const searchApps = async (): Promise<CatalogPreview> => {
      const page = await catalogPages(
        request,
        "app/list",
        { ...thread, forceRefetch: false },
        (p) => entries(p.data),
      );
      const term = lookup.query.toLocaleLowerCase("ru");
      const items = page.rows.flatMap((a) => {
        const name = label(a.name),
          description = label(a.description, 350),
          category = label(obj(a.branding).category);
        if (
          !name ||
          ![name, description, category].some((v) => v.toLocaleLowerCase("ru").includes(term))
        )
          return [];
        return [
          {
            name,
            description,
            label:
              a.isAccessible === false
                ? "Приложение · нет доступа"
                : a.isEnabled === false
                  ? "Приложение · выключено"
                  : "Приложение",
          },
        ];
      });
      return { items: items.slice(0, 30), incomplete: page.more || items.length > 30 };
    };
    const searchPlugins = async (): Promise<CatalogPreview> => {
      const page = obj(
        await request("plugin/search", { cwds: [cwd], searchTerm: lookup.query, limit: 30 }),
      );
      const plugins = entries(page.data);
      const items = plugins.slice(0, 30).flatMap((record) => {
        const p = obj(record.plugin);
        const { name, description, state } = pluginRow(p);
        if (!name) return [];
        return [
          {
            name,
            description,
            label:
              p.installed === true
                ? "Плагин · " + state.toLocaleLowerCase("ru")
                : p.availability === "DISABLED_BY_ADMIN"
                  ? "Плагин · недоступен"
                  : "Плагин · не установлен",
          },
        ];
      });
      return { items, incomplete: !!page.nextCursor || plugins.length > 30 };
    };
    const calls = [
      ...(lookup.scope === "plugins" ? [] : [searchApps()]),
      ...(lookup.scope === "apps" ? [] : [searchPlugins()]),
    ];
    const result = await Promise.allSettled(calls);
    const sections = result.flatMap((v) => (v.status === "fulfilled" ? [v.value] : []));
    if (!sections.length)
      throw new HubError(
        503,
        "CATALOG_UNAVAILABLE",
        "Каталог Codex недоступен на этом устройстве.",
      );
    return {
      items: sections.flatMap((v) => v.items),
      incomplete: sections.length < result.length || sections.some((v) => v.incomplete),
    };
  }
  if (lookup.kind === "app") {
    const installed = obj(await request("app/installed", { ...thread, forceRefresh: false }));
    const matches = entries(installed.apps).filter((a) => key(a.id) === lookup.id);
    if (matches.length !== 1 || matches[0]?.enabled !== true || matches[0]?.callable !== true)
      throw unavailable();
    const data = obj(
      await request("app/read", { ...thread, appIds: [lookup.id], includeTools: true }),
    );
    const apps = entries(data.apps);
    const app = apps[0];
    if (apps.length !== 1 || !app || app.id !== lookup.id || rows(data.missingAppIds).length)
      throw unavailable();
    const tools = entries(app.toolSummaries ?? []);
    const items = tools.slice(0, limit).flatMap((t) => {
      const name = inventoryToolName(t.name);
      if (!name) return [];
      return [
        {
          name,
          label:
            t.isEnabled === false
              ? "Выключено"
              : t.isReadOnly === true
                ? "Только чтение"
                : "Команда",
          description: label(t.description, 360) || label(t.title),
        },
      ];
    });
    return {
      description: label(app.description, 500),
      items,
      incomplete: tools.length !== items.length,
    };
  }
  const installed = obj(await request("plugin/installed", { cwds: [cwd] }));
  const matches = entries(installed.marketplaces).flatMap((m) =>
    entries(m.plugins)
      .filter((p) => pluginId(p.id) === lookup.id)
      .map((p) => ({ m, p })),
  );
  const match = matches[0];
  if (
    matches.length !== 1 ||
    !match ||
    match.p.installed !== true ||
    pluginRow(match.p).unavailable
  )
    throw unavailable();
  const name = key(match.p.name);
  if (!name) throw unavailable();
  // Use the current native source only. The page supplies no path or marketplace.
  const { path } = match.m;
  const marketName = key(match.m.name);
  if (path != null ? !directory(path) : !marketName) throw unavailable();
  const source = path != null ? { marketplacePath: path } : { remoteMarketplaceName: marketName };
  const data = obj(await request("plugin/read", { pluginName: name, ...source }));
  const detail = obj(data.plugin);
  const summary = obj(detail.summary);
  if (
    summary.id !== lookup.id ||
    summary.name !== name ||
    summary.installed !== true ||
    pluginRow(summary).unavailable ||
    (path != null ? detail.marketplacePath !== path : detail.marketplaceName !== marketName)
  )
    throw unavailable();
  const items: CatalogPreview["items"] = [];
  let incomplete = false;
  for (const [group, title] of [
    ["skills", "Навык"],
    ["apps", "Приложение"],
    ["mcpServers", "MCP-сервер"],
  ] as const) {
    const records = detail[group];
    if (!Array.isArray(records)) continue;
    for (const raw of records) {
      if (items.length === limit) {
        incomplete = true;
        break;
      }
      const entry = obj(raw);
      const name = label(typeof raw === "string" ? raw : entry.name);
      if (!name) {
        incomplete = true;
        continue;
      }
      items.push({
        name,
        label: title,
        description: label(entry.shortDescription, 360) || label(entry.description, 360),
      });
    }
  }
  return { items, description: label(detail.description, 500), incomplete };
}
