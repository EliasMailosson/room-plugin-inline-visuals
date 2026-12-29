// Import on the host side of the directive. The frame gets no SDK object.
export function readQuestion(event, iframe) {
  if (!iframe?.contentWindow || event.source !== iframe.contentWindow ||
      event.origin !== 'null' || iframe.ownerDocument.activeElement !== iframe) return null;
  const data = event.data;
  if (!data || data.type !== 'inline-vis:question' || data.version !== 1 ||
      typeof data.prompt !== 'string' || Object.keys(data).length !== 3) return null;
  const text = data.prompt.trim();
  if (!text || text.length > 500 || /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(data.prompt)) return null;
  return text;
}

// Bind only to an explicit host button next to the exact proposed text.
// Keep the thread id and prompt captured together by the owning directive.
export function appendConfirmedQuestion(composer, threadId, prompt) {
  const scope = composer?.scope;
  const owner = scope?.kind === 'thread' ? scope.threadId : scope?.kind === 'side-chat' ? scope.childThreadId : null;
  if (owner !== threadId) return false;
  try {
    composer.insert(prompt, {at: 'end', block: true});
  } catch {
    return false; // The draft can disappear while the question is open.
  }
  composer.focus();
  return true;
}
