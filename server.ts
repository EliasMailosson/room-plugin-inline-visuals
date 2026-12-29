// Based on the inline-vis plugin in Cloudroom (Apache-2.0) and BB (MIT), and changed since. See NOTICE.
// Reads the file behind a ::visual directive. The SDK confines the read to the thread's own root and host.
import path from "node:path";
import type { RoomPluginApi, StandardSchemaV1 } from "@cloudroom-dev/plugin-sdk";

export const MAX_PREVIEW_BYTES = 5 * 1024 * 1024;

export type PreviewSource = "workspace" | "thread-storage";

export interface PreviewInput {
  threadId: string;
  file: string;
  source?: string;
}

export type PreviewTarget =
  | { kind: "workspace"; environmentId: string; path: string }
  | { kind: "thread-storage"; threadId: string; path: string };

export type Preview =
  | { kind: "html"; file: string; source: PreviewSource; content: string }
  | {
      kind: "markdown";
      file: string;
      source: PreviewSource;
      content: string;
      document: { rootPath: string; threadId: string; target: PreviewTarget };
    };

// Hand-written schemas keep the plugin free of runtime dependencies.
function schema<T>(name: string, check: (value: unknown) => value is T): StandardSchemaV1<T, T> {
  return {
    "~standard": {
      version: 1,
      vendor: "inline-visuals",
      validate: (value) => (check(value) ? { value } : { issues: [{ message: `Invalid ${name}` }] }),
    },
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isInput = (value: unknown): value is PreviewInput =>
  isRecord(value) &&
  Object.keys(value).every((key) => key === "threadId" || key === "file" || key === "source") &&
  typeof value.threadId === "string" &&
  value.threadId.trim() !== "" &&
  typeof value.file === "string" &&
  (value.source === undefined || typeof value.source === "string");

const isPreview = (value: unknown): value is Preview =>
  isRecord(value) && (value.kind === "html" || value.kind === "markdown") && typeof value.content === "string";

export const inlineVisRpcContract = {
  preparePreview: {
    input: schema<PreviewInput>("preview request", isInput),
    output: schema<Preview>("preview", isPreview),
  },
};

export function previewKind(file: string): Preview["kind"] {
  const extension = file.endsWith("/") ? "" : path.posix.extname(file).toLowerCase();
  if (extension === ".html" || extension === ".htm") return "html";
  if (extension === ".md" || extension === ".markdown") return "markdown";
  throw new Error(`"file" must end with .html, .htm, .md, or .markdown, got ${JSON.stringify(file)}`);
}

export function normalizeFile(value: string): string {
  const raw = value.trim();
  if (!raw) throw new Error('"file" must be a non-empty string');
  if (raw.includes("\0")) throw new Error('"file" must not contain null bytes');
  if (/^[\\/]|^[a-z]:/i.test(raw)) throw new Error(`"file" must be source-relative, not absolute: ${raw}`);
  const posix = raw.replaceAll("\\", "/");
  if (posix.split("/").includes("..")) throw new Error(`"file" must not contain traversal segments: ${raw}`);
  const file = path.posix.normalize(posix);
  previewKind(file);
  return file;
}

function parseSource(value: string | undefined): PreviewSource {
  const source = value?.trim() ?? "workspace";
  if (source === "workspace" || source === "thread-storage") return source;
  throw new Error(`"source" must be workspace or thread-storage, got ${JSON.stringify(source)}`);
}

export function resolveContained(rootPath: string, file: string): string {
  const api = path.win32.isAbsolute(rootPath) && !path.posix.isAbsolute(rootPath) ? path.win32 : path.posix;
  const root = api.resolve(rootPath);
  const resolved = api.resolve(root, file);
  const relative = api.relative(root, resolved);
  if (!relative || relative === ".." || relative.startsWith(`..${api.sep}`) || api.isAbsolute(relative)) {
    throw new Error(`"file" must not escape its source: ${file}`);
  }
  return resolved;
}

async function locate(room: RoomPluginApi, threadId: string, source: PreviewSource, file: string) {
  if (source === "thread-storage") {
    const { storageRootPath, hostId } = await room.sdk.threads.storageLocation({ threadId });
    const target: PreviewTarget = { kind: "thread-storage", threadId, path: file };
    return { rootPath: storageRootPath, hostId, target };
  }
  const thread = await room.sdk.threads.get({ threadId, include: "environment" });
  const environment = "environment" in thread ? thread.environment : null;
  if (!environment?.path || !environment.hostId) {
    throw new Error("This thread has no live workspace, so its workspace files cannot be read.");
  }
  const target: PreviewTarget = { kind: "workspace", environmentId: environment.id, path: file };
  return { rootPath: environment.path, hostId: environment.hostId, target };
}

const isNotFound = (error: unknown) => isRecord(error) && error.status === 404;

export default function plugin(room: RoomPluginApi): void {
  room.rpc.register(inlineVisRpcContract, {
    async preparePreview(input): Promise<Preview> {
      const threadId = input.threadId.trim();
      const file = normalizeFile(input.file);
      const source = parseSource(input.source);
      const { rootPath, hostId, target } = await locate(room, threadId, source, file);
      const read = room.sdk.files.read({ path: resolveContained(rootPath, file), rootPath, hostId });
      const result = await read.catch((error: unknown) => {
        throw isNotFound(error) ? new Error(`Preview file not found: ${file}`) : error;
      });
      if (result.contentEncoding !== "utf8") throw new Error("Preview file is not valid UTF-8 text.");
      if (result.sizeBytes > MAX_PREVIEW_BYTES) {
        throw new Error(`Preview file is too large (${result.sizeBytes} bytes; max ${MAX_PREVIEW_BYTES}).`);
      }
      const { content } = result;
      return previewKind(file) === "html"
        ? { kind: "html", file, source, content }
        : { kind: "markdown", file, source, content, document: { rootPath, threadId, target } };
    },
  });
}
