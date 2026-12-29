export function inventoryReply(method, params) {
  const cwd = params.cwds?.[0];
  if (method === "skills/list")
    return {
      data: [
        { cwd: "D:/Foreign", skills: [{ name: "hidden", path: "/secret", enabled: true }] },
        {
          cwd,
          skills: [
            {
              name: "pdf",
              interface: {
                displayName: "Документы PDF",
                shortDescription: "Проверка вёрстки страниц",
              },
              scope: "user",
              path: "C:/Tools/pdf/SKILL.md",
              enabled: true,
            },
            { name: "disabled", enabled: false, path: "C:/Tools/disabled/SKILL.md" },
          ],
        },
      ],
    };
  if (method === "app/installed")
    return {
      apps: [
        { id: "sheets", runtimeName: "Таблицы", enabled: true, callable: true, token: "PRIVATE" },
        { id: "offline", runtimeName: "Фото", enabled: true, callable: false },
        { id: "disabled", runtimeName: "Контакты", enabled: false, callable: true },
      ],
    };
  if (method === "plugin/installed" || method === "plugin/list")
    return {
      marketplaces: [
        {
          plugins: [
            { name: "places", id: "places@market", enabled: true, installed: true },
            {
              name: "other",
              id: "other@market",
              enabled: true,
              installed: true,
              availability: "DISABLED_BY_ADMIN",
            },
            { name: "uninstalled", enabled: true, installed: false },
          ],
        },
      ],
    };
  if (method === "mcpServerStatus/list")
    return {
      data: [
        {
          name: "codexweb_browser",
          runtimeStatus: "connected",
          tools: { observe: { description: "PRIVATE" }, tabs: {} },
        },
        { name: "cua_repl", runtimeStatus: "disabled", tools: {} },
      ],
    };
  if (method === "hooks/list")
    return { data: [{ cwd, hooks: [], warnings: [{ message: "PRIVATE" }] }] };
  if (method === "modelProvider/list") return { data: [] };
  if (method === "experimentalFeature/list") return { data: [] };
  if (method === "permissionProfile/list") return { data: [] };
}
