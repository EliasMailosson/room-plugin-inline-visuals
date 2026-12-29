// The kit itself: every template and a set of hard specs, in both themes and at four widths.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { audit, kit, lab, ROOT } from "./lab.mjs";

const n = (id, at, more = {}) => ({ id, label: `Tjänst ${id.toUpperCase()}`, at, ...more });
const diagrams = {
  nested: {
    nodes: [n("a", [0, 1], { icon: "user" }), n("b", [1, 0], { note: "Tar emot allt" }), n("c", [1, 1]), n("d", [2, 0], { tone: "blue" }), n("e", [2, 1], { tone: "blue" }), n("f", [3, 0.5], { icon: "database" })],
    edges: [["a", "b", "HTTPS"], ["a", "c"], ["b", "d", "kö"], ["c", "e"], ["d", "f"], ["e", "f", "skriver till"]].map(([from, to, label]) => ({ from, to, label })),
    groups: [{ label: "Molnet", nodes: ["b", "c", "d", "e"] }, { label: "Arbetare", tone: "blue", nodes: ["d", "e"] }],
  },
  loops: {
    nodes: [n("a", [0, 0]), n("b", [1, 0]), n("c", [2, 0]), n("d", [3, 0], { kind: "external" })],
    edges: [{ from: "a", to: "b", label: "fråga" }, { from: "b", to: "a", label: "svar" }, { from: "b", to: "c" }, { from: "c", to: "d", both: true }, { from: "d", to: "a", label: "försök igen", dashed: true }, { from: "a", to: "c" }],
  },
  fan: {
    direction: "down",
    nodes: [n("a", [1, 0], { kind: "choice", label: "Vilken typ av fil är det?" }), n("b", [0, 1]), n("c", [1, 1]), n("d", [2, 1]), n("e", [1, 2])],
    edges: [["a", "b", "video"], ["a", "c", "bild"], ["a", "d", "okänd"], ["b", "e"], ["c", "e"], ["d", "e"]].map(([from, to, label]) => ({ from, to, label })),
  },
  grid: {
    nodes: [0, 1, 2, 3].flatMap((x) => [0, 1, 2].map((y) => n(`n${x}${y}`, [x, y], { label: "Behörighetskontroll" }))),
    edges: [["n00", "n11"], ["n01", "n12"], ["n02", "n10"], ["n10", "n21"], ["n11", "n20"], ["n12", "n22"], ["n20", "n32"], ["n21", "n30"], ["n22", "n31"], ["n00", "n30"]].map(([from, to]) => ({ from, to })),
  },
};
const TONES = ["blue", "orange", "violet", "teal", "amber", "rose", "good", "warn", "bad"];
Object.assign(diagrams, {
  toned: { nodes: TONES.flatMap((tone, k) => [n(`a${k}`, [k % 2 ? 2 : 0, k >> 1], { tone }), n(`b${k}`, [k % 2 ? 3 : 1, k >> 1], { tone })]).slice(0, 14), edges: TONES.slice(0, 7).map((tone, k) => ({ from: `a${k}`, to: `b${k}`, tone })) },
  status: { nodes: [n("a", [0, 0]), n("b", [1, 0]), n("c", [2, 0])], edges: [{ from: "a", to: "b", tone: "warn", label: "sen" }, { from: "b", to: "c", tone: "bad", dashed: true, label: "tappad" }] },
  // No free column or row outside: every line has to find its way between the nodes.
  tight: { nodes: [n("a", [0, 0]), n("b", [1, 0]), n("c", [0, 1]), n("d", [1, 1])], edges: [["a", "b"], ["b", "c"], ["c", "d"], ["d", "a"], ["a", "c"], ["b", "d"]].map(([from, to]) => ({ from, to })) },
  dense: { nodes: [0, 1, 2].flatMap((x) => [0, 1, 2].map((y) => n(`m${x}${y}`, [x, y]))), edges: [["m00", "m10"], ["m10", "m20"], ["m01", "m11"], ["m11", "m22"], ["m12", "m21"]].map(([from, to]) => ({ from, to })), groups: [{ label: "Yttre", nodes: ["m10", "m11", "m20", "m21"] }, { label: "Inre", tone: "teal", nodes: ["m20", "m21"] }] },
});
const months = Array.from({ length: 18 }, (_, k) => `${2025 + Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, "0")}`);
const wave = (k, size, base) => +(base + size * Math.sin(k / 2) + k).toFixed(1);
const charts = {
  signed: { type: "bar", unit: "$", x: ["Jan", "Feb", "Mar", "Apr"], series: [{ name: "Resultat", values: [12000, -8000, 0, 15500] }] },
  grouped: { type: "bar", x: months.slice(0, 6), series: ["Ny", "Återkommande", "Tappad"].map((name, s) => ({ name, values: [5, 6, 7, 6, 8, 9].map((v) => v * (s + 1)) })), reference: { label: "Plan", value: 20 } },
  long: { type: "bar", x: ["Behörighetskontroll i inloggningen", "Avkodning av videofiler", "Analys"], series: [{ name: "Tid", values: [3.25, 18, 11] }] },
  six: { type: "line", x: months, series: Array.from({ length: 6 }, (_, s) => ({ name: `Region ${s + 1}`, values: months.map((_, k) => (k === 7 && s === 2 ? null : wave(k + s, 6, 20 + s * 9))) })) },
  area: { type: "area", stacked: true, unit: "%", x: months, series: ["Mac", "Windows", "Linux"].map((name, s) => ({ name, values: months.map((_, k) => wave(k, 2, 10 + s * 4)) })) },
  scatter: { type: "scatter", xLabel: "Storlek i MB", yLabel: "Tid i s", xUnit: "MB", unit: "s", series: ["Video", "Bild"].map((name, s) => ({ name, points: Array.from({ length: 14 }, (_, k) => [k * 7 + s * 20 + 3, wave(k, 3, 4 + s * 5), `Fil ${k + 1}`]) })) },
  combo: { type: "bar", x: ["Mån", "Tis", "Ons", "Tor", "Fre"], series: [{ name: "Antal", values: [4, 7, 5, 9, 6] }, { name: "Snitt", as: "line", values: [5, 5.5, 5.3, 6.2, 6.2] }] },
  lone: { type: "line", x: ["2026-11-01"], series: [{ name: "Start", values: [4] }] },
};
const names = (count) => Array.from({ length: count }, (_, k) => `Serie ${k + 1}`);
Object.assign(charts, {
  zeros: { type: "bar", x: ["A", "B"], series: [{ name: "S", values: [0, 0] }] },
  zeroside: { type: "bar", horizontal: true, x: ["A", "B"], series: [{ name: "S", values: [0, 0] }] },
  flat: { type: "line", zero: false, x: ["A", "B", "C"], series: [{ name: "S", values: [100, 100, 100] }] },
  flatarea: { type: "area", x: ["A", "B"], series: [{ name: "S", values: [0, 0] }] },
  onepoint: { type: "scatter", series: [{ name: "S", points: [[5, 5]] }] },
  column: { type: "scatter", series: [{ name: "S", points: [[5, 1], [5, 9]] }] },
  crowded: { type: "bar", x: Array.from({ length: 24 }, (_, k) => `${2024 + Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, "0")}`), series: names(6).map((name, s) => ({ name, values: Array.from({ length: 24 }, (_, k) => 3 + ((k + s) % 7)) })) },
  ceiling: { type: "bar", x: ["A", "B"], series: [{ name: "S", values: [10, 20] }], reference: { label: "Tak", value: 20 } },
  sideline: { type: "bar", horizontal: true, unit: "ms", x: ["A", "B"], series: [{ name: "S", values: [10, 18] }], reference: { label: "Mål", value: 12 } },
});

