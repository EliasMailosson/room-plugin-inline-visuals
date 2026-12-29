// The plugin around a visual: sources, errors, height, theme, links and follow-up questions.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { audit, kit, lab, RESOURCES } from "./lab.mjs";

const older = await fs.readFile(
  path.join(RESOURCES, "app.asar.unpacked/node_modules/room-runtime/server/dist/builtin-plugins/inline-vis/skills/inline-vis/example.html"),
);
const sized = (bytes) => Buffer.concat([Buffer.from("<p>Stor fil</p><!--"), Buffer.alloc(bytes - 22, "x"), Buffer.from("-->")]);
const files = {
  "interactive.html": kit("interactive"),
  "flow.html": kit("flow"),
  "swedish.html": kit("interactive", "--lang", "sv"),
  "older.html": older,
  "link.html": '<a href="https://example.com/a">Länk</a> <a id="js" href="javascript:alert(1)">Skript</a>',
  "note.md": "# Anteckning",
  "limit.html": sized(5 * 1024 * 1024),
  "over.html": sized(5 * 1024 * 1024 + 1),
  "latin1.html": Buffer.from([0x3c, 0x70, 0x3e, 0xe5]),
};

await lab(files, async ({ call, capture, click, buttons, check, focusedLabel, focusSlider, askWithKeyboard, inFrame, js, key, mode, open, settled, text, until, visual }) => {
  await check("new and older HTML render from both sources, without exceptions", async () => {
    await open([visual("flow.html"), visual("flow.html", "workspace"), visual("older.html"), { file: "older.html" }]);
    assert.equal(await js("host.directiveId"), "visual");
    for (const index of [0, 1, 2, 3]) {
      await settled(index);
      assert.ok((await inFrame(index, "document.body.innerText.length")) > 60);
      assert.equal(await js(`document.querySelector('[data-visual="${index}"] iframe').getAttribute('sandbox')`), "allow-scripts");
    }
    assert.equal(await js("document.querySelectorAll('[aria-label^=\"Open \"]').length"), 2, "only workspace files open in the sidebar");
    await inFrame(2, "document.querySelectorAll('.tab')[1].click()");
    assert.equal(await inFrame(2, "document.getElementById('fix-2').hidden"), false);
    await capture("html-both-sources");
  });

  await check("Markdown, missing file, bad height, bad path and encoding give readable results", async () => {
    await open([visual("note.md"), visual("gone.html"), visual("flow.html", "thread-storage", { height: "50" }), visual("../flow.html"), visual("latin1.html"), {}]);
    assert.match(await text(0), /note\.md[\s\S]*# Anteckning/);
    assert.match(await text(1), /Failed to load gone\.html: Preview file not found: gone\.html/);
    assert.match(await text(2), /height must be a whole number from 120 to 2000/);
    assert.match(await text(3), /traversal/);
    assert.match(await text(4), /not valid UTF-8/);
    assert.match(await text(5), /requires a file attribute/);
    await capture("markdown-and-errors");
  });

  await check("a 5 242 880 byte file renders and one more byte is refused", async () => {
    await open([visual("limit.html"), visual("over.html")]);
    assert.equal(await inFrame(0, "document.body.innerText.trim()"), "Stor fil");
    assert.match(await text(1), /too large \(5242881 bytes; max 5242880\)/);
  });

  await check("a height caps the frame and the rest scrolls inside", async () => {
    await open([visual("older.html", "thread-storage", { height: "200" })]);
    await until(() => inFrame(0, "document.documentElement.scrollHeight > 300"), "content");
    assert.equal(await js("document.querySelector('iframe').offsetHeight"), 200);
  });

  await check("theme change with the slider focused keeps value and focus, and nothing is clipped", async () => {
    for (const [size, column] of [[14, 320], [16, 736], [20, 320], [20, 736]]) {
      await open([visual("interactive.html")]);
      await js(`document.body.style.font = '${size}px/1.5 var(--font-sans)'; document.getElementById('root').style.setProperty('--column', '${column}px'); host.show({thread:'A',visuals:[]})`);
      await js(`host.show({thread:'A',visuals:[${JSON.stringify(visual("interactive.html"))}]})`);
      await until(() => js("!!document.querySelector('iframe')"), "frame");
      await sleep(200);
      await focusSlider(0);
      await key("End");
      const state = () => inFrame(0, "({ n: fps.value, focus: document.activeElement.id, ink: getComputedStyle(document.querySelector('.visual')).color, series: getComputedStyle(document.documentElement).getPropertyValue('--chart-2'), size: getComputedStyle(document.querySelector('.visual')).fontSize })");
      const before = await state();
      await mode("dark");
      await until(async () => (await state()).ink !== before.ink, "palette");
      const after = await state();
      assert.deepEqual([after.n, after.focus, after.size], ["24", "fps", `${size}px`]);
      assert.notEqual(after.series, before.series);
      assert.equal(await js("document.activeElement.tagName"), "IFRAME");
      const collapsed = await js("document.querySelector('iframe').offsetHeight");
      await askWithKeyboard(0);
      await inFrame(0, "document.getElementById('follow').open = true");
      await until(async () => (await js("document.querySelector('iframe').offsetHeight")) > collapsed, "taller frame");
      await settled(0);
      assert.ok((await js("document.querySelector('iframe').offsetHeight")) > collapsed);
      const clipped = await inFrame(0, "[...document.querySelectorAll('.visual *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > innerWidth + 1 || r.left < -1 || r.bottom > innerHeight + 1) }).map((e) => e.tagName + '#' + e.id)");
      assert.deepEqual(clipped, []);
      assert.equal(await js("document.getElementById('root').scrollWidth <= document.getElementById('root').offsetWidth"), true);
      if (size !== 14) await capture(`theme-dark-${size}px-${column}`);
      await mode("light");
    }
  });

  await check("confirming by keyboard adds the exact question once and keeps text and attachments", async () => {
    await open([visual("interactive.html")]);
    await capture("question-before");
    await askWithKeyboard(0);
    const question = "What does the camera miss at 8 frames per second?";
    assert.ok((await text(0)).includes(question));
    assert.equal(await inFrame(0, "document.body.innerText.includes(question.textContent)"), false, "the question is shown once");
    await capture("question-panel");
    assert.equal(await js("host.drafts.A.text"), "Redan skrivet i A", "nothing is added before confirmation");
    for (let i = 0; i < 5 && (await focusedLabel()) !== "Add to draft"; i++) await key("Tab");
    assert.equal(await focusedLabel(), "Add to draft");
    await key("Enter");
    await until(async () => (await buttons(0)) === "", "panel closes");
    assert.deepEqual(await js("host.drafts.A"), { text: `Redan skrivet i A\n\n${question}`, attachments: ["bild.png"] });
    assert.deepEqual(await js("[host.log.focused, host.log.submits, host.drafts.B.text]"), [["A"], 0, "Redan skrivet i B"]);
    assert.equal(await focusedLabel(), "composer");
  });

  await check("cancelling by keyboard leaves the draft alone and returns focus to the visual", async () => {
    await open([visual("interactive.html")]);
    await askWithKeyboard(0);
    for (let i = 0; i < 6 && (await focusedLabel()) !== "Cancel"; i++) await key("Tab");
    await key(" ");
    await until(async () => (await buttons(0)) === "", "panel closes");
    assert.deepEqual(await js("[host.drafts.A.text, host.log.focused.length, host.log.submits]"), ["Redan skrivet i A", 0, 0]);
    assert.equal(await focusedLabel(), "IFRAME");
    await askWithKeyboard(0);
  });

  await check("the panel speaks the language of its figure", async () => {
    await open([visual("swedish.html")]);
    await focusSlider(0);
    await key("Tab");
    await key("Enter");
    await until(async () => (await buttons(0)) === "Lägg i utkast,Avbryt", "Swedish panel");
  });

  await check("two frames keep separate questions, and an open one is never replaced", async () => {
    await open([visual("interactive.html"), visual("interactive.html", "workspace")]);
    await askWithKeyboard(0);
    assert.equal(await buttons(1), "");
    await focusSlider(1);
    await key("Home");
    await askWithKeyboard(1);
    assert.match(await text(0), /at 8 frames/);
    assert.match(await text(1), /at 2 frames/);
    await click(0, "#rate");
    await inFrame(0, "parent.postMessage({type:'inline-vis:question',version:1,prompt:'Ersatt?'},'*')");
    await sleep(150);
    assert.match(await text(0), /at 8 frames/);
    await js("document.querySelector('[data-visual=\"1\"] [role=group] button').click()");
    await until(async () => (await buttons(1)) === "", "second closes");
    assert.equal(await buttons(0), "Add to draft,Cancel");
    assert.match(await js("host.drafts.A.text"), /at 2 frames per second\?$/);
    assert.equal(await js("host.log.submits"), 0);
  });

  await check("switching thread drops the question, and a foreign draft is never written", async () => {
    await open([visual("interactive.html")]);
    await askWithKeyboard(0);
    await js(`host.show({ thread: "B", visuals: ${JSON.stringify([visual("interactive.html")])} })`);
    await until(async () => (await buttons(0)) === "", "question dropped");
    await until(() => js("!!document.querySelector('iframe')"), "frame in B");
    await sleep(150);
    assert.deepEqual(await js("[host.drafts.A.text, host.drafts.B.text]"), ["Redan skrivet i A", "Redan skrivet i B"]);
    await askWithKeyboard(0);
    await js(`host.setScope({ kind: "thread", threadId: "A" })`);
    await js(`host.show({ thread: "B", visuals: ${JSON.stringify([visual("interactive.html")])} })`);
    await js("document.querySelector('[role=group] button').click()");
    await until(async () => /Select and copy/.test(await text(0)), "fallback text");
    assert.equal(await js("host.drafts.B.text"), "Redan skrivet i B");
    assert.match(await text(0), /at 8 frames/);
  });

  await check("unfocused, malformed and extended question messages are ignored", async () => {
    await open([visual("interactive.html")]);
    await js("document.getElementById('composer').focus()");
    const post = (data) => inFrame(0, `parent.postMessage(${JSON.stringify(data)}, "*")`);
    const valid = { type: "inline-vis:question", version: 1, prompt: "Varför?" };
    await post(valid);
    await js("document.querySelector('iframe').focus()");
    for (const patch of [{ version: 2 }, { prompt: " " }, { prompt: "a\nb" }, { prompt: "a".repeat(501) }, { threadId: "B" }]) await post({ ...valid, ...patch });
    await sleep(200);
    assert.equal(await buttons(0), "");
  });

  await check("a question needs a fresh click, not just focus", async () => {
    await open([visual("interactive.html")]);
    await js("document.querySelector('iframe').focus()");
    await inFrame(0, "parent.postMessage({ type: 'inline-vis:question', version: 1, prompt: 'Oombedd?' }, '*')");
    await sleep(200);
    assert.equal(await buttons(0), "");
    await js("document.getElementById('composer').focus()");
    await click(0, "#follow summary");
    await until(async () => (await buttons(0)) !== "", "question after a mouse click");
  });

  await check("the question panel and errors use the plugin's styles, are readable, and are announced", async () => {
    await open([visual("interactive.html"), visual("gone.html"), visual("flow.html", "thread-storage", { height: "50" }), visual("note.md", "workspace")]);
    const region = "document.querySelector('[data-visual=\"0\"] [aria-live]')";
    assert.equal(await js(`${region}.textContent`), "", "the live region is there before the question");
    await js(`void (window.region = ${region})`);
    await click(0, "#follow summary");
    await until(async () => (await buttons(0)) !== "", "question");
    assert.ok(await js(`window.region === ${region} && window.region.textContent.includes("What does the camera miss")`));
    assert.notEqual(await js("getComputedStyle(document.querySelector('[role=group]')).borderTopWidth"), "0px");
    await js("document.getElementById('composer').remove()");
    for (const theme of ["light", "dark"]) {
      await mode(theme);
      for (const width of [736, 320]) {
        await js(`document.getElementById('root').style.setProperty('--column', '${width}px')`);
        await sleep(80);
        assert.deepEqual((await js(audit)).found, [], `${theme} ${width}`);
      }
    }
  });

  await check("a lost composer falls back to copying, and a side chat gets its own draft", async () => {
    await open([visual("interactive.html")]);
    await click(0, "#follow summary");
    await until(async () => (await buttons(0)) !== "", "question");
    await js("host.breakComposer()");
    await js("document.querySelector('[role=group] button').click()");
    await until(async () => /Select and copy/.test(await text(0)), "fallback text");
    await open([visual("interactive.html")]);
    await js("host.setScope({ kind: 'side-chat', projectId: 'p', parentThreadId: 'B', tabId: 't', childThreadId: 'A' })");
    await click(0, "#follow summary");
    await until(async () => (await buttons(0)) !== "", "question");
    await js("document.querySelector('[role=group] button').click()");
    await until(async () => /at 8 frames per second\?$/.test(await js("host.drafts.A.text")), "side chat draft");
  });

  await check("a visual without a question does not listen to the draft", async () => {
    await open([visual("interactive.html"), visual("flow.html")]);
    assert.equal(await js("host.composerReads()"), 0);
  });

  await check("a clicked web link opens through the host and a script link does not", async () => {
    await open([visual("link.html")]);
    const box = await js("(({x,y}) => ({x,y}))(document.querySelector('iframe').getBoundingClientRect())");
    const link = await inFrame(0, "(({x,y,height}) => ({x:x+4,y:y+height/2}))(document.querySelector('a').getBoundingClientRect())");
    for (const type of ["mousePressed", "mouseReleased"]) await call("Input.dispatchMouseEvent", { type, x: box.x + link.x, y: box.y + link.y, button: "left", clickCount: 1 });
    await until(() => js("host.log.opened.length"), "link");
    await inFrame(0, "parent.postMessage({type:'inline-vis:open',url:'javascript:alert(1)'},'*')");
    await sleep(100);
    assert.deepEqual(await js("host.log.opened"), ["https://example.com/a"]);
  });
});
