/**
 * Draws a small piece of the page into a canvas: boxes, borders, text, inputs and icons. It is near the real thing,
 * not exact. A move that lands on it hands off to the live element with a short fade, so the small differences never
 * show. Shadows, gradients and transforms are left out.
 */

type Op = (ctx: CanvasRenderingContext2D) => void;

const clear = (color: string) => !color || color === "transparent" || /rgba\([^)]*,\s*0\)$/.test(color);

const fontOf = (cs: CSSStyleDeclaration) => `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;

const roundRect = (ctx: CanvasRenderingContext2D, r: DOMRect, radius: number) => {
  ctx.beginPath();
  ctx.roundRect(r.left, r.top, r.width, r.height, Math.min(radius, r.width / 2, r.height / 2));
};

const textOp = (node: Text, cs: CSSStyleDeclaration): Op | null => {
  const text = node.data.replace(/\s+/g, " ");
  if (!text.trim()) return null;
  const range = document.createRange();
  range.selectNodeContents(node);
  const rect = range.getClientRects()[0];
  if (!rect || !rect.width) return null;
  const parent = node.parentElement?.getBoundingClientRect();
  return (ctx) => {
    ctx.save();
    if (parent) {
      ctx.beginPath();
      ctx.rect(parent.left, parent.top, parent.width, parent.height);
      ctx.clip();
    }
    ctx.font = fontOf(cs);
    ctx.fillStyle = cs.color;
    ctx.textBaseline = "middle";
    ctx.fillText(text, rect.left, rect.top + rect.height / 2);
    ctx.restore();
  };
};

const inputOp = (el: HTMLInputElement, cs: CSSStyleDeclaration): Op | null => {
  const text = el.value || el.placeholder;
  if (!text) return null;
  const r = el.getBoundingClientRect();
  const color = el.value ? cs.color : getComputedStyle(el, "::placeholder").color;
  return (ctx) => {
    ctx.save();
    ctx.beginPath();
    ctx.rect(r.left, r.top, r.width, r.height);
    ctx.clip();
    ctx.font = fontOf(cs);
    ctx.fillStyle = color;
    ctx.textBaseline = "middle";
    ctx.fillText(text, r.left + parseFloat(cs.paddingLeft || "0"), r.top + r.height / 2);
    ctx.restore();
  };
};

const svgOp = async (el: SVGSVGElement): Promise<Op | null> => {
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return null;
  const copy = el.cloneNode(true) as SVGSVGElement;
  copy.setAttribute("width", String(r.width));
  copy.setAttribute("height", String(r.height));
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  copy.style.color = getComputedStyle(el).color;
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
  try {
    await img.decode();
  } catch {
    return null;
  }
  return (ctx) => ctx.drawImage(img, r.left, r.top, r.width, r.height);
};

const boxOp = (el: Element, cs: CSSStyleDeclaration): Op | null => {
  const r = el.getBoundingClientRect();
  const bg = cs.backgroundColor;
  const borderWidth = parseFloat(cs.borderTopWidth || "0");
  const border = cs.borderTopColor;
  const fill = !clear(bg);
  const stroke = borderWidth > 0 && !clear(border) && cs.borderTopStyle !== "none";
  if ((!fill && !stroke) || !r.width || !r.height) return null;
  const radius = parseFloat(cs.borderTopLeftRadius || "0");
  return (ctx) => {
    if (fill) {
      ctx.fillStyle = bg;
      roundRect(ctx, r, radius);
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = border;
      ctx.lineWidth = borderWidth;
      const inner = new DOMRect(r.left + borderWidth / 2, r.top + borderWidth / 2, r.width - borderWidth, r.height - borderWidth);
      roundRect(ctx, inner, Math.max(0, radius - borderWidth / 2));
      ctx.stroke();
    }
  };
};

const clipOp = (el: Element): Op => {
  const r = el.getBoundingClientRect();
  return (ctx) => {
    ctx.save();
    ctx.beginPath();
    ctx.rect(r.left, r.top, r.width, r.height);
    ctx.clip();
  };
};

const restore: Op = (ctx) => ctx.restore();

function opsOf(el: Element, root: boolean): (Op | Promise<Op | null> | null)[] {
  const cs = getComputedStyle(el);
  if (cs.display === "none" || cs.visibility === "hidden" || (!root && parseFloat(cs.opacity) === 0)) return [];
  if (el instanceof SVGSVGElement) return [svgOp(el)];
  if (el instanceof HTMLImageElement) {
    const r = el.getBoundingClientRect();
    return el.complete && el.naturalWidth ? [(ctx) => ctx.drawImage(el, r.left, r.top, r.width, r.height)] : [];
  }
  const own = [boxOp(el, cs), el instanceof HTMLInputElement ? inputOp(el, cs) : null];
  const clips = cs.overflow !== "visible" && !root;
  const children = [...el.childNodes].flatMap((n) => (n instanceof Text ? [textOp(n, cs)] : n instanceof Element ? opsOf(n, false) : []));
  return [...own, ...(clips ? [clipOp(el)] : []), ...children, ...(clips ? [restore] : [])];
}

/** `el` at device pixels, in a canvas the size of its box. */
export async function rasterize(el: HTMLElement): Promise<HTMLCanvasElement> {
  const box = el.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(box.width * dpr));
  canvas.height = Math.max(1, Math.round(box.height * dpr));
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  const ops = await Promise.all(opsOf(el, true));
  ctx.scale(dpr, dpr);
  ctx.translate(-box.left, -box.top);
  roundRect(ctx, box, parseFloat(getComputedStyle(el).borderTopLeftRadius || "0"));
  ctx.clip();
  ops.forEach((op) => op?.(ctx));
  return canvas;
}