const temp = await fs.mkdtemp(path.join(os.tmpdir(), "inline-kit-"));
process.on("exit", () => rmSync(temp, { recursive: true, force: true }));
const fragment = (kind, { direction, ...spec }) =>
  `<figure class="visual" aria-label="Prov"><div data-${kind}${direction ? ` data-direction="${direction}"` : ""} aria-label="Prov"><script type="application/json">${JSON.stringify(spec)}</script></div></figure>`;
const pack = async (name, markup) => {
  await fs.writeFile(path.join(temp, `${name}.src`), markup);
  return kit(path.join(temp, `${name}.src`));
};
const templates = (await fs.readdir(path.join(ROOT, "skills/visual/kit/templates"))).map((file) => file.replace(".html", ""));
const files = Object.fromEntries(templates.map((name) => [`${name}.html`, kit(name)]));
for (const [name, spec] of Object.entries(diagrams)) files[`d-${name}.html`] = await pack(`d-${name}`, fragment("diagram", spec));
for (const [name, spec] of Object.entries(charts)) files[`c-${name}.html`] = await pack(`c-${name}`, fragment("chart", spec));
files["detail.html"] = await pack("detail", fragment("diagram", { nodes: [n("a", [0, 0], { label: "Kö", detail: "Håller jobben i ordning." }), n("b", [1, 0])], edges: [{ from: "a", to: "b" }] }));
files["hostile.html"] = await pack("hostile", fragment("chart", { x: ["<img src=x onerror=hacked=1>"], series: [{ name: "<img src=x onerror=hacked=1>", values: [1] }, { name: "B", values: [2] }] }));

