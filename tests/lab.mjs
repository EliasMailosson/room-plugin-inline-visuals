// The built bundle and the real server.ts in headless Chrome, with Cloudroom's own CSS and the Halo theme.
// Run `room-cli plugin build` first. It does not start Cloudroom.
import { execFileSync, spawn } from "node:child_process";
import { rmSync } from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { createFakePluginHost, makeThreadResponse } from "@cloudroom-dev/plugin-sdk/testing";
import { rolldown } from "rolldown";
import plugin from "../server.ts";

export const ROOT = path.resolve(import.meta.dirname, "..");
export const RESOURCES = "/Applications/Cloudroom.app/Contents/Resources";
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
export const kit = (...args) => execFileSync("python3", [path.join(ROOT, "skills/visual/kit/build.py"), ...args]);

async function hostCss() {
  const file = await fs.open(path.join(RESOURCES, "app.asar"));
  const head = Buffer.alloc(16);
  await file.read(head, 0, 16, 0);
  const json = Buffer.alloc(head.readUInt32LE(12));
  await file.read(json, 0, json.length, 16);
  let node = JSON.parse(json.toString());
  for (const part of "node_modules/room-runtime/app/dist/assets".split("/")) node = node.files[part];
  const [, css] = Object.entries(node.files).find(([name]) => /^index-.*\.css$/.test(name));
  const bytes = Buffer.alloc(css.size);
  await file.read(bytes, 0, css.size, 8 + head.readUInt32LE(4) + Number(css.offset));
  await file.close();
  return bytes.toString().replace(/@font-face\s*\{[^}]*\}/g, "");
}

