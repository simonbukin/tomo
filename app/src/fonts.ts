/** Each bundled face in each weight that the looks use. See styles/fonts.css. */
export const BUNDLED_FACES = ['400 13px "Geist"', '500 13px "Geist"', '600 13px "Geist"', '400 13px "Sofia Sans"', '600 13px "Sofia Sans"', '700 13px "Sofia Sans"', '900 13px "Sofia Sans Extra Condensed"', '400 12px "Red Hat Mono"', '400 13px "Comic Shanns"'];

/** The longest wait for the faces. They are in the app bundle, so a load takes a few ms; this is only a guard. */
export const FONT_WAIT_MS = 600;

/**
 * Resolves when the bundled faces are ready, or after `FONT_WAIT_MS`. The app renders after this, so no text lays out
 * in a fallback face and moves when the real face arrives. The splash covers the wait.
 */
export function bundledFontsLoaded(fonts: Pick<FontFaceSet, "load">, waitMs = FONT_WAIT_MS): Promise<void> {
  const loads = Promise.all(BUNDLED_FACES.map((face) => fonts.load(face))).then(
    () => undefined,
    () => undefined,
  );
  const guard = new Promise<void>((done) => setTimeout(done, waitMs));
  return Promise.race([loads, guard]);
}