const cells = (tag, list) => list.map((text, k) => (k ? `<${tag}${k > 3 ? ' class="num"' : ""}>${text}</${tag}>` : `<th scope="row">${text}</th>`)).join("");
files["table.html"] = await pack("table", `<figure class="visual" aria-labelledby="h"><header><h2 id="h">Fjorton tjänster, två behöver ses över</h2><p>Exempeldata.</p></header><div class="scrolls" role="region" aria-label="Tjänster"><table><thead><tr>${["Tjänst", "Ansvarig", "Status", "Senast ändrad", "Svarstid", "Fel"].map((text, k) => `<th scope="col"${k > 3 ? ' class="num"' : ""}>${text}</th>`).join("")}</tr></thead><tbody>${Array.from({ length: 14 }, (_, k) => `<tr>${cells("td", [`Behörighetskontroll ${k + 1}`, "Plattform", k % 7 ? "I drift" : "Ses över", "12 november 2026", `${120 + k * 9} ms`, k])}</tr>`).join("")}</tbody></table></div></figure>`);
files["total.html"] = await pack("total", fragment("chart", { type: "bar", stacked: true, x: ["Mån", "Tis"], series: [{ name: "Ny", values: [4, null] }, { name: "Gammal", values: [6, null] }, { name: "Mål", as: "line", values: [100, 100] }] }));
files["money.html"] = await pack("money", fragment("chart", { type: "scatter", unit: "$", xUnit: "MB", xLabel: "Storlek", yLabel: "Pris", series: [{ name: "Filer", points: [[20, 3, "Film"], [40, 5, "Bild"]] }] }));
files["tones.html"] = await pack("tones", fragment("chart", { x: ["a", "b"], views: [{ label: "Alla", series: ["Nord", "Syd", "Väst"].map((name, k) => ({ name, values: [k, k + 1] })) }, { label: "Två", unit: "kr", series: ["Väst", "Syd", "Ny"].map((name, k) => ({ name, values: [k, k + 2] })) }] }));
const row = (k, body, hidden) => `<div role="tabpanel" id="p${k}"${hidden ? " hidden" : ""}>${body}</div>`;
files["hidden.html"] = await pack("hidden", `<figure class="visual" aria-label="Prov"><div role="tablist" aria-label="Vyer">${[0, 1, 2, 3, 4].map((k) => `<button type="button" role="tab" id="t${k}" aria-controls="p${k}" aria-selected="${k === 0}">Långt fliknamn ${k + 1}</button>`).join("")}</div>${row(0, "Text")}${row(1, fragment("diagram", diagrams.nested).replace(/<\/?figure[^>]*>/g, ""), true)}${[2, 3, 4].map((k) => row(k, "Text", true)).join("")}</figure>`);
files["leak.html"] = await pack("leak", `<p>Prov</p><script>window["fet" + "ch"]("/leak-fetch").catch(() => {}); new Image()["s" + "rc"] = "/leak-image"; const s = document.createElement("script"); s["s" + "rc"] = "/leak-script"; document.body.append(s);</script>`);
files["legacy.html"] = Buffer.from('<p>Prov</p><img alt="" src="/legacy-image">');
// Broken after packing, since the packer refuses it.
files["broken.html"] = Buffer.from((await pack("broken", fragment("chart", charts.lone) + fragment("diagram", diagrams.status))).toString().replace('{"type":"line","x":["2026-11-01"]', '{"type":"line","x":["2026-99-99"]'));
files["swedish.html"] = kit("overview", "--lang", "sv");

