// Evaluated in a private WebKit script world. No caller-supplied scripts.
(request => {
  const norm = text => (text || "").replace(/\s+/g, " ").trim().slice(0, 180);
  const describe = node => {
    const box = node.getBoundingClientRect();
    const type = node.type || "";
    return {
      role: node.getAttribute("role") || node.localName,
      type, name: norm(node.getAttribute("aria-label") || node.labels?.[0]?.innerText ||
        node.placeholder || node.innerText || node.title || node.alt),
      x: Math.round(box.x), y: Math.round(box.y),
      w: Math.round(box.width), h: Math.round(box.height)
    };
  };
  if (request.action === "observe") {
    const items = [];
    const nodes = document.querySelectorAll("a[href],button,input,textarea,select,summary,[role=button],[role=link],[contenteditable=true],[tabindex]");
    for (const node of nodes) {
      if (!node.getClientRects().length || getComputedStyle(node).visibility !== "visible") continue;
      const meta = describe(node);
      if (meta.w && meta.h) items.push({node,meta,href:node.href,form:node.form,action:node.form?.action,value:node.type === "password" ? undefined : node.value});
      if (items.length === 350) break;
    }
    globalThis.__abyss = {items, href: location.href, proof: request.proof};
    return JSON.stringify({title: norm(document.title),
      text: (document.body?.innerText || "").slice(0,12000),
      elements: items.map(({meta},element) => ({element,...meta}))});
  }
  const state = globalThis.__abyss;
  delete globalThis.__abyss;
  if (!state || state.href !== location.href || state.proof !== request.proof) return "missing";
  if (request.action === "scroll") {
    window.scrollBy(0,request.dy);
    return "ok";
  }
  const item = state.items[request.element];
  if (!item?.node.isConnected || JSON.stringify(item.meta) !== JSON.stringify(describe(item.node))) return "changed";
  const {node,meta} = item;
  if (node.href !== item.href || node.form !== item.form || node.form?.action !== item.action ||
      (node.type !== "password" && node.value !== item.value)) return "changed";
  const target = document.elementFromPoint(meta.x+meta.w/2,meta.y+meta.h/2);
  if (!target || !node.contains(target) || node.matches(":disabled,input[type=file]") || node.closest("[inert]")) return "obscured";
  if (request.action === "click") node.click();
  else if (request.action === "fill") {
    if (!node.matches('input,textarea') || node.readOnly ||
        !["text","email","number","search","tel","url","textarea"].includes(node.type)) return "manual";
    node.focus();
    if (document.activeElement !== node) return "stale";
    node.value=request.text;
    node.dispatchEvent(new Event("input",{bubbles:true}));
    node.dispatchEvent(new Event("change",{bubbles:true}));
  } else if (request.action === "submit" && node.form && node.type !== "password") node.form.requestSubmit();
  else return "unsupported";
  return "ok";
})
