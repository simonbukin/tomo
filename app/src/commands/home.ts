import { getState, setUi } from "../store";
import type { Action, CommandGroup } from "../actions";

const GROUP: CommandGroup = "Navigation";

const showAll = () => setUi({ view: "home", home: { ...getState().ui.home, view: "all", chips: [], query: "" } });

export const commands: Action[] = [{ id: "home_all_work", label: "Home: all work", group: GROUP, run: showAll }];