const part = process.env.KIT_PART; // "templates", "specs" or "use": run them side by side
await lab(files, async ({ capture, check, click, inFrame, js, key, mode, open, pointer, requests, settled, until, visual }) => {
  const sweep = async (names) => {
    let lowest = 99;
    const found = [];
    const visuals = names.map((name) => visual(`${name}.html`));
    for (const theme of ["light", "dark"]) {
      await open(visuals);
      await mode(theme);
      for (const width of [736, 1024, 480, 320]) {
        await js(`document.getElementById('root').style.setProperty('--column', '${width}px')`);
        await sleep(120);
        for (const [index, name] of names.entries()) {
          await settled(index);
          const result = await inFrame(index, audit);
          lowest = Math.min(lowest, result.lowest);
          found.push(...result.found.map((problem) => `${name} ${theme} ${width}: ${problem}`));
        }
        if (width !== 1024) await capture(`${names[0]}-${theme}-${width}`);
      }
    }
    assert.deepEqual(found, []);
    return lowest;
  };
  if (!part || part === "templates")
    for (const group of [templates.slice(0, 4), templates.slice(4)]) await check(`templates ${group.join(", ")}: contrast, overflow, overlaps`, () => sweep(group));
  if (!part || part === "templates")
    await check("Cloudroom's default theme: contrast and overflow", async () => {
      await open([visual("overview.html"), visual("architecture.html"), visual("chart.html"), visual("interactive.html")]);
      await js("document.getElementById('halo').disabled = true");
      for (const theme of ["dark", "light"]) {
        await mode(theme);
        await sleep(150);
        for (const index of [0, 1, 2, 3]) assert.deepEqual((await inFrame(index, audit)).found, [], `${theme} ${index}`);
      }
      await capture("default-theme");
    });
  if (!part || part === "specs") {
    await check("hard diagrams: no line crosses a node or a label", () => sweep(Object.keys(diagrams).map((name) => `d-${name}`)));
    const all = Object.keys(charts).map((name) => `c-${name}`);
    await check("hard charts: signed, missing, long names, six series, stacked, scatter, combined, one point", () => sweep(all.slice(0, 8)));
    await check("harder charts: all zero, flat, one value, 24 x 6 bars, target at the edge", () => sweep(all.slice(8)));
  }
  if (part && part !== "use") return;

  await check("chart: hover, keyboard, series filter, period filter, table and theme", async () => {
    await open([visual("chart.html")]);
    const tip = () => inFrame(0, "document.querySelector('.tip').hidden ? null : document.querySelector('.tip').innerText.replace(/\\s+/g, ' ')");
    assert.equal(await tip(), null);
    await pointer(0, ".chart-plot", 0.98);
    assert.match(await tip(), /November 15, 2026.*136 ms.*With cache.*401 ms.*Without cache.*200 ms.*Target/);
    await capture("use-chart-tooltip");
    await pointer(0, "h2");
    assert.equal(await tip(), null);
    await js("document.querySelector('iframe').focus()");
    await inFrame(0, "document.querySelector('.chart-plot').focus()");
    await key("Home");
    assert.match(await tip(), /^November 2, 2026/);
    await key("ArrowRight");
    assert.match(await inFrame(0, "document.querySelector('.sr-only[aria-live]').textContent"), /^November 3, 2026: With cache 405/);
    await mode("dark");
    await sleep(80);
    assert.match(await tip(), /^November 3, 2026/);
    await key("Escape");
    assert.equal(await tip(), null);
    const lines = () => inFrame(0, "document.querySelectorAll('.chart-plot svg .line').length");
    assert.equal(await lines(), 2);
    await click(0, ".legend button:nth-child(2)");
    assert.equal(await lines(), 1);
    await click(0, ".legend button:nth-child(1)");
    assert.equal(await lines(), 1, "the last series stays");
    await click(0, ".segments button:nth-child(2)");
    assert.equal(await lines(), 1, "the series filter survives a new period");
    await click(0, ".legend button:nth-child(2)");
    await click(0, "[aria-label='Show as table']");
    assert.deepEqual(await inFrame(0, "[document.querySelector('.chart-plot').checkVisibility(), document.querySelectorAll('.chart-table tbody tr').length, document.querySelector('.chart-table tbody tr').innerText.replace(/\\s+/g, ' ')]"), [false, 7, "November 9, 2026 210 ms 406 ms"]);
    await settled(0);
    await capture("use-chart-table");
  });

  await check("bars: every tooltip row matches the data and the total adds up", async () => {
    await open([visual("bars.html"), visual("c-scatter.html"), visual("c-signed.html")]);
    await pointer(0, ".chart-plot", 0.2);
    assert.match(await inFrame(0, "document.querySelector('.tip').innerText.replace(/\\s+/g, ' ')"), /Camera 1 18 ms Decode 4 ms Crop 11 ms Analyze 33 ms Total/);
    await pointer(1, ".chart-plot circle", 0.5);
    assert.match(await inFrame(1, "document.querySelector('.tip').innerText.replace(/\\s+/g, ' ')"), /Fil 1 .*Tid i s .*MB Storlek i MB/);
    const heights = await inFrame(2, "[...document.querySelectorAll('.mark')].map((m) => m.getBBox().height)");
    assert.ok(Math.abs(heights[0] / heights[1] - 1.5) < 0.02 && heights[2] < 0.5, JSON.stringify(heights));
  });

  await check("diagram: pointing at a node keeps its own lines, and details open on click and keyboard", async () => {
    await open([visual("architecture.html"), visual("detail.html")]);
    await pointer(0, ".node");
    assert.equal(await inFrame(0, "[...document.querySelectorAll('.node:not([data-dim])')].length"), 2);
    await js("document.querySelectorAll('iframe')[1].focus()");
    await inFrame(1, "document.querySelector('button.node').focus()");
    await key("Enter");
    assert.equal(await inFrame(1, "document.querySelector('.detail').textContent"), "Kö Håller jobben i ordning.");
    await key("Enter");
    assert.equal(await inFrame(1, "document.querySelector('.detail').textContent"), "");
  });

  await check("tabs: arrow keys switch panel and a hidden chart draws when it is shown", async () => {
    await open([visual("overview.html")]);
    await js("document.querySelector('iframe').focus()");
    await inFrame(0, "document.getElementById('tab-steps').focus()");
    await key("ArrowRight");
    await until(() => inFrame(0, "document.querySelectorAll('#panel-loss .area').length === 2"), "chart in the new tab, split at the missing day");
    assert.deepEqual(await inFrame(0, "[document.activeElement.id, document.getElementById('panel-steps').hidden]"), ["tab-loss", true]);
    await settled(0);
    assert.deepEqual((await inFrame(0, audit)).found, []);
    await capture("use-tabs");
  });

  const tipText = (index) => inFrame(index, "document.querySelector('.tip').innerText.replace(/\\s+/g, ' ')");

  await check("a total counts only the stacked bars, and missing days have none", async () => {
    await open([visual("total.html")]);
    await pointer(0, ".chart-plot", 0.3);
    assert.match(await tipText(0), /10 Total/);
    await pointer(0, ".chart-plot", 0.8);
    assert.doesNotMatch(await tipText(0), /Total/);
  });

  await check("a scatter chart keeps the y unit off the x axis", async () => {
    await open([visual("money.html")]);
    await pointer(0, ".chart-plot circle");
    assert.equal(await tipText(0), "Film $3 Pris 20 MB Storlek");
    assert.deepEqual(await inFrame(0, "[...document.querySelectorAll('.chart-plot text')].map((t) => t.textContent).filter((t) => /[234]0/.test(t) && t.includes('$'))"), []);
    assert.equal(await inFrame(0, "document.querySelector('.chart-table tbody tr').textContent.replace(/\\s/g, ' ')"), "Film20 MB$3");
  });

  await check("a series keeps its color, and a view its unit, when the filter changes", async () => {
    await open([visual("tones.html")]);
    const tones = () => inFrame(0, "Object.fromEntries([...document.querySelectorAll('.legend button')].map((b) => [b.textContent, b.querySelector('.key').dataset.tone]))");
    const before = await tones();
    await click(0, ".segments button:nth-child(2)");
    const after = await tones();
    assert.deepEqual([after["Väst"], after["Syd"]], [before["Väst"], before["Syd"]]);
    assert.ok(after["Ny"] && !Object.values(before).includes(after["Ny"]), JSON.stringify(after));
    await pointer(0, ".chart-plot", 0.1);
    assert.match(await tipText(0), /0 kr Väst/);
  });

  await check("a diagram in a hidden tab draws when shown, and many tabs wrap", async () => {
    await open([visual("hidden.html")]);
    assert.equal(await inFrame(0, "document.querySelectorAll('#p1 .wire').length"), 0, "nothing is laid out while hidden");
    await js("document.getElementById('root').style.setProperty('--column', '320px')");
    await click(0, "#t1");
    await until(() => inFrame(0, "document.querySelectorAll('#p1 .wire').length > 0"), "diagram");
    await settled(0);
    assert.deepEqual((await inFrame(0, audit)).found, []);
  });

  await check("a wide table scrolls inside its own frame on a phone, by keyboard too", async () => {
    await open([visual("c-six.html")]);
    await js("document.getElementById('root').style.setProperty('--column', '320px')");
    await sleep(150);
    await click(0, "[aria-label='Show as table']");
    const [narrowest, tab, page] = await inFrame(0, "(() => { const t = document.querySelector('.chart-table'); return [Math.min(...[...t.querySelectorAll('tbody td')].map((c) => c.offsetWidth)), t.tabIndex, document.documentElement.scrollWidth <= innerWidth]; })()");
    assert.ok(narrowest >= 44 && tab === 0 && page, JSON.stringify([narrowest, tab, page]));
  });

  await check("a large table of your own fits the column, and scrolls with its first column in place on a phone", async () => {
    await sweep(["table"]);
    await open([visual("table.html")]);
    const look = "(() => { const box = document.querySelector('.scrolls'); box.scrollLeft = 999; const first = box.querySelector('tbody th').getBoundingClientRect(); return { moved: box.scrollLeft > 0, tab: box.tabIndex, first: Math.round(first.left - box.getBoundingClientRect().left), page: document.documentElement.scrollWidth <= innerWidth }; })()";
    for (const [width, moved] of [[320, true], [736, false]]) {
      await js(`document.getElementById('root').style.setProperty('--column', '${width}px')`);
      await sleep(150);
      assert.deepEqual(await inFrame(0, look), { moved, tab: moved ? 0 : -1, first: 0, page: true }, `${width}`);
      await capture(`table-scrolled-${width}`);
    }
  });

  await check("a packed visual cannot reach the network, and older ones still can", async () => {
    requests.length = 0;
    await open([visual("leak.html"), visual("legacy.html")]);
    await until(() => requests.includes("/legacy-image"), "older visual's image");
    await sleep(200);
    assert.deepEqual(requests.filter((url) => url.startsWith("/leak")), []);
  });

  await check("Swedish text, numbers and dates", async () => {
    await open([visual("swedish.html")]);
    assert.equal(await inFrame(0, "document.querySelector('.chart-top .btn').getAttribute('aria-label')"), "Visa som tabell");
    await click(0, "#tab-loss");
    assert.match(await inFrame(0, "document.querySelector('#panel-loss .chart-plot svg').textContent"), /0,5.*9 nov/);
  });

  await check("one broken chart leaves the rest of the visual working", async () => {
    await open([visual("broken.html")]);
    assert.deepEqual(await inFrame(0, "[document.querySelectorAll('.wire').length > 0, document.querySelector('[data-chart]').innerText.trim().length > 0]"), [true, true]);
  });

  await check("labels are text, never markup", async () => {
    await open([visual("hostile.html")]);
    await pointer(0, ".chart-plot", 0.5);
    assert.deepEqual(await inFrame(0, "[window.hacked ?? null, document.querySelectorAll('img').length, document.querySelector('.tip strong').textContent.startsWith('<img')]"), [null, 0, true]);
  });

  await check("the packer explains mistakes instead of packing them", async () => {
    const refuse = async (kind, spec, expected) => {
      await fs.writeFile(path.join(temp, "bad.src"), typeof spec === "string" ? spec : fragment(kind, spec));
      const { status, stderr } = spawnSync("python3", [path.join(ROOT, "skills/visual/kit/build.py"), path.join(temp, "bad.src")], { encoding: "utf8" });
      assert.notEqual(status, 0);
      assert.match(stderr, expected);
      assert.doesNotMatch(stderr, /Traceback/);
    };
    await refuse("chart", { x: ["a", "b"], series: [{ name: "S", values: [1] }] }, /"S" has 1 values for 2 x positions/);
    await refuse("chart", { x: ["a"], series: [{ name: "S", values: ["1"] }] }, /only hold numbers and null/);
    await refuse("diagram", { nodes: [n("a", [0, 0]), n("b", [0, 0.5])] }, /overlap/);
    await refuse("diagram", { nodes: [n("a", [0, 0])], edges: [{ from: "a", to: "zz" }] }, /unknown node "zz"/);
    await refuse("diagram", { nodes: [n("a", [0, 0]), n("b", [1, 0]), n("c", [2, 0])], groups: [{ label: "G", nodes: ["a", "c"] }] }, /"b" sits inside group "G"/);
    await refuse("diagram", { nodes: [n("a", [0, 0], { icon: "unicorn" })] }, /unknown icon "unicorn"[\s\S]*Icons: alert/);
    for (const html of ['<script src="https://cdn.example/x.js"></script>', '<img src=" HTTPS://cdn.example/x.png">', '<img srcset="//cdn.example/x.png 2x">', '<object data="https://cdn.example/x"></object>', '<style>@import "https://cdn.example/x.css";</style>', '<p style="background:url( //cdn.example/x.png)">', '<script>fetch("https://cdn.example")</script>', '<script>import("https://cdn.example/x.js")</script>']) await refuse("", html, /work offline/);
    const host = (json, kind = "chart") => `<div data-${kind}><script type="application/json">${json}</script></div>`;
    await refuse("", "<div data-chart></div>", /chart has no <script type="application\/json">/);
    await refuse("", "<div data-diagram></div><p>x</p>" + host('{"x":["a"],"series":[{"name":"S","values":[1]}]}'), /diagram has no/);
    for (const [json, expected] of [["[]", /must be an object/], ['{"x":["a"],"series":[{"name":"S","values":[NaN]}]}', /NaN/], ['{"x":["a"],"series":["S"]}', /series/], ['{"x":"a","series":[{"name":"S","values":[1]}]}', /x must be a list/], ['{"type":"scatter","series":[{"name":"S","points":[1]}]}', /points like/], ['{"type":"scatter","series":[{"name":"S","points":[[true,1]]}]}', /points like/], ['{"x":["2026-99-99"],"series":[{"name":"S","values":[1]}]}', /2026-99-99/], ['{"x":["2026-11-02","2026-11-01"],"series":[{"name":"S","values":[1,2]}]}', /in order/], ['{"x":[1,1],"series":[{"name":"S","values":[1,2]}]}', /in order/], ['{"x":["a"],"series":[{"name":"S","values":[1]}],"reference":{"label":"M"}}', /reference/]]) await refuse("", host(json), expected);
    for (const [json, expected] of [["7", /must be an object/], ['{"nodes":[{"label":"A","at":[0,0]}]}', /id/], ['{"nodes":["a"]}', /nodes/], ['{"nodes":[{"id":"a","label":"A","at":[true,0]}]}', /"at"/], ['{"nodes":[{"id":"a","label":"A","at":[0,0]}],"edges":["a"]}', /edges/], ['{"nodes":[{"id":"a","label":"A","at":[0,0]}],"groups":[{"label":"G","nodes":7}]}', /group/]]) await refuse("", host(json, "diagram"), expected);
    await refuse("", '<i data-spark="5"></i>', /data-spark/);
    await refuse("", '<i data-spark="5,x"></i>', /data-spark/);
    for (const lang of ['sv"><b>', "sv_SE"]) assert.match(spawnSync("python3", [path.join(ROOT, "skills/visual/kit/build.py"), "flow", "--lang", lang], { encoding: "utf8" }).stderr, /--lang/);
    await refuse("", '<div data-chart><script type="application/json">{oops}</script></div>', /chart JSON/);
  });
});
