import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { test } from "node:test";
import { createFakePluginHost, experimental_scanPublicSdkOnly, makeThreadResponse } from "@cloudroom-dev/plugin-sdk/testing";
import plugin, { MAX_PREVIEW_BYTES, resolveContained, type Preview } from "../server.ts";

const ROOT = path.resolve(import.meta.dirname, "..");

async function host(read: Record<string, unknown> = {}) {
  const environment = { id: "env_1", path: "/repo", hostId: "host_1" };
  const { bb, harness } = createFakePluginHost({
    pluginId: "inline-visuals",
    sdk: {
      threads: {
        get: async () => ({ ...makeThreadResponse({ id: "thr_1" }), environment }),
        storageLocation: async () => ({ storageRootPath: "/storage/thr_1", hostId: "host_1" }),
      },
      files: { read: async () => ({ content: "<p>Hej</p>", contentEncoding: "utf8", sizeBytes: 10, ...read }) },
    } as never,
  });
  await plugin(bb as never);
  const preview = (input: object) => harness.behavior.callRpc("preparePreview", { threadId: "thr_1", ...input }) as Promise<Preview>;
  return { harness, preview };
}

test("reads each source under its own root, and defaults to the workspace", async () => {
  const { harness, preview } = await host();
  assert.equal((await preview({ file: "a/b.html" })).source, "workspace");
  assert.equal((await preview({ file: "./b.HTM", source: "thread-storage" })).kind, "html");
  assert.deepEqual(
    harness.inspection.sdk.callsTo("files.read").map(([args]) => args),
    [
      { path: "/repo/a/b.html", rootPath: "/repo", hostId: "host_1" },
      { path: "/storage/thr_1/b.HTM", rootPath: "/storage/thr_1", hostId: "host_1" },
    ],
  );
});

test("Markdown carries the document target its links resolve against", async () => {
  const { preview } = await host();
  const result = await preview({ file: "notes.MD", source: "thread-storage" });
  assert.deepEqual(result.kind === "markdown" && result.document, {
    rootPath: "/storage/thr_1",
    threadId: "thr_1",
    target: { kind: "thread-storage", threadId: "thr_1", path: "notes.MD" },
  });
});

test("refuses unsafe paths, wrong types and unknown sources before reading", async () => {
  const { harness, preview } = await host();
  for (const file of ["", "/etc/a.html", "\\a.html", "C:\\a.html", "../a.html", "a/../../b.html", "a\\..\\b.html", "a\0.html", "a.svg", "a.html/"]) {
    await assert.rejects(preview({ file }), /"file"/, JSON.stringify(file));
  }
  await assert.rejects(preview({ file: "a.html", source: "home" }), /"source"/);
  await assert.rejects(preview({ file: "a.html", extra: 1 }));
  assert.equal(harness.inspection.sdk.callsTo("files.read").length, 0);
  assert.throws(() => resolveContained("/repo", ".."), /escape/);
});

test("accepts exactly 5 MiB of UTF-8 and explains every other failure", async () => {
  await (await host({ sizeBytes: MAX_PREVIEW_BYTES })).preview({ file: "a.html" });
  await assert.rejects((await host({ sizeBytes: MAX_PREVIEW_BYTES + 1 })).preview({ file: "a.html" }), /too large \(5242881 bytes; max 5242880\)/);
  await assert.rejects((await host({ contentEncoding: "base64" })).preview({ file: "a.html" }), /not valid UTF-8/);
  const { harness, preview } = await host();
  harness.sdk.stub("files.read", async () => Promise.reject(Object.assign(new Error("HTTP 404"), { status: 404 })));
  await assert.rejects(preview({ file: "gone.html" }), /Preview file not found: gone\.html/);
});

test("uses only the public SDK and packs only the intended files", async () => {
  const scan = experimental_scanPublicSdkOnly(ROOT, { allow: [/^@cloudroom-dev\/plugin-sdk(\/.*)?$/, /^react(-dom)?(\/client|\/jsx-runtime)?$/, /^rolldown$/] });
  assert.deepEqual([scan.violations, scan.privateDependencies], [[], []]);
  const [pack] = JSON.parse(execFileSync("npm", ["pack", "--dry-run", "--json", "--offline", "--ignore-scripts"], { cwd: ROOT, encoding: "utf8" }));
  const files: string[] = pack.files.map((entry: { path: string }) => entry.path);
  assert.deepEqual(
    files.filter((file) => !file.startsWith("dist/")).sort(),
    [
      "LICENSE", "NOTICE", "PLUGIN_OVERVIEW.md", "README.md", "app.tsx", "lib/frame.ts", "lib/host-question.d.mts", "lib/host-question.mjs", "package.json", "server.ts",
      "skills/visual/SKILL.md", "skills/visual/kit/build.py",
      ...["architecture", "bars", "chart", "comparison", "flow", "interactive", "overview", "timeline"].map((name) => `skills/visual/kit/templates/${name}.html`),
      "skills/visual/kit/visual.css", "skills/visual/kit/visual.js", "skills/visual/kit/icons.json",
    ].sort(),
  );
});
