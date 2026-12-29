/** Fixed workspaces and movable dialogs must use the same viewport origin.
 * After rotation WebKit can still report a pan even at full, unzoomed height.
 * The header already accounts for the safe area in CSS. */
export function readViewport() {
  const v = window.visualViewport;
  const height = v?.height ?? window.innerHeight;
  const fullHeight = Math.abs((v?.scale ?? 1) - 1) < 0.001 && height >= window.innerHeight - 1;
  const offset = v?.offsetTop ?? 0;
  return {
    width: v?.width ?? window.innerWidth,
    height,
    left: v?.offsetLeft ?? 0,
    top: fullHeight || !Number.isFinite(offset) ? 0 : Math.max(0, offset),
    fullHeight,
  };
}
