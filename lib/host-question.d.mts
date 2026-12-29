import type { PluginComposerApi } from "@cloudroom-dev/plugin-sdk/app";

export function readQuestion(event: MessageEvent, iframe: HTMLIFrameElement | null): string | null;
export function appendConfirmedQuestion(composer: PluginComposerApi, threadId: string, prompt: string): boolean;
