// seedKey distributes objects evenly across root-level virtual directories when requested.
export function seedKey(index, directoryCount) {
  const filename = `report-${String(index).padStart(8, "0")}.txt`;
  if (directoryCount !== undefined) {
    return `folder-${index % directoryCount}/${filename}`;
  }
  return `backups/${Math.floor(index / 100)}/${filename}`;
}
