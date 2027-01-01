import { seedKey } from "./seed-keys.mjs";

// Only seed-shaped keys are subject to layout matching; unrelated objects are ignored.
const seedPattern = /^(?:folder-\d+|backups\/\d+)\/report-\d{8,}\.txt$/;

// seedIndex recovers a deterministic seed index only when the full key matches the selected layout.
export function seedIndex(key, directoryCount) {
  const match = /(?:^|\/)report-(\d{8,})\.txt$/.exec(key);
  if (!match) return null;

  const index = Number(match[1]);
  if (!Number.isSafeInteger(index) || seedKey(index, directoryCount) !== key)
    return null;

  return index;
}

// scanSeedIndices consumes streamed search batches without retaining all object metadata in memory.
// It requires a final done event: a truncated search must never be mistaken for a complete inventory.
export async function scanSeedIndices(body, directoryCount, onIndex) {
  let found = 0;
  const { scanned } = await scanKeys(body, (key) => {
    const index = seedIndex(key, directoryCount);
    if (index === null) {
      if (seedPattern.test(key))
        throw new Error(
          "existing seeded objects do not match SEED_DIRECTORY_COUNT",
        );
      return;
    }
    onIndex(index);
    found++;
  });
  return { scanned, found };
}

export async function scanKeys(body, onKey) {
  if (!body) throw new Error("Garage search returned no response body");

  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finished = false;
  let scanned = 0;

  function processLine(line) {
    if (!line.trim()) return;
    if (finished)
      throw new Error("unexpected Garage search event after completion");
    const event = JSON.parse(line);
    if (event.type === "error")
      throw new Error(event.message || "Garage search failed");
    if (event.type === "done") {
      finished = true;
      return;
    }
    if (finished || event.type !== "batch" || !Array.isArray(event.items))
      throw new Error("unexpected Garage search event");

    scanned += event.scanned || 0;
    for (const object of event.items) {
      if (typeof object.key !== "string") throw new Error("Missing object key");
      onKey(object.key);
    }
  }

  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let end;
      while ((end = buffer.indexOf("\n")) !== -1) {
        processLine(buffer.slice(0, end));
        buffer = buffer.slice(end + 1);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) processLine(buffer);
    if (!finished) throw new Error("Garage search ended before completion");
    return { scanned };
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}
