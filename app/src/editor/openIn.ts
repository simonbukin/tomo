import { editorName } from "../menus";

/** The external editor as a person names it, such as `Zed` for `zed {path}`. */
export const externalEditorLabel = (command: string[] | undefined): string => {
  const name = editorName(command);
  return name.charAt(0).toUpperCase() + name.slice(1);
};