/** Runs inside a page or visual and returns every problem it can measure. */
export const audit = `(() => {
  const found = [];
  const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgba = (css) => { canvas.clearRect(0, 0, 1, 1); canvas.fillStyle = css; canvas.fillRect(0, 0, 1, 1); return [...canvas.getImageData(0, 0, 1, 1).data]; };
  const over = (f, b) => f.slice(0, 3).map((v, i) => (v * f[3]) / 255 + b[i] * (1 - f[3] / 255)).concat(255);
  const light = (c) => { const [r, g, b] = c.slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => { const [x, y] = [light(over(rgba(a), b)), light(b)].sort((p, q) => p - q); return (y + 0.05) / (x + 0.05); };
  const paper = rgba(getComputedStyle(document.documentElement).getPropertyValue('--background'));
  const ground = (el) => { const up = []; for (let p = el; p; p = p.parentElement) up.unshift(getComputedStyle(p).backgroundColor); return up.reduce((b, c) => over(rgba(c), b), paper); };
  const shown = (el) => el.getClientRects().length && el.checkVisibility({ checkVisibilityCSS: true }) && !el.closest('.sr-only');
  const cut = (a, b, slack = 1) => a.left < b.right - slack && a.right > b.left + slack && a.top < b.bottom - slack && a.bottom > b.top + slack;
  const say = (el) => (el.textContent || el.className?.baseVal || el.className || el.localName).trim().slice(0, 30);
  let lowest = 99;
  for (const el of [...document.body.querySelectorAll('*')].filter(shown)) {
    const box = el.getBoundingClientRect();
    if (!el.closest('.scrolls') && (box.right > innerWidth + 1 || box.left < -1)) found.push('outside: ' + el.localName + ' ' + say(el));
    if (![...el.childNodes].some((t) => t.nodeType === 3 && t.textContent.trim()) || /^(script|style)$/.test(el.localName)) continue;
    const style = getComputedStyle(el);
    const value = ratio(el instanceof SVGElement ? style.fill : style.color, ground(el));
    lowest = Math.min(lowest, value);
    if (value < 4.5) found.push('contrast ' + value.toFixed(2) + ': ' + say(el));
    if (parseFloat(el instanceof SVGElement ? el.getAttribute('font-size') : style.fontSize) < 11) found.push('small text: ' + say(el));
  }
  for (const mark of [...document.querySelectorAll('.mark, .line, .dot, .key:not([aria-pressed=false] *), .wire')].filter(shown)) {
    const style = getComputedStyle(mark);
    const color = mark.matches('.key') ? style.backgroundColor : mark.matches('.line, .wire') ? style.stroke : style.fill;
    if (ratio(color, paper) < 3) found.push('faint mark ' + ratio(color, paper).toFixed(2) + ': ' + mark.getAttribute('class') + ' ' + mark.dataset.tone);
  }
  for (const svg of [...document.querySelectorAll('.chart-plot svg')].filter(shown)) {
    const texts = [...svg.querySelectorAll('text')].map((t) => [t, t.getBoundingClientRect()]);
    const names = [...svg.querySelectorAll('.name')].length;
    if (names && names !== svg.closest('[data-chart]').querySelectorAll('tbody tr').length) found.push('category without a name');
    texts.forEach(([a, x], i) => texts.slice(i + 1).forEach(([b, y]) => cut(x, y) && found.push('chart text overlap: ' + say(a) + ' / ' + say(b))));
  }
  for (const el of document.querySelectorAll('svg *')) for (const { name, value } of el.attributes) if (/NaN|undefined|Infinity/.test(value)) found.push('broken ' + el.localName + ' ' + name);
  for (const mark of document.querySelectorAll('.mark')) { const b = mark.getBBox(); const thin = Math.min(b.width, b.height); if (thin > 0.01 && thin < 0.8 && Math.max(b.width, b.height) > 2) found.push('bar too thin: ' + thin.toFixed(2)); }
  for (const t of document.querySelectorAll('.chart-plot text')) { const b = t.getBoundingClientRect(), p = t.closest('.chart-plot').getBoundingClientRect(); if (b.height && b.top < p.top - 2) found.push('text above the chart: ' + say(t)); }
  for (const host of [...document.querySelectorAll('[data-diagram]')].filter((h) => h.getClientRects().length)) {
    const { edges = [] } = JSON.parse(host.querySelector('script').textContent);
    const drawn = new Set([...host.querySelectorAll('.wire')].map((w) => w.dataset.from + '>' + w.dataset.to));
    for (const e of edges) if (!drawn.has(e.from + '>' + e.to)) found.push('missing line: ' + e.from + '-' + e.to);
    const stage = host.querySelector('.stage').getBoundingClientRect();
    // An arrow that ends where another line starts reads as one line with two heads.
    const lines = [...host.querySelectorAll('.wire:not(.head)')].map((w) => ({ name: w.dataset.from + '-' + w.dataset.to, start: w.getPointAtLength(0), end: w.getPointAtLength(w.getTotalLength()) }));
    for (const a of lines) for (const b of lines) if (a !== b && Math.hypot(a.end.x - b.start.x, a.end.y - b.start.y) < 6) found.push('arrow ends where another starts: ' + a.name + ' / ' + b.name);
    for (const w of host.querySelectorAll('.wire')) { const b = w.getBoundingClientRect(); if (b.left < stage.left - 1 || b.top < stage.top - 1 || b.right > stage.right + 1 || b.bottom > stage.bottom + 1) found.push('line outside: ' + w.dataset.from + '-' + w.dataset.to); }
    for (const n of host.querySelectorAll('.node')) if (n.offsetWidth < 80) found.push('node too narrow: ' + n.offsetWidth);
  }
  for (const stage of [...document.querySelectorAll('.stage')].filter((s) => s.getClientRects().length)) {
    const origin = stage.getBoundingClientRect();
    const nodes = [...stage.querySelectorAll('.node')];
    const boxes = nodes.map((el) => el.getBoundingClientRect());
    nodes.forEach((el) => (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) && found.push('node overflow: ' + say(el)));
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => cut(a, b) && found.push('nodes overlap')));
    const labels = [...stage.querySelectorAll('.edge-label, .group-name')].map((el) => [el, el.getBoundingClientRect()]);
    labels.forEach(([el, a], i) => {
      if (boxes.some((b) => cut(a, b))) found.push('label on node: ' + say(el));
      if (labels.slice(i + 1).some(([, b]) => cut(a, b))) found.push('labels overlap: ' + say(el));
    });
    // The narrowest phones have no room beside the boundary.
    if (innerWidth >= 400) for (const g of stage.querySelectorAll('.group')) { const f = g.getBoundingClientRect(); for (const [el, b] of labels) if (el.matches('.edge-label') && cut(b, f) && !(b.left > f.left && b.right < f.right && b.top > f.top && b.bottom < f.bottom)) found.push('label across a boundary: ' + say(el)); }
    const wires = [...stage.querySelectorAll('.wire')];
    // A label belongs to one line: the nearest point of its own line may not lie on another.
    const near = (path, b) => { let best = [1e9]; for (let at = 0; at <= path.getTotalLength(); at += 2) { const p = path.getPointAtLength(at); const x = p.x + origin.left, y = p.y + origin.top; const d = Math.hypot(Math.max(b.left - x, 0, x - b.right), Math.max(b.top - y, 0, y - b.bottom)); if (d < best[0]) best = [d, x, y]; } return best; };
    for (const [el, b] of labels.filter(([el]) => el.matches('.edge-label'))) {
      const away = wires.map((w) => near(w, b)[0]);
      const close = wires.filter((_, k) => away[k] < 12 && away[k] < Math.min(...away) + 1.5);
      if (new Set(close.map((w) => w.dataset.from + '-' + w.dataset.to)).size !== 1) found.push('label could mean ' + (close.map((w) => w.dataset.from + '-' + w.dataset.to).join(' or ') || 'nothing') + ': ' + say(el));
    }
    if (!wires.length) found.push('no wires');
    for (const wire of wires) {
      const length = wire.getTotalLength();
      for (let at = 5; at < length - 5; at += 4) {
        const p = wire.getPointAtLength(at);
        const [x, y] = [p.x + origin.left, p.y + origin.top];
        const inside = (b, slack) => x > b.left + slack && x < b.right - slack && y > b.top + slack && y < b.bottom - slack;
        if (boxes.some((b) => inside(b, 1))) { found.push('wire through node: ' + wire.dataset.from + '-' + wire.dataset.to); break; }
        const hit = labels.find(([el, b]) => !el.hasAttribute('data-covers') && inside(b, 1));
        if (hit) { found.push('wire through label: ' + say(hit[0]) + ' by ' + wire.dataset.from + '-' + wire.dataset.to); break; }
      }
    }
  }
  return { found: [...new Set(found)], lowest };
})()`;

