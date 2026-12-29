// Based on the inline-vis plugin in Cloudroom (Apache-2.0) and BB (MIT), and changed since. See NOTICE.
// Everything the sandboxed frame receives from the host: theme tokens, base styles and a small bridge.
export const DEFAULT_HEIGHT = 224;
export const MIN_HEIGHT_CAP = 120;
export const MAX_HEIGHT = 2000;
const MIN_FRAME_HEIGHT = 24;
const MAX_REMEMBERED_HEIGHTS = 200;

const TOKENS = [
  "background", "foreground", "card", "muted", "muted-foreground", "subtle-foreground", "border",
  "primary", "primary-foreground", "accent", "ring", "success", "success-foreground", "warning",
  "warning-text", "destructive", "destructive-text", "attention", "surface-recessed", "surface-raised",
  "surface-selected", "surface-destructive", "surface-attention", "radius", "font-mono",
];

const SERIES = {
  light: ["#4d7c0f", "oklch(0.53 0.15 250)", "oklch(0.52 0.18 300)", "oklch(0.6 0.14 70)", "oklch(0.55 0.1 190)", "oklch(0.55 0.18 15)"],
  dark: ["#bfff00", "oklch(0.72 0.13 250)", "oklch(0.72 0.16 300)", "oklch(0.8 0.14 80)", "oklch(0.77 0.11 190)", "oklch(0.72 0.16 15)"],
};

const BASE_CSS =
  "html{background:transparent;color:var(--foreground);font-family:var(--font-sans);font-size:var(--font-size);line-height:var(--line-height);-webkit-font-smoothing:antialiased;scrollbar-width:none}" +
  "html::-webkit-scrollbar{display:none}body{margin:0}code,kbd,pre,samp{font-family:var(--font-mono)}";

function bridge() {
  const theme = document.getElementById("inline-vis-theme");
  let height = 0;
  document.documentElement.dataset.hostQuestions = "";
  addEventListener("message", ({ source, data }) => {
    if (source === parent && data?.type === "inline-vis:theme" && typeof data.css === "string" && theme) theme.textContent = data.css;
  });
  addEventListener("click", (event) => {
    const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
    const href = link?.getAttribute("href");
    if (href == null || event.defaultPrevented) return;
    if (href.startsWith("#")) {
      event.preventDefault();
      document.getElementById(href.slice(1))?.scrollIntoView();
      return;
    }
    if (!URL.canParse(href, document.baseURI)) return;
    const url = new URL(href, document.baseURI);
    if (url.protocol !== "http:" && url.protocol !== "https:") return;
    event.preventDefault();
    parent.postMessage({ type: "inline-vis:open", url: url.href }, "*");
  });
  const report = () => {
    const root = document.documentElement;
    // scrollHeight rounds down, so on its own it can cut off part of the last pixel row.
    const overflow = root.scrollHeight > root.clientHeight ? root.scrollHeight : 0;
    const next = Math.ceil(Math.max(root.getBoundingClientRect().height, overflow));
    if (next <= 0 || next === height) return;
    height = next;
    parent.postMessage({ type: "inline-vis:size", height }, "*");
  };
  new ResizeObserver(report).observe(document.documentElement);
  addEventListener("load", report);
}

export function themeCss(element: Element): string {
  const style = getComputedStyle(element);
  const mode = style.colorScheme.includes("dark") ? "dark" : "light";
  const clean = (value: string) => value.trim().replace(/[;{}<>]/g, "");
  const read = (name: string) => clean(style.getPropertyValue(`--${name}`));
  const sans = read("font-sans").replace(/,?\s*sans-serif$/, "");
  const variables = [
    ...TOKENS.map((name) => `--${name}:${read(name)}`),
    ...SERIES[mode].map((color, index) => `--chart-${index + 1}:${color}`),
    `--font-sans:${sans ? `${sans}, ` : ""}-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif`,
    `--font-size:${clean(style.fontSize)}`,
    `--line-height:${clean(style.lineHeight)}`,
  ];
  return `:root{color-scheme:${mode};${variables.join(";")}}${BASE_CSS}`;
}

export function frameDocument(content: string, baseUrl: string, css: string): string {
  const base = baseUrl.replaceAll('"', "%22");
  return `<!doctype html><base href="${base}"><style id="inline-vis-theme">${css}</style><script>(${bridge})()</script>${content}`;
}

export function fileUrl(threadId: string, file: string, source: "workspace" | "thread-storage"): string {
  const area = source === "workspace" ? "worktree/files" : "thread-storage/files";
  return `/api/v1/threads/${encodeURIComponent(threadId)}/${area}/${file.split("/").map(encodeURIComponent).join("/")}`;
}

/** The height attribute: undefined when absent, null when invalid. */
export function parseHeight(value: string | undefined): number | null | undefined {
  const raw = value?.trim();
  if (!raw) return undefined;
  const height = /^\d+$/.test(raw) ? Number(raw) : 0;
  return height >= MIN_HEIGHT_CAP && height <= MAX_HEIGHT ? height : null;
}

export function clampHeight(height: number, cap = MAX_HEIGHT): number {
  return Math.min(cap, Math.max(MIN_FRAME_HEIGHT, Math.ceil(height)));
}

// Remembered so a remounted message keeps its place in the scroll. Never holds the reader's choices.
const heights = new Map<string, number>();

export const recallHeight = (key: string) => heights.get(key);

export function rememberHeight(key: string, height: number): void {
  heights.delete(key);
  heights.set(key, height);
  if (heights.size > MAX_REMEMBERED_HEIGHTS) heights.delete(heights.keys().next().value!);
}
