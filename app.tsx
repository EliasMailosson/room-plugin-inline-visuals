// Based on the inline-vis plugin in Cloudroom (Apache-2.0) and BB (MIT), and changed since. See NOTICE.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  definePluginApp,
  experimental_Icon as Icon,
  Markdown,
  useComposer,
  useRoomNavigate,
  useRpc,
  type PluginMessageDirectiveProps,
} from "@cloudroom-dev/plugin-sdk/app";
import {
  clampHeight,
  DEFAULT_HEIGHT,
  fileUrl,
  frameDocument,
  MAX_HEIGHT,
  MIN_HEIGHT_CAP,
  parseHeight,
  recallHeight,
  rememberHeight,
  themeCss,
} from "./lib/frame";
import { appendConfirmedQuestion, readQuestion } from "./lib/host-question.mjs";
import type { inlineVisRpcContract, Preview } from "./server";

type LoadState = { status: "loading" } | { status: "ready"; preview: Preview } | { status: "error"; message: string };

function usePreview(threadId: string, file: string, source: string | undefined): LoadState {
  const rpc = useRpc<typeof inlineVisRpcContract>();
  const [state, setState] = useState<LoadState>({ status: "loading" });
  useEffect(() => {
    let active = true;
    const settle = (next: LoadState) => active && setState(next);
    rpc.call("preparePreview", { threadId, file, ...(source === undefined ? {} : { source }) }).then(
      (preview) => settle({ status: "ready", preview }),
      (error: unknown) => settle({ status: "error", message: error instanceof Error ? error.message : String(error) }),
    );
    return () => {
      active = false;
    };
  }, [rpc, threadId, file, source]);
  return state;
}

function Notice({ tone = "muted", title, children }: { tone?: "muted" | "error"; title: string; children: ReactNode }) {
  const colors =
    tone === "error" ? "border-destructive/40 bg-destructive/10 text-destructive" : "border-border bg-muted text-muted-foreground";
  return (
    <div role="alert" title={title} className={`my-2 rounded-md border px-3 py-2 text-sm ${colors}`}>
      {children}
    </div>
  );
}

function OpenButton({ file, onOpen, className = "" }: { file: string; onOpen: () => void; className?: string }) {
  return (
    <button
      type="button"
      aria-label={`Open ${file} in sidebar`}
      title="Open in sidebar"
      onClick={onOpen}
      className={`inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring ${className}`}
    >
      <Icon name="ExternalLink" aria-hidden className="size-3" />
    </button>
  );
}

// The panel speaks the language of the figure above it. build.py writes that as <section lang="…">.
const WORDS = {
  en: { proposed: "Suggested follow-up", add: "Add to draft", cancel: "Cancel", failed: "This thread's draft can't be reached from here. Select and copy the question instead." },
  sv: { proposed: "Föreslagen följdfråga", add: "Lägg i utkast", cancel: "Avbryt", failed: "Trådens utkast går inte att nå härifrån. Markera och kopiera frågan i stället." },
};
const wordsFor = (content: string) => (/<section lang="sv\b/.test(content) ? WORDS.sv : WORDS.en);

const questionButton =
  "min-h-9 cursor-pointer rounded-md px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11";

// Mounted only while a question is open, so other visuals don't re-render as the reader types.
function QuestionProposal({ threadId, prompt, words, onDone, onCancel }: { threadId: string; prompt: string; words: typeof WORDS.en; onDone: () => void; onCancel: () => void }) {
  const composer = useComposer();
  const [failed, setFailed] = useState(false);
  return (
    <div role="group" aria-label={words.proposed} className="mt-3 rounded-lg border border-border p-3 text-sm">
      <p dir="auto" className="m-0 select-text break-words text-foreground">
        {prompt}
      </p>
      {failed && (
        <p role="alert" className="m-0 mt-2 text-muted-foreground">
          {words.failed}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => (appendConfirmedQuestion(composer, threadId, prompt) ? onDone() : setFailed(true))}
          className={`${questionButton} bg-primary text-primary-foreground hover:opacity-90`}
        >
          {words.add}
        </button>
        <button type="button" onClick={onCancel} className={`${questionButton} text-muted-foreground hover:bg-state-hover hover:text-foreground`}>
          {words.cancel}
        </button>
      </div>
    </div>
  );
}

// Focus stays in a visual after any click, so it also takes a recent one to ask for something.
const justActed = () => navigator.userActivation?.isActive !== false;

const isHttpUrl = (value: unknown): value is string =>
  typeof value === "string" && URL.canParse(value) && /^https?:$/.test(new URL(value).protocol);

interface HtmlVisualProps {
  threadId: string;
  preview: Preview;
  heightKey: string;
  initialHeight: number;
  cap: number | undefined;
  onOpen: (() => void) | null;
}

function HtmlVisual({ threadId, preview, heightKey, initialHeight, cap, onOpen }: HtmlVisualProps) {
  const navigate = useRoomNavigate();
  const hostRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [srcDoc, setSrcDoc] = useState<string | null>(null);
  const [height, setHeight] = useState(initialHeight);
  const [question, setQuestion] = useState<string | null>(null);
  const words = wordsFor(preview.content);
  const { content, file, source } = preview;

  // Theme changes reach the live document by message, so the reader's choices survive them.
  useLayoutEffect(() => {
    const url = new URL(fileUrl(threadId, file, source), window.location.href).href;
    if (hostRef.current) setSrcDoc(frameDocument(content, url, themeCss(hostRef.current)));
    setQuestion(null);
  }, [threadId, content, file, source]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const frame = frameRef.current;
      if (!frame || event.source !== frame.contentWindow) return;
      const data: unknown = event.data;
      if (typeof data !== "object" || data === null || !("type" in data)) return;
      if (data.type === "inline-vis:size" && "height" in data) {
        const next = data.height;
        if (typeof next !== "number" || !Number.isFinite(next) || next <= 0) return;
        rememberHeight(heightKey, next);
        setHeight(next);
      } else if (data.type === "inline-vis:open" && "url" in data) {
        if (document.activeElement === frame && justActed() && isHttpUrl(data.url)) navigate.openUrl(data.url);
      } else {
        const prompt = readQuestion(event, frame);
        // The first proposal stays until the reader answers it.
        if (prompt !== null && justActed()) setQuestion((open) => open ?? prompt);
      }
    };
    const observer = new MutationObserver(() => {
      if (hostRef.current) frameRef.current?.contentWindow?.postMessage({ type: "inline-vis:theme", css: themeCss(hostRef.current) }, "*");
    });
    window.addEventListener("message", onMessage);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => {
      window.removeEventListener("message", onMessage);
      observer.disconnect();
    };
  }, [heightKey, navigate]);

  return (
    <div className="my-4">
      <div ref={hostRef} className="group relative" style={{ height: clampHeight(height, cap) }}>
        {srcDoc !== null && (
          <iframe
            ref={frameRef}
            title={`visual: ${file}`}
            srcDoc={srcDoc}
            sandbox="allow-scripts"
            className="block size-full border-0 bg-transparent"
          />
        )}
        {onOpen && (
          <OpenButton
            file={file}
            onOpen={onOpen}
            className="absolute top-1 right-1 bg-background opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
          />
        )}
      </div>
      <p aria-live="polite" className="sr-only">
        {question === null ? "" : `${words.proposed}: ${question}`}
      </p>
      {question !== null && (
        <QuestionProposal
          threadId={threadId}
          prompt={question}
          words={words}
          onDone={() => setQuestion(null)}
          onCancel={() => {
            setQuestion(null);
            frameRef.current?.focus();
          }}
        />
      )}
    </div>
  );
}

