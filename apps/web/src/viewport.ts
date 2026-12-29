/** Fixed workspaces and movable dialogs must use the same viewport origin.
 * After rotation WebKit can still report a pan even at full, unzoomed height.
 * The header already accounts for the safe area in CSS. */
export function readViewport() {
  const v = window.visualViewport;
  const height = v?.height ?? window.innerHeight;
  const unzoomed = Math.abs((v?.scale ?? 1) - 1) < 0.001;
  // innerHeight can shrink to the keyboard viewport while the layout stays tall.
  // This bounds the pan only. The visible height still comes from one sample.
  const layoutHeight = Math.max(document.documentElement.clientHeight, window.innerHeight);
  const travel = Math.max(0, layoutHeight - height);
  const fullHeight = unzoomed && travel <= 1;
  const offset = v?.offsetTop ?? 0;
  let top = Number.isFinite(offset) ? Math.max(0, offset) : 0;
  if (fullHeight) top = 0;
  else if (unzoomed && v) {
    // During focus WebKit can advance pageTop before offsetTop. They describe
    // the same pan, except that pageTop also includes actual document scroll.
    const pan = v.pageTop - document.documentElement.scrollTop;
    if (Number.isFinite(pan)) top = Math.max(top, pan);
    top = Math.min(top, travel);
  }
  return {
    width: v?.width ?? window.innerWidth,
    height,
    left: v?.offsetLeft ?? 0,
    top,
    fullHeight,
    unzoomed,
  };
}
