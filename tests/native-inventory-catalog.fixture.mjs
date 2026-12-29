import { inventoryReply } from "./native-inventory.fixture.mjs";

const link = "https://example.invalid/PRIVATE?X-Amz-Signature=PRIVATE";
const owner = "places@market";
export function catalogReply(method, params) {
  const cwd = params.cwds?.[0];
  switch (method) {
    case "app/list":
      return params.cursor
        ? {
            data: [
              {
                name: "Atlas Карты",
                description: "Подбор дорог",
                logoUrl: link,
                installUrl: link,
                isAccessible: true,
              },
            ],
          }
        : { data: [{ name: "Время", description: "Зоны" }], nextCursor: "PRIVATE" };
    case "plugin/search":
      return {
        data: [
          {
            marketplacePath: "/PRIVATE",
            plugin: {
              name: "Atlas",
              installed: false,
              enabled: false,
              source: link,
              interface: { displayName: "Atlas Схемы", shortDescription: "Чертежи" },
            },
          },
        ],
      };
    case "app/read":
      return {
        apps: [
          {
            id: "sheets",
            name: "Таблицы",
            iconUrl: link,
            installUrl: link,
            description: "Работа с таблицами",
            toolSummaries: [
              { name: "sheet_read", description: "Просмотреть ячейки", isReadOnly: true },
              {
                name: "sheet_write",
                description: link,
                isEnabled: false,
                disabledReason: "PRIVATE",
              },
            ],
          },
        ],
        missingAppIds: [],
      };
    case "plugin/read":
      return {
        plugin: {
          summary: { name: "places", id: owner, installed: true, enabled: true },
          marketplacePath: "/PRIVATE",
          description: "Построение маршрутов",
          apps: [{ name: "Поиск маршрутов", installUrl: link }],
          skills: [{ name: "map-draw", path: "/PRIVATE", description: "Рисование карт" }],
          mcpServers: ["map_lookup"],
          onboardingSkill: "PRIVATE",
          shareUrl: link,
        },
      };
    case "skills/list":
      return {
        data: [
          {
            cwd,
            skills: [
              {
                name: "map-reports",
                path: "/PRIVATE/skills/map/SKILL.md",
                scope: "repo",
                enabled: true,
                pluginId: owner,
                interface: {
                  displayName: "Карты для отчётов",
                  shortDescription: "Собирает адреса на карте и готовит таблицу маршрутов.",
                  iconLargeUrl: link,
                  defaultPrompt: "PRIVATE",
                },
                dependencies: {
                  tools: [{ type: "mcp", value: "places_server", url: link, command: "PRIVATE" }],
                },
              },
              {
                name: "untrusted",
                enabled: false,
                description: "Папка /home/PRIVATE/documents",
                path: "/PRIVATE",
              },
              ...Array.from({ length: 31 }, (_, i) => ({
                name: "task-" + i,
                path: "/PRIVATE/" + i,
                enabled: true,
                scope: "user",
              })),
            ],
          },
        ],
      };
    case "plugin/installed":
      return {
        marketplaces: [
          {
            path: "/PRIVATE",
            plugins: [
              {
                id: owner,
                name: "places",
                enabled: true,
                installed: true,
                authPolicy: "ON_USE",
                localVersion: "1.7.3",
                interface: {
                  displayName: "Маршруты",
                  shortDescription: "Поиск адресов и подготовка маршрутов.",
                  logoUrl: link,
                },
              },
              {
                id: "locked@another",
                name: "locked",
                installed: true,
                enabled: true,
                disabledReason: "required_app_unavailable",
              },
            ],
          },
        ],
      };
    case "mcpServerStatus/list":
      return {
        data: [
          {
            name: "places_server",
            pluginId: owner,
            runtimeStatus: "connected",
            serverInfo: { websiteUrl: link, version: "1.2.3" },
            httpUrl: link,
            tools: {
              address_lookup: {
                description: "PRIVATE",
                _meta: { connector_id: "sheets", credential: "PRIVATE" },
              },
              route_preview: { _meta: { connectorId: "sheets" } },
              other_call: { _meta: { connector_id: "offline" } },
              conflicting_call: { _meta: { connectorId: "offline", connector_id: "sheets" } },
              unrelated_tool: {
                inputSchema: { secret: "PRIVATE" },
                _meta: { connector_id: "PRIVATE" },
              },
            },
          },
          { name: "legacy", runtimeStatus: "starting", tools: {} },
          { name: "broken", runtimeStatus: "failed", toolsError: "PRIVATE", tools: {} },
        ],
      };
    case "hooks/list":
      return {
        data: [
          { cwd: "/PRIVATE/other", hooks: [{ eventName: "otherHook", enabled: true }] },
          {
            cwd,
            hooks: [
              {
                eventName: "preToolUse",
                source: "plugin",
                trustStatus: "trusted",
                enabled: true,
                command: "PRIVATE",
                async: true,
                handlerType: "command",
                pluginId: owner,
                timeoutSec: 12,
                sourcePath: "C:\\PRIVATE",
                matcher: "PRIVATE",
              },
              {
                eventName: "permissionRequest",
                enabled: true,
                trustStatus: "modified",
                source: "project",
                handlerType: "mcpTool",
                tool: "PRIVATE",
                statusMessage: "PRIVATE",
                currentHash: "PRIVATE",
              },
            ],
            warnings: [{ message: "PRIVATE" }],
          },
        ],
      };
    case "model/list":
      return {
        data: [
          {
            id: "test",
            model: "model-6",
            displayName: "Тестовая модель",
            description: "Для работы с текстом и изображениями.",
            isDefault: true,
            inputModalities: ["text", "image", "audio"],
            supportedReasoningEfforts: [
              { reasoningEffort: "high" },
              { reasoningEffort: "xhigh" },
              { reasoningEffort: "persistent" },
            ],
            defaultReasoningEffort: "high",
            multiAgentVersion: "v2",
            serviceTiers: [{ id: "priority", name: "Fast" }],
            upgradeInfo: { model: "model-7", modelLink: link, migrationMarkdown: "PRIVATE" },
          },
          { id: "PRIVATE", hidden: true },
        ],
      };
    case "modelProvider/list":
      return {
        defaultProviderId: "demo",
        data: [
          {
            name: "Шлюз проекта",
            id: "demo",
            baseUrl: link,
            settings: { type: "customGateway", auth: { token: "PRIVATE" } },
          },
        ],
      };
    case "modelProvider/capabilities/read":
      return { imageGeneration: true, webSearch: false, unknown: "PRIVATE" };
    case "experimentalFeature/list":
      return params.cursor
        ? {
            data: [
              {
                name: "local_switch",
                displayName: "Локальный поиск",
                enabled: true,
                defaultEnabled: false,
                stage: "beta",
              },
            ],
          }
        : {
            data: [],
            states: [
              ["old_feature", "removed", true, true],
              ["limited", "underDevelopment", false, false],
            ],
            nextCursor: "PRIVATE",
          };
    case "permissionProfile/list":
      return {
        data: [
          { id: ":workspace-write", description: "Работа с файлами проекта.", allowed: true },
          { id: ":danger-full-access", description: link, allowed: false },
        ],
      };
    case "config/read":
      return {
        config: {
          model: "model-6",
          model_reasoning_effort: "xhigh",
          model_context_window: 258400,
          sandbox_mode: "workspace-write",
          approval_policy: "on-request",
          web_search: "cached",
          developer_instructions: "PRIVATE",
          forced_chatgpt_workspace_id: "PRIVATE",
          tools: { web_search: { location: "PRIVATE" } },
          sandbox_workspace_write: { writable_roots: ["/PRIVATE"] },
        },
        layers: [{ config: { secret: "PRIVATE" } }],
        origins: { source: "PRIVATE" },
      };
    case "collaborationMode/list":
      return {
        data: [
          { mode: "plan", name: "Plan", model: "model-6" },
          { mode: "default", name: "Default" },
        ],
      };
    default:
      return inventoryReply(method, params);
  }
}
