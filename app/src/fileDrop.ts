export interface Point {
  x: number;
  y: number;
}

export function shellEscape(path: string): string {
  return /^[\w@%+=:,./-]+$/.test(path) ? path : `'${path.replace(/'/g, `'\\''`)}'`;
}

/** What a drop types into a shell: escaped paths, space-separated, with a trailing space like Terminal.app. */
export function dropText(paths: readonly string[]): string {
  return paths.length ? `${paths.map(shellEscape).join(" ")} ` : "";
}

/**
 * A drop position in CSS pixels. Tauri types the position as physical, but on macOS wry reports
 * view points (wry src/wkwebview/drag_drop.rs), so only the webview zoom separates it from CSS pixels.
 */
export function cssPoint(points: Point, zoom: number): Point {
  const k = zoom > 0 ? zoom : 1;
  return { x: points.x / k, y: points.y / k };
}

export function containsPoint(rect: { left: number; top: number; right: number; bottom: number }, p: Point): boolean {
  return rect.right > rect.left && p.x >= rect.left && p.x < rect.right && p.y >= rect.top && p.y < rect.bottom;
}

/** What the drop zone says while files hover over a terminal: what a drop will do. */
export const dropZoneText = (count: number): string => `Drop to type ${count === 1 ? "1 path" : `${count} paths`}`;
