/**
 * A space can stand for itself with a Lucide icon in place of its letter. The icon is kept by name, in Lucide's
 * kebab case (`rocket`, `git-branch`), so the CLI and the daemon need no icon list.
 */

/** One key for every spelling of an icon: `git-branch`, `GitBranch` and `gitbranch` all find the same one. */
export const iconKey = (name: string): string => name.replace(/[-_\s]/g, "").toLowerCase();

/** `GitBranch` to `git-branch`, `AArrowDown` to `a-arrow-down`, `Building2` to `building-2`: Lucide's own names. */
export const iconName = (key: string): string =>
  key
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1-$2")
    .replace(/([a-zA-Z])([0-9])/g, "$1-$2")
    .toLowerCase();

/** What a person reaches for first, before they type. With the letter they fill five rows of the picker. */
export const FIRST_ICONS = [
  "rocket", "code", "terminal", "bug", "flask-conical", "book-open", "notebook-pen", "palette", "brush", "layout-dashboard",
  "server", "database", "cloud", "globe", "shield", "lock", "key-round", "cpu", "box", "package",
  "git-branch", "git-pull-request", "wrench", "hammer", "cog", "zap", "flame", "sparkles", "star", "heart",
  "leaf", "tree-pine", "mountain", "sun", "moon", "music", "camera", "film", "gamepad-2", "puzzle",
  "briefcase", "building", "house", "graduation-cap", "brain", "bot", "message-square", "mail", "calendar",
];

/**
 * The icons that match `query`, best first: the name itself, then a name that starts with it, then a word of the name
 * that starts with it, then any name that holds it. An empty query gives the first icons, then the rest.
 */
export function searchIcons(names: readonly string[], query: string, limit: number): string[] {
  const q = query.trim().toLowerCase().replace(/\s+/g, "-");
  if (!q) return [...FIRST_ICONS.filter((n) => names.includes(n)), ...names.filter((n) => !FIRST_ICONS.includes(n))].slice(0, limit);
  const rank = (n: string) => (n === q ? 0 : n.startsWith(q) ? 1 : n.split("-").some((w) => w.startsWith(q)) ? 2 : n.includes(q) ? 3 : 4);
  return names
    .map((n) => [n, rank(n)] as const)
    .filter(([, r]) => r < 4)
    .sort((a, b) => a[1] - b[1] || a[0].length - b[0].length || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([n]) => n);
}