function Visual({ attributes, source, message, openWorkspaceFile }: PluginMessageDirectiveProps) {
  const file = attributes.file?.trim() ?? "";
  const area = attributes.source?.trim() || "workspace";
  const cap = parseHeight(attributes.height) ?? undefined;
  const heightKey = `${message.threadId}:${area}:${file}`;
  const state = usePreview(message.threadId, file, attributes.source);
  const estimate = recallHeight(heightKey) ?? cap ?? DEFAULT_HEIGHT;

  if (state.status === "error") {
    return (
      <Notice tone="error" title={source}>
        Failed to load {file}: {state.message}
      </Notice>
    );
  }
  if (state.status === "loading") {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label={`Loading visualization ${file}`}
        style={{ height: clampHeight(estimate, cap) }}
        className="my-4 w-full animate-pulse rounded-md bg-surface-selected"
      />
    );
  }

  const { preview } = state;
  const open = preview.source === "workspace" && openWorkspaceFile ? () => void openWorkspaceFile(preview.file) : null;
  if (preview.kind === "html") {
    return (
      <HtmlVisual threadId={message.threadId} preview={preview} heightKey={heightKey} initialHeight={estimate} cap={cap} onOpen={open} />
    );
  }
  return (
    <div className="my-2 overflow-hidden rounded-lg border border-border bg-background">
      <div className="flex items-center gap-2 border-b border-border px-3 py-1.5 text-xs text-muted-foreground">
        <span className="shrink-0 font-semibold">visual</span>
        <span className="min-w-0 flex-1 truncate opacity-70">{preview.file}</span>
        {open && <OpenButton file={preview.file} onOpen={open} />}
      </div>
      <div style={{ height: cap ?? DEFAULT_HEIGHT }} className="overflow-auto p-3">
        <Markdown content={preview.content} experimental_document={preview.document} />
      </div>
    </div>
  );
}

function VisualDirective(props: PluginMessageDirectiveProps) {
  const { attributes, source, message } = props;
  if (parseHeight(attributes.height) === null) {
    return (
      <Notice title={source}>
        visual height must be a whole number from {MIN_HEIGHT_CAP} to {MAX_HEIGHT} pixels.
      </Notice>
    );
  }
  if (!attributes.file?.trim()) {
    return (
      <Notice title={source}>
        visual requires a file attribute, e.g. <code>{'::visual{file="demo.html"}'}</code>
      </Notice>
    );
  }
  // A new thread, source or file is a new visual: nothing pending carries over.
  return <Visual key={JSON.stringify([message.threadId, attributes.source, attributes.file])} {...props} />;
}

export default definePluginApp((app) => {
  app.slots.messageDirective({ id: "visual", component: VisualDirective });
});
