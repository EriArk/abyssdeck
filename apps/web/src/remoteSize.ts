// RDP negotiates the virtual monitor once. Desktop windows keep their
// previous size across sessions, even when the client is a small phone.
// Allow room for large text and desktop panels. Rotation only changes fit.
export function remoteDesktopSize(width: number, height: number) {
  const long = Math.max(width, height);
  const short = Math.min(width, height);
  return {
    width: Math.min(3840, Math.max(2560, Math.round(long))),
    height: Math.min(2160, Math.max(1440, Math.round(short))),
  };
}
