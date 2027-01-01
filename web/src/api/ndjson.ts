import { responseProblem } from "./client";

/** streamNDJSON reads bounded, cancellable S3 scan events without buffering the stream. */
export async function streamNDJSON(
  path: string,
  input: unknown,
  signal: AbortSignal,
  label: string,
  onEvent: (event: Record<string, unknown>) => void,
): Promise<void> {
  const response = await fetch(new URL(path, document.baseURI), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
    signal,
  });
  if (!response.ok) throw await responseProblem(response);
  if (!response.body)
    throw new Error(`${label} response does not support streaming`);

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const maxLineLength = 8 * 1024 * 1024;
  let pending = "";
  let completed = false;

  // handleLine validates each event and rejects data after the stream ends.
  function handleLine(line: string) {
    if (!line.trim()) return;
    const value: unknown = JSON.parse(line);
    if (!value || typeof value !== "object" || !("type" in value))
      throw new Error(`invalid ${label} stream event`);
    if (completed)
      throw new Error(`unexpected ${label} event after completion`);
    const event = value as Record<string, unknown>;
    if (event.type === "done") {
      completed = true;
      return;
    }
    if (event.type === "error")
      throw new Error(
        typeof event.message === "string"
          ? event.message
          : `cannot ${label} objects`,
      );
    onEvent(event);
  }

  // consumeLines leaves a partial event in the buffer for the next chunk.
  function consumeLines() {
    let newline = pending.indexOf("\n");
    while (newline !== -1) {
      if (newline > maxLineLength)
        throw new Error(`${label} event is too large`);
      handleLine(pending.slice(0, newline));
      pending = pending.slice(newline + 1);
      newline = pending.indexOf("\n");
    }
    if (pending.length > maxLineLength)
      throw new Error(`${label} event is too large`);
  }

  let finished = false;
  try {
    while (true) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      if (done) break;
      pending += decoder.decode(value, { stream: true });
      consumeLines();
    }
    pending += decoder.decode();
    consumeLines();
    if (pending.trim()) handleLine(pending);
    signal.throwIfAborted();
    if (!completed) throw new Error(`${label} stream ended before completion`);
    finished = true;
  } finally {
    if (!finished) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
