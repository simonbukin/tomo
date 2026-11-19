import { configSchema } from "../schemas";
import type { Action } from "../actions";
import { rpc, rpcParsed } from "../api";
import { failToast, getState, setState, setUi, showStatus } from "../store";
import type { Look } from "../theme";
import type { SettingsSection } from "../settingsModel";


export function openSettings(): void {
  setState({ settingsAt: undefined });
  setUi({ view: "settings" });
}

/** Opens Settings at one section, such as Machines from the New menu. */
export function openSettingsAt(section: SettingsSection): void {
  setState({ settingsAt: section });
  setUi({ view: "settings" });
}

/** Writes one dotted key to config.toml through the daemon. `null` removes the key so the default applies. */
export async function setConfig(key: string, value: unknown): Promise<boolean> {
  try {
    setState({ config: await rpcParsed("config_set", configSchema, { key, value }) });
    return true;
  } catch (e) {
    failToast("Setting not saved")(e);
    return false;
  }
}

export function openConfigFile(): void {
  rpc("config_open").catch(failToast("Could not open the config file"));
}

export function openThemesFolder(): void {
  rpc("themes_open").catch(failToast("Could not open the themes folder"));
}

const pickTheme = (name: string, label: string): Action => ({
  id: `theme_${name}`,
  label: `Theme: ${label}`,
  group: "General",
  run: () => void setConfig("theme.name", name).then((ok) => ok && showStatus(`Theme: ${label}`)),
});

const pickLook = (look: Look, label: string): Action => ({
  id: `look_${look}`,
  label: `Look: ${label}`,
  group: "General",
  run: () => void setConfig("theme.look", look).then((ok) => ok && showStatus(`Look: ${label}`)),
});

export const commands = (): Action[] => [
  { id: "settings", label: "Settings", group: "General", run: () => openSettings() },
  { id: "open_config", label: "Open config file", group: "General", run: openConfigFile },
  { id: "open_themes", label: "Open themes folder", group: "General", run: openThemesFolder },
  pickLook("herdr", "Herdr"),
  pickLook("slab", "Slab"),
  pickTheme("system", "system"),
  ...getState().themes.map((t) => pickTheme(t.name, t.label)),
];