/** Serves `files` from both allowed sources, runs the checks, and cleans up. */
export async function lab(files, run, shots = process.argv[2]) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "inline-visuals-"));
  const requests = [];
  let chrome;
  // Also covers a failed start, where nothing below gets to run.
  process.on("exit", () => {
    chrome?.kill("SIGKILL");
    rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  // Files under the two allowed sources.
  const roots = { workspace: path.join(temp, "workspace"), storage: path.join(temp, "storage") };
  for (const root of Object.values(roots)) {
    await fs.mkdir(root, { recursive: true });
    for (const [name, content] of Object.entries(files)) await fs.writeFile(path.join(root, name), content);
  }

  const { bb, harness } = createFakePluginHost({
    pluginId: "inline-visuals",
    sdk: {
      threads: {
        get: async () => ({ ...makeThreadResponse({ id: "A" }), environment: { id: "env", path: roots.workspace, hostId: "h" } }),
        storageLocation: async () => ({ storageRootPath: roots.storage, hostId: "h" }),
      },
      files: {
        async read({ path: file }) {
          const bytes = await fs.readFile(file).catch(() => {
            throw Object.assign(new Error("HTTP 404"), { status: 404 });
          });
          const utf8 = Buffer.from(bytes.toString("utf8")).equals(bytes);
          return { content: bytes.toString(utf8 ? "utf8" : "base64"), contentEncoding: utf8 ? "utf8" : "base64", sizeBytes: bytes.length };
        },
      },
    },
  });
  await plugin(bb);

  const bundle = await rolldown({ input: path.join(ROOT, "tests/browser-page.jsx"), external: ["/app.js"], platform: "browser", transform: { define: { "process.env.NODE_ENV": '"production"' } } });
  const page = (await bundle.generate({ format: "esm" })).output[0].code;
  const assets = {
    "/": ["text/html", '<!doctype html><html class="light"><meta charset="utf-8"><link rel="stylesheet" href="/host.css"><link id="halo" rel="stylesheet" href="/halo.css"><link rel="stylesheet" href="/app.css"><style>html,body{height:auto;overflow:auto;background:var(--background);color:var(--foreground);font:16px/24px var(--font-sans)}#root{width:var(--column,736px)}</style><body class="bb-app-shell"><div id="root"></div><script type="module" src="/page.js"></script>'],
    "/host.css": ["text/css", await hostCss()],
    "/halo.css": ["text/css", await fs.readFile(path.join(os.homedir(), ".gui-cloudroom/theme/halo/theme.css"))],
    "/app.css": ["text/css", await fs.readFile(path.join(ROOT, "dist/app.css"))],
    "/app.js": ["text/javascript", await fs.readFile(path.join(ROOT, "dist/app.js"))],
    "/page.js": ["text/javascript", page],
  };
  const server = http.createServer(async (request, response) => {
    requests.push(request.url);
    if (request.url.startsWith("/rpc/")) {
      const input = JSON.parse(Buffer.concat(await request.toArray()).toString());
      const [status, body] = await harness.behavior.callRpc(request.url.slice(5), input).then(
        (value) => [200, value],
        (error) => [400, { message: error.message }],
      );
      return response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    }
    const [type, body] = assets[request.url] ?? ["text/plain", ""];
    response.writeHead(type === "text/plain" ? 404 : 200, { "content-type": `${type}; charset=utf-8` }).end(body);
  });
  await new Promise((ready) => server.listen(0, "127.0.0.1", ready));

  chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--disable-extensions", "--disable-background-networking", "--no-first-run", "--no-default-browser-check", "--disable-sync", "--remote-debugging-port=0", `--user-data-dir=${temp}/profile`, "about:blank"], { stdio: "ignore" });
  const until = async (check, label) => {
    for (let i = 0; i < 160; i++) {
      const value = await check();
      if (value) return value;
      await sleep(50);
    }
    throw new Error(`Timed out: ${label}`);
  };

  const port = await until(() => fs.readFile(`${temp}/profile/DevToolsActivePort`, "utf8").then((text) => text.split("\n"), () => null), "Chrome");
  const socket = new WebSocket(`ws://127.0.0.1:${port[0]}${port[1]}`);
  await new Promise((open, fail) => {
    socket.onopen = open;
    socket.onerror = socket.onclose = () => fail(new Error("Chrome refused the connection"));
  });
  let id = 0;
  const waiting = new Map();
  const contexts = new Map(); // execution context per frame, sandboxed frames included
  const errors = [];
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) return waiting.get(message.id)(message);
    const { method, params, sessionId } = message;
    if (method === "Runtime.executionContextCreated" && params.context.auxData?.isDefault) contexts.set(params.context.auxData.frameId, { contextId: params.context.id, sessionId });
    // Sandboxed frames run in their own process, so each one is a target of its own.
    if (method === "Target.attachedToTarget" && params.targetInfo.type === "iframe") send("Runtime.enable", {}, params.sessionId).catch(() => {});
    if (method === "Runtime.exceptionThrown") errors.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      waiting.set(++id, (message) => (message.error ? reject(new Error(`${method}: ${message.error.message}`)) : resolve(message.result)));
      socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const call = (method, params) => send(method, params, sessionId);
  await call("Runtime.enable");
  await call("Page.enable");
  await call("DOM.enable");
  await call("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  await call("Emulation.setDeviceMetricsOverride", { width: 1100, height: 3600, deviceScaleFactor: 1, mobile: false });

  const evaluate = async (expression, context) => {
    const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, contextId: context?.contextId }, context?.sessionId ?? sessionId);
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? "evaluation failed");
    return result.result.value;
  };
  const js = (expression) => evaluate(expression);
  const frameId = async (index) => {
    const { root } = await call("DOM.getDocument", { depth: 0 });
    const { nodeId } = await call("DOM.querySelector", { nodeId: root.nodeId, selector: `[data-visual="${index}"] iframe` });
    return nodeId && (await call("DOM.describeNode", { nodeId })).node.frameId;
  };
  const inFrame = async (index, expression) => {
    const frame = await frameId(index);
    return evaluate(expression, await until(() => contexts.get(frame), `frame ${index}`));
  };
  const KEYS = { Tab: 9, Enter: 13, End: 35, Home: 36, ArrowRight: 39, ArrowDown: 40, Escape: 27, " ": 32 };
  const key = async (name, modifiers = 0) => {
    const text = name === "Enter" ? "\r" : name === " " ? " " : undefined;
    // Keys go to the process that has focus, as they do for a real keyboard.
    const index = await js("document.activeElement.tagName === 'IFRAME' ? document.activeElement.closest('[data-visual]').dataset.visual : null");
    const target = index === null ? sessionId : contexts.get(await frameId(index)).sessionId;
    for (const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, key: name, code: name === " " ? "Space" : name, windowsVirtualKeyCode: KEYS[name], modifiers, ...(type === "keyDown" && text ? { text } : {}) }, target);
  };
  /** A real mouse move, or click, on something inside a visual. */
  const pointer = async (index, selector, fx = 0.5, fy = 0.5, press = false) => {
    const frame = await js(`(({x,y}) => ({x,y}))(document.querySelectorAll('iframe')[${index}].getBoundingClientRect())`);
    const box = await inFrame(index, `(({x,y,width,height}) => ({x,y,width,height}))(document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect())`);
    const at = { x: frame.x + box.x + box.width * fx, y: frame.y + box.y + box.height * fy };
    await call("Input.dispatchMouseEvent", { type: "mouseMoved", ...at });
    if (press) for (const type of ["mousePressed", "mouseReleased"]) await call("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 });
    await sleep(80);
  };
  const click = (index, selector) => pointer(index, selector, 0.5, 0.5, true);
  const mode = (name) => js(`document.documentElement.className = ${JSON.stringify(name)}`);
  const text = (index) => js(`document.querySelector('[data-visual="${index}"]').innerText`);
  const buttons = (index) => js(`[...document.querySelectorAll('[data-visual="${index}"] [role=group] button')].map((b) => b.innerText).join()`);
  const focusedLabel = () => js("document.activeElement.innerText || document.activeElement.id || document.activeElement.tagName");
  const capture = async (name) => {
    if (!shots) return;
    await sleep(150);
    const height = await js("document.getElementById('root').scrollHeight + 8");
    const width = await js("document.getElementById('root').offsetWidth");
    const { data } = await call("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale: 2 } });
    await fs.writeFile(path.join(shots, `${name}.png`), Buffer.from(data, "base64"));
  };
  const open = async (visuals, thread = "A") => {
    contexts.clear();
    await call("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    await until(() => js("!!globalThis.host").catch(() => false), "page");
    await js(`host.show(${JSON.stringify({ thread, visuals })})`);
    await until(() => js("document.querySelectorAll('[data-visual]').length === " + visuals.length + " && !document.querySelector('[aria-busy]')"), "visuals");
    await sleep(150);
  };
  const settled = (index) =>
    until(async () => (await inFrame(index, "Math.ceil(document.documentElement.getBoundingClientRect().height)")) === (await js(`document.querySelector('[data-visual="${index}"] iframe').offsetHeight`)), "frame height");
  const focusSlider = async (index) => {
    await js(`document.querySelector('[data-visual="${index}"] iframe').focus()`);
    await inFrame(index, "fps.focus()");
    await until(() => inFrame(index, "document.hasFocus() && document.activeElement === fps"), "slider focus");
  };
  const askWithKeyboard = async (index) => {
    await focusSlider(index);
    await key("Tab");
    await key("Enter");
    await until(async () => (await buttons(index)) === "Add to draft,Cancel", "question panel");
  };
  const visual = (file, source = "thread-storage", more = {}) => ({ file, source, ...more });
  const failures = [];
  const check = async (name, run) => {
    try {
      await run();
      console.log(`ok    ${name}`);
    } catch (error) {
      failures.push(name);
      console.log(`FAIL  ${name}\n      ${error.stack.split("\n").slice(0, 40).join("\n      ")}`);
    }
  };

  try {
    await run({ call, capture, click, requests, buttons, check, evaluate, focusedLabel, focusSlider, askWithKeyboard, inFrame, js, key, mode, open, pointer, settled, text, until, visual });
    await check("no uncaught exceptions in the page or any frame", async () => {
      if (errors.length) throw new Error(errors.join("\n"));
    });
  } finally {
    socket.close();
    chrome.kill();
    server.close();
    await harness.lifecycle.dispose();
    await sleep(300);
  }
  console.log(failures.length ? `${failures.length} failed` : "All checks passed");
  process.exit(failures.length ? 1 : 0);
}
