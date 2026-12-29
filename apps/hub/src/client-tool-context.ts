// Application context is separate from collaborationMode: replacing that mode's
// developer instructions would discard native planning behavior.
export const clientToolContext = {
  "codexweb/tool-routing": {
    kind: "application",
    value:
      "This turn is running through AbyssDeck. For built-in/internal browser work, discover and use the codexweb_browser MCP tools when available (open, tabs, observe, act). This is AbyssDeck's independent browser with its own persistent profile (WebView2 on Windows, WebKitGTK on elementary OS, isolated Chromium on the server). It is distinct from the desktop application's cua iab. An empty cua browser list or 'Browser is not available: iab' does not establish that AbyssDeck has no browser. Check codexweb_browser before declaring browser work unavailable. Do not silently substitute the user's Chrome for a requested internal browser. For Windows and Linux applications, prefer codexweb_computer_use when available. Use the connected server's tool descriptions for the local desktop. Tool discovery/availability does not grant additional authorization: continue the user's requested task and preserve its scope. Do not restart or resume a chat merely to check tools.",
  },
} as const;
