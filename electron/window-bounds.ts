// Electron reports the usable desktop in device-independent pixels, excluding the taskbar.
export function windowBounds(area: {width:number; height:number}, width: number, height: number, capture = false) {
  function dimension(request: number, available: number, fallback: number, minimum: number, limit: number) {
    const target = Number.isFinite(request) && request > 0 ? Math.min(Math.floor(request), limit) : fallback;
    // Leave room around the window where possible, but never force a small desktop to scroll.
    const max = capture ? Math.max(1,target) : Math.max(1, Math.min(available, Math.max(minimum, available - 24)));
    const min = Math.min(max, minimum);
    return {size: Math.max(min, Math.min(max, target)), min};
  }
  const x = dimension(width, area.width, 1420, 900, 3840);
  const y = dimension(height, area.height, 900, 620, 2160);
  return {width:x.size, height:y.size, minWidth:x.min, minHeight:y.min};
}
