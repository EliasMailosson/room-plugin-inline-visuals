// Stands in for Cloudroom around the built dist/app.js: two threads, their drafts, and the directive slot.
import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { createRoot } from "react-dom/client";

const ThreadContext = React.createContext("A");
const log = { opened: [], submits: 0, focused: [] };
const drafts = {
  A: { text: "Redan skrivet i A", attachments: ["bild.png"] },
  B: { text: "Redan skrivet i B", attachments: [] },
};
let scopeOverride = null;
let broken = false;
let composerReads = 0;

const composerFor = (threadId) => ({
  scope: scopeOverride ?? { kind: "thread", threadId },
  insert(text, options) {
    if (broken) throw new Error("This composer is no longer available.");
    if (options?.at !== "end" || options.block !== true) throw new Error("unexpected insert options");
    drafts[threadId].text += `\n\n${text}`;
  },
  focus() {
    log.focused.push(threadId);
    document.getElementById("composer").focus();
  },
  submit: () => log.submits++,
});

const rpc = {
  async call(method, input) {
    const response = await fetch(`/rpc/${method}`, { method: "POST", body: JSON.stringify(input) });
    const body = await response.json();
    if (!response.ok) throw new Error(body.message);
    return body;
  },
};
const navigate = { openUrl: (url) => log.opened.push(url) };
let directive;

globalThis.__roomPluginRuntime = {
  react: React,
  jsxRuntime,
  pluginSdkApp: {
    definePluginApp: (setup) => setup({ slots: { messageDirective: (registration) => (directive = registration) } }),
    experimental_Icon: () => null,
    Markdown: ({ content }) => <pre data-markdown>{content}</pre>,
    useComposer: () => {
      composerReads++;
      return composerFor(React.useContext(ThreadContext));
    },
    useRoomNavigate: () => navigate,
    useRpc: () => rpc,
  },
};

let show;
function Page() {
  const [{ thread, visuals }, set] = React.useState({ thread: "A", visuals: [] });
  show = set;
  const Directive = directive.component;
  return (
    <ThreadContext.Provider value={thread}>
      {visuals.map((attributes, index) => (
        <div key={index} data-visual={index} data-room-plugin="inline-visuals">
          <Directive
            attributes={attributes}
            source={`::visual${JSON.stringify(attributes)}`}
            message={{ id: `m${index}`, threadId: thread, turnId: null, projectId: null }}
            openWorkspaceFile={() => true}
          />
        </div>
      ))}
      <textarea id="composer" aria-label="Utkast" />
    </ThreadContext.Provider>
  );
}

await import("/app.js");
createRoot(document.getElementById("root")).render(<Page />);
globalThis.host = {
  log,
  drafts,
  directiveId: directive.id,
  show: (state) => show(state),
  setScope: (scope) => (scopeOverride = scope),
  breakComposer: () => (broken = true),
  composerReads: () => composerReads,
};
