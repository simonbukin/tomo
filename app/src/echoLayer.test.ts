import { Terminal, type IDecoration } from "@xterm/xterm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { attachEchoLayer } from "./echoLayer";

const write = (term: Terminal, data: string) => new Promise<void>((done) => term.write(data, done));

function setup(scrollback: number) {
  const term = new Terminal({ cols: 20, rows: 3, scrollback, allowProposedApi: true });
  const decorations: IDecoration[] = [];
  const register = term.registerDecoration.bind(term);
  vi.spyOn(term, "registerDecoration").mockImplementation((options) => {
    const deco = register(options);
    if (deco) decorations.push(deco);
    return deco;
  });
  const layer = attachEchoLayer(term, () => ({ on: true, rttMs: 150 }));
  const live = () => decorations.filter((d) => !d.isDisposed);
  const typeAndEcho = async (keys: string, echo: string) => {
    [...keys].forEach((k) => layer.key(k));
    await write(term, echo);
    layer.output();
  };
  return { term, layer, live, typeAndEcho };
}

afterEach(() => vi.restoreAllMocks());

describe("echo layer", () => {
  it("keeps the epoch on its line when a full scrollback trims the top lines", async () => {
    const { term, layer, live, typeAndEcho } = setup(2);
    await write(term, "a\r\nb\r\nc\r\nd\r\ne\r\n$ ");
    expect(term.buffer.active.baseY).toBe(2);
    await typeAndEcho("e", "e");
    ["c", "h", "o"].forEach((k) => layer.key(k));
    expect(live().length).toBeGreaterThan(0);
    layer.key("\r");
    await write(term, "cho\r\nx\r\n$ ");
    expect(term.buffer.active.baseY).toBe(2);
    layer.output();
    expect(live()).toEqual([]);
    layer.dispose();
  });

  it("resets when the line of the epoch leaves the scrollback", async () => {
    const { term, layer, live, typeAndEcho } = setup(1);
    await write(term, "a\r\nb\r\n$ ");
    await typeAndEcho("e", "e");
    layer.key("c");
    expect(live().length).toBeGreaterThan(0);
    await write(term, "\r\n\r\n\r\n\r\n");
    expect(live()).toEqual([]);
    layer.key("x");
    expect(live()).toEqual([]);
    layer.dispose();
  });
});
