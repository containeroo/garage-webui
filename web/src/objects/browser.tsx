import { fetchS3 } from "../s3/request";
import { ObjectAction, PreviewKind } from "../api/domain";
import { useQuestions } from "../ui/questions";
import { errorMessage } from "../api/client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ChevronRight,
  Home,
  Search,
  UploadCloud,
  X,
  CheckSquare,
  CircleAlert,
  CircleCheck,
  CircleX,
  Copy,
  Download,
  Eye,
  File,
  Folder,
  Info,
  HardDrive,
  LoaderCircle,
  MoveRight,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { Empty } from "../ui/empty";
import {
  copyObject,
  deleteObject,
  listObjects,
  streamSearchObjects,
  streamFolderStatistics,
  type FolderStatistics,
  prepareOperation,
  signDirectOperation,
  type ObjectItem,
  type ObjectPage,
} from "../s3/client";
import { formatBinaryBytes as formatBytes } from "../lib/format";
import { startDeletion } from "../operations/jobs";
import { searchPageItems } from "./search-results";
import type { BucketUsage } from "../buckets/use-bucket-usage";

const emptyPage: ObjectPage = { items: [], folders: [], nextToken: "" };

// ObjectPreview hides stale previews when the selection changes.
function ObjectPreview({
  preview,
  item,
}: {
  /** Authorized preview metadata, when a preview has been requested. */
  preview?: Preview;
  /** Selected object. */
  item: ObjectItem;
}) {
  if (preview?.key !== item.key) return <File size={48} strokeWidth={1.3} />;
  switch (preview.kind) {
    case PreviewKind.Image:
      return <img src={preview.url} alt={item.key} />;
    case PreviewKind.Video:
      return <video src={preview.url} controls />;
    case PreviewKind.Audio:
      return <audio src={preview.url} controls />;
    case PreviewKind.Text:
      return <pre>{preview.content}</pre>;
    default:
      return <File size={48} strokeWidth={1.3} />;
  }
}
/** An ordering available for objects on the current page. */
type SortMode = "name" | "size" | "modified";

/** The active object's signed preview and optional bounded text content. */
type Preview = {
  /** Short-lived authorized URL for this browser operation. */
  url: string;
  /** Complete object key, including any folder prefix. */
  key: string;
  /** Safe inline preview format, or an external-file fallback. */
  kind: PreviewKind;
  /** Fetched text content for a bounded inline preview. */
  content?: string;
};

// previewKind maps a bounded set of safe formats to inline displays.
function previewKind(key: string): Preview["kind"] {
  const extension = key.split(".").at(-1)?.toLowerCase();
  if (
    ["jpg", "jpeg", "png", "gif", "webp", "svg", "avif"].includes(
      extension || "",
    )
  )
    return PreviewKind.Image;
  if (["mp4", "webm"].includes(extension || "")) return PreviewKind.Video;
  if (["mp3", "wav", "ogg"].includes(extension || "")) return PreviewKind.Audio;
  if (
    ["txt", "md", "json", "csv", "log", "yaml", "yml"].includes(extension || "")
  )
    return PreviewKind.Text;
  return PreviewKind.External;
}

// compareItems sorts only the displayed page, not unvisited S3 pages.
function compareItems(a: ObjectItem, b: ObjectItem, sort: SortMode): number {
  if (sort === "size") return a.size - b.size || a.key.localeCompare(b.key);
  if (sort === "modified")
    return a.modified.localeCompare(b.modified) || a.key.localeCompare(b.key);
  return a.key.localeCompare(b.key);
}

// BucketObjects displays folders and one page of objects in a selected bucket.
export function BucketObjects({
  bucketId,
  canDelete,
  enabled,
  refreshVersion,
  bucketUsage,
  onFolderChange,
  onOpenOperations,
  onUpload,
  directTransfersEnabled = false,
}: {
  /** Identifier or accessible alias of the bucket being managed. */
  bucketId: string;
  /** Whether mutation controls should be offered; Garage still enforces actual permissions. */
  canDelete: boolean;
  /** Whether direct S3 operations are configured for this deployment. */
  enabled: boolean;
  /** Owner-controlled counter that invalidates the displayed listing. */
  refreshVersion: number;
  /** Optional Garage Admin API totals for the bucket root. */
  bucketUsage?: BucketUsage;
  /** Reports the newly selected folder prefix to the owner. */
  onFolderChange?: (prefix: string) => void;
  /** Opens the persisted background-deletion status screen. */
  onOpenOperations?: () => void;
  /** Opens the file-upload dialog for the selected folder. */
  onUpload?: () => void;
  /** Exposes optional signed downloads when a public S3 endpoint exists. */
  directTransfersEnabled?: boolean;
}) {
  const { confirm, prompt } = useQuestions();
  const [page, setPage] = useState<ObjectPage>(emptyPage);
  const [prefix, setPrefix] = useState("");
  const [query, setQuery] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [sort, setSort] = useState<SortMode>("name");
  const [descending, setDescending] = useState(false);
  const [history, setHistory] = useState<string[]>([]);
  const [token, setToken] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [selectedFolders, setSelectedFolders] = useState<string[]>([]);
  const [deletionProgress, setDeletionProgress] = useState("");
  const [deletionError, setDeletionError] = useState("");
  const [loading, setLoading] = useState(false);
  const [scanned, setScanned] = useState(0);
  const [searchBatches, setSearchBatches] = useState<ObjectItem[][]>([]);
  const [searchMatches, setSearchMatches] = useState(0);
  const [searchCancelled, setSearchCancelled] = useState(false);
  const [searchPage, setSearchPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [activeItem, setActiveItem] = useState<ObjectItem>();
  const [activeFolder, setActiveFolder] = useState("");
  const [folderStatistics, setFolderStatistics] = useState<FolderStatistics>();
  const [calculatedFolders, setCalculatedFolders] = useState<
    Record<string, FolderStatistics>
  >({});
  const [folderStatisticsState, setFolderStatisticsState] = useState<
    "idle" | "running" | "complete" | "cancelled" | "failed"
  >("idle");
  const [folderStatisticsError, setFolderStatisticsError] = useState("");
  const [preview, setPreview] = useState<Preview>();
  const [version, setVersion] = useState(0);
  const folderStatisticsRequest = useRef<AbortController | null>(null);
  const previewRequest = useRef<AbortController | null>(null);
  const searchRequest = useRef<AbortController | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  useEffect(() => () => previewRequest.current?.abort(), []);
  useEffect(() => () => folderStatisticsRequest.current?.abort(), []);

  // clearPreview cancels a preview belonging to a deselected object or folder.
  function clearPreview() {
    previewRequest.current?.abort();
    setPreview(undefined);
  }

  /** clearFolderDetails cancels work that belongs to a deselected virtual folder. */
  function clearFolderDetails() {
    folderStatisticsRequest.current?.abort();
    setActiveFolder("");
    setFolderStatistics(undefined);
    setFolderStatisticsState("idle");
    setFolderStatisticsError("");
  }

  /** showFolderDetails selects a folder without navigating or starting an expensive scan. */
  function showFolderDetails(folder: string) {
    clearFolderDetails();
    setActiveItem(undefined);
    clearPreview();
    setActiveFolder(folder);
    const cached = calculatedFolders[folder];
    if (cached) {
      setFolderStatistics(cached);
      setFolderStatisticsState("complete");
    }
  }

  /** calculateFolderStatistics streams cumulative totals until done or cancelled. */
  async function calculateFolderStatistics() {
    if (!activeFolder || folderStatisticsState === "running") return;
    const controller = new AbortController();
    folderStatisticsRequest.current = controller;
    setFolderStatistics(undefined);
    setFolderStatisticsError("");
    setFolderStatisticsState("running");
    const folder = activeFolder;
    let latest: FolderStatistics | undefined;
    try {
      await streamFolderStatistics(
        bucketId,
        folder,
        controller.signal,
        (totals) => {
          if (!controller.signal.aborted) {
            latest = totals;
            setFolderStatistics(totals);
          }
        },
      );
      if (!controller.signal.aborted) {
        if (latest) {
          const complete = latest;
          setCalculatedFolders((current) => ({
            ...current,
            [folder]: complete,
          }));
        }
        setFolderStatisticsState("complete");
      }
    } catch (cause) {
      if (!controller.signal.aborted) {
        setFolderStatisticsError(errorMessage(cause));
        setFolderStatisticsState("failed");
      }
    }
  }

  const listPrefix = prefix;
  const visibleItems = useMemo(() => {
    const items = appliedQuery
      ? searchPageItems(searchBatches, searchPage)
      : [...page.items];
    items.sort((a, b) => compareItems(a, b, sort));
    return descending ? items.reverse() : items;
  }, [appliedQuery, searchBatches, searchPage, page.items, sort, descending]);
  const resultCount = appliedQuery ? searchMatches : page.items.length;

  // load fetches the selected folder and page directly from S3.
  const load = useCallback(
    async (continuation: string, signal?: AbortSignal) => {
      if (!enabled) return;
      setLoading(true);
      setError("");
      try {
        const result = await listObjects(
          bucketId,
          listPrefix,
          continuation,
          signal,
        );
        if (!signal?.aborted) setPage(result);
      } catch (cause) {
        if (!signal?.aborted) setError(errorMessage(cause));
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [bucketId, enabled, listPrefix],
  );

  useEffect(() => {
    const controller = new AbortController();
    if (!appliedQuery) {
      void load(token, controller.signal);
    } else {
      searchRequest.current = controller;
      setLoading(true);
      setError("");
      setScanned(0);
      setSearchCancelled(false);
      setSearchPage(0);
      setPage(emptyPage);
      setSearchBatches([]);
      setSearchMatches(0);
      void (async () => {
        try {
          await streamSearchObjects(
            bucketId,
            prefix,
            appliedQuery,
            controller.signal,
            (batch) => {
              if (controller.signal.aborted) return;
              if (batch.items.length) {
                setSearchBatches((previous) => [...previous, batch.items]);
                setSearchMatches((previous) => previous + batch.items.length);
              }
              setScanned((previous) => previous + batch.scanned);
            },
          );
        } catch (cause) {
          if (!controller.signal.aborted) setError(errorMessage(cause));
        } finally {
          if (!controller.signal.aborted) setLoading(false);
        }
      })();
    }
    return () => controller.abort();
  }, [load, token, refreshVersion, version, appliedQuery, bucketId, prefix]);

  /** clearSearch cancels the active scan and restores normal folder browsing. */
  function clearSearch() {
    searchRequest.current?.abort();
    setQuery("");
    setAppliedQuery("");
    setScanned(0);
    setSearchCancelled(false);
    setSearchPage(0);
    setError("");
    setActiveItem(undefined);
    clearFolderDetails();
    clearPreview();
    resetPage();
  }

  /** clearSearchInput clears a draft or resets the active search, then restores focus. */
  function clearSearchInput() {
    if (appliedQuery) {
      clearSearch();
    } else {
      setQuery("");
    }
    searchInput.current?.focus();
  }

  /** navigate changes folders and clears the previous page's selection and preview. */
  function navigate(folder: string) {
    if (busy) return;
    setDeletionError("");
    setActiveItem(undefined);
    clearFolderDetails();
    clearPreview();
    setPrefix(folder);
    setAppliedQuery("");
    setQuery("");
    resetPage();
    onFolderChange?.(folder);
  }

  /** resetPage returns pagination and selection to the first page of the current listing. */
  function resetPage() {
    setToken("");
    setHistory([]);
    setSelected([]);
    setSelectedFolders([]);
    setPage(emptyPage);
    setSearchBatches([]);
    setSearchMatches(0);
  }
  /** refresh clears cached folder details and triggers a reload. */
  function refresh() {
    clearFolderDetails();
    setCalculatedFolders({});
    setVersion((old) => old + 1);
  }
  /** displayedName removes the current folder prefix from an object's visible name. */
  function displayedName(key: string) {
    return !appliedQuery && key.startsWith(prefix)
      ? key.slice(prefix.length)
      : key;
  }

  /** download obtains an authorized URL and starts the browser download. */
  async function download(key: string, direct = false) {
    setError("");
    try {
      const signed = await (direct ? signDirectOperation : prepareOperation)(
        bucketId,
        ObjectAction.Download,
        {
          key,
        },
      );
      window.location.assign(signed.url);
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }

  /** openPreview signs an object preview and bounds inline text retrieval. */
  async function openPreview(item: ObjectItem) {
    clearPreview();
    const controller = new AbortController();
    previewRequest.current = controller;
    setError("");
    try {
      const signed = await prepareOperation(
        bucketId,
        ObjectAction.Preview,
        { key: item.key },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      const kind = previewKind(item.key);
      if (kind !== PreviewKind.Text) {
        setPreview({ key: item.key, url: signed.url, kind });
        return;
      }
      if (item.size > 1024 * 1024)
        throw new Error(
          "text preview is limited to 1 MiB. Download the file instead.",
        );
      const response = await fetchS3(signed.url, {
        credentials: "same-origin",
        signal: controller.signal,
      });
      if (!response.ok)
        throw new Error(`preview failed (HTTP ${response.status})`);
      const content = await response.text();
      if (controller.signal.aborted) return;
      setPreview({
        key: item.key,
        url: signed.url,
        kind,
        content,
      });
    } catch (cause) {
      if (!controller.signal.aborted) setError(errorMessage(cause));
    }
  }

  /** remove queues a deletion that continues after the browser closes. */
  async function remove(keys: string[], folders: string[] = []) {
    if (!keys.length && !folders.length) return;
    const message = folders.length
      ? `Delete ${folders.length} folder(s) and ${keys.length} file(s)? Background deletion includes all files and subfolders. This cannot be undone.`
      : `Delete ${keys.length} selected object(s) in the background? This cannot be undone.`;
    if (!(await confirm(message))) return;
    setBusy(true);
    setError("");
    setDeletionError("");
    try {
      await startDeletion(bucketId, keys, folders);
      setDeletionProgress("Deletion queued.");
      setActiveItem(undefined);
      clearPreview();
      resetPage();
      refresh();
    } catch (cause) {
      setDeletionError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  /** relocate copies or moves an object after validating the requested destination. */
  async function relocate(source: string, size: number, move: boolean) {
    const target = await prompt(
      `${move ? "Move / rename" : "Copy"} “${source}” to object key (same bucket):`,
      source,
    );
    if (target === null || target === source || !target.trim()) return;
    if (
      visibleItems.some((item) => item.key === target) &&
      !(await confirm(`Overwrite “${target}”?`))
    )
      return;
    setBusy(true);
    setError("");
    try {
      await copyObject(bucketId, source, target, size);
      if (move) {
        await deleteObject(bucketId, source);
        setActiveItem(undefined);
        clearPreview();
      }
      resetPage();
      refresh();
    } catch (cause) {
      setError(`copy${move ? " / move" : ""} failed: ${errorMessage(cause)}`);
    } finally {
      setBusy(false);
    }
  }

  /** toggle adds or removes one object key from the current page selection. */
  function toggle(key: string) {
    setSelected((current) =>
      current.includes(key)
        ? current.filter((candidate) => candidate !== key)
        : [...current, key],
    );
  }

  /** toggleFolder selects a visible folder without navigating into it. */
  function toggleFolder(folder: string) {
    setSelectedFolders((current) =>
      current.includes(folder)
        ? current.filter((candidate) => candidate !== folder)
        : [...current, folder],
    );
  }

  const selectionCount = selected.length + selectedFolders.length;
  const allPageSelected =
    selected.length === visibleItems.length &&
    selectedFolders.length === page.folders.length;

  const segments = prefix.split("/").filter(Boolean);
  return (
    <section className="bucket-objects" aria-label="Object browser">
      {!enabled ? (
        <Empty
          text="S3 endpoint not configured"
          detail="Set the S3 public URL to manage objects."
        />
      ) : (
        <div className="explorer-layout">
          <div className="explorer-main">
            <div className="explorer-toolbar">
              <button
                className="icon-button"
                aria-label="Parent folder"
                title="Parent folder"
                disabled={!prefix}
                onClick={() => navigate(prefix.replace(/[^/]+\/$/, ""))}
              >
                <ArrowLeft size={17} />
              </button>
              <nav className="explorer-path" aria-label="Folder path">
                <button
                  title="Bucket root"
                  aria-label="Bucket root"
                  onClick={() => navigate("")}
                >
                  <Home size={16} />
                </button>
                {segments.map((part, index) => (
                  <span key={index}>
                    <ChevronRight size={14} />
                    <button
                      onClick={() =>
                        navigate(segments.slice(0, index + 1).join("/") + "/")
                      }
                    >
                      {part}
                    </button>
                  </span>
                ))}
              </nav>
              <form
                className="explorer-search"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (loading && appliedQuery === query.trim()) return;
                  setAppliedQuery(query.trim());
                  resetPage();
                  setActiveItem(undefined);
                  clearFolderDetails();
                  clearPreview();
                  refresh();
                }}
              >
                <Search size={16} />
                <input
                  ref={searchInput}
                  aria-label="Search filenames recursively"
                  placeholder="Search filenames in this folder"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
                {(query || appliedQuery) && (
                  <button
                    type="button"
                    className="icon-button explorer-search-input-clear"
                    aria-label="Clear search"
                    title="Clear search"
                    onClick={clearSearchInput}
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                )}
                <button
                  type="submit"
                  className="text-button"
                  disabled={loading && appliedQuery === query.trim()}
                >
                  Find
                </button>
              </form>
              <button
                className="icon-button"
                title="Refresh objects"
                aria-label="Refresh objects"
                disabled={loading}
                onClick={refresh}
              >
                <RefreshCw size={16} />
              </button>
              {canDelete && onUpload && (
                <button
                  className="icon-button"
                  title="Upload object"
                  aria-label="Upload object"
                  onClick={onUpload}
                >
                  <UploadCloud size={17} />
                </button>
              )}
            </div>
            {!prefix && bucketUsage && (
              <div
                className="explorer-root-usage"
                aria-label="Bucket statistics"
              >
                <HardDrive size={14} aria-hidden="true" />
                {bucketUsage.status === "ready" ? (
                  <span>
                    Bucket total ·{" "}
                    <strong>{formatBytes(bucketUsage.bytes)}</strong>
                    <span aria-hidden="true"> · </span>
                    <strong>{bucketUsage.objects.toLocaleString()}</strong>{" "}
                    objects
                  </span>
                ) : bucketUsage.status === "loading" ? (
                  <span>Loading bucket statistics…</span>
                ) : (
                  <span>Bucket statistics unavailable</span>
                )}
              </div>
            )}
            <div className="explorer-options">
              <label>
                Sort current page{" "}
                <select
                  value={sort}
                  onChange={(event) => setSort(event.target.value as SortMode)}
                >
                  <option value="name">Name</option>
                  <option value="size">Size</option>
                  <option value="modified">Modified</option>
                </select>
              </label>
              <button
                className="text-button"
                onClick={() => setDescending((value) => !value)}
              >
                {descending ? "Descending" : "Ascending"}
              </button>
              {canDelete &&
                (visibleItems.length > 0 || page.folders.length > 0) && (
                  <>
                    <button
                      className="text-button"
                      disabled={busy}
                      onClick={() => {
                        setSelected(
                          allPageSelected
                            ? []
                            : visibleItems.map((item) => item.key),
                        );
                        setSelectedFolders(
                          allPageSelected ? [] : [...page.folders],
                        );
                      }}
                    >
                      <CheckSquare size={14} />
                      {allPageSelected ? "Deselect all" : "Select page"}
                    </button>
                    {selectionCount > 0 && (
                      <button
                        className="text-button danger"
                        disabled={busy}
                        onClick={() => void remove(selected, selectedFolders)}
                      >
                        <Trash2 size={14} />
                        Delete {selectionCount}
                      </button>
                    )}
                  </>
                )}
            </div>
            {appliedQuery && (
              <div
                className={`explorer-search-status${loading ? " is-searching" : ""}`}
                aria-label="Search progress"
              >
                {loading ? (
                  <LoaderCircle className="spin" size={14} aria-hidden="true" />
                ) : searchCancelled ? (
                  <CircleX size={14} aria-hidden="true" />
                ) : error ? (
                  <CircleAlert size={14} aria-hidden="true" />
                ) : (
                  <CircleCheck size={14} aria-hidden="true" />
                )}
                <span className="explorer-search-phase" role="status">
                  {loading
                    ? "Searching…"
                    : searchCancelled
                      ? "Cancelled"
                      : error
                        ? "Failed"
                        : "Complete"}
                </span>
                <span className="explorer-search-counts">
                  <span aria-hidden="true">·</span> {scanned.toLocaleString()}{" "}
                  scanned
                  <span aria-hidden="true"> · </span>
                  {searchMatches.toLocaleString()} matches
                </span>
                <div className="explorer-search-actions">
                  {loading && (
                    <button
                      type="button"
                      className="text-button explorer-search-cancel"
                      onClick={() => {
                        searchRequest.current?.abort();
                        setLoading(false);
                        setSearchCancelled(true);
                      }}
                    >
                      Cancel
                    </button>
                  )}
                  <button
                    type="button"
                    className="icon-button explorer-search-clear"
                    aria-label="Clear search filter"
                    title="Clear search filter"
                    onClick={clearSearch}
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}
            {deletionProgress && (
              <div className="explorer-deletion-notice" role="status">
                <CircleCheck size={14} aria-hidden="true" />
                <span>{deletionProgress}</span>
                {onOpenOperations ? (
                  <button
                    type="button"
                    className="text-button"
                    onClick={onOpenOperations}
                  >
                    View operations
                  </button>
                ) : (
                  <span>Check Operations for progress.</span>
                )}
              </div>
            )}
            {(error || deletionError) && (
              <p className="object-error explorer-message" role="alert">
                {error || deletionError}
              </p>
            )}
            <div className="explorer-table" aria-label="Objects">
              <div className="explorer-heading">
                <span aria-hidden="true" />
                <span>Name</span>
                <span>Size</span>
                <span>Last modified</span>
                <span />
              </div>
              {loading && !appliedQuery && (
                <p className="object-loading explorer-message" role="status">
                  <LoaderCircle className="spin" size={16} /> Loading objects…
                </p>
              )}
              {!loading &&
                !error &&
                page.folders.length === 0 &&
                resultCount === 0 && (
                  <Empty
                    text={
                      appliedQuery
                        ? searchCancelled
                          ? "No matches so far"
                          : "No matches found"
                        : "Nothing here"
                    }
                    detail={
                      appliedQuery
                        ? searchCancelled
                          ? "Search stopped before all objects were scanned."
                          : "Try another filename or folder."
                        : "Upload files to this folder."
                    }
                  />
                )}
              {page.folders.map((folder) => (
                <div
                  key={folder}
                  className={`explorer-row explorer-folder ${activeFolder === folder ? "active" : ""}`}
                >
                  <span>
                    {canDelete && (
                      <input
                        type="checkbox"
                        aria-label={`Select folder ${folder}`}
                        checked={selectedFolders.includes(folder)}
                        disabled={busy}
                        onChange={() => toggleFolder(folder)}
                      />
                    )}
                  </span>
                  <button
                    className="explorer-name"
                    disabled={busy}
                    onClick={() => navigate(folder)}
                  >
                    <Folder size={17} />
                    <strong>{folder.slice(prefix.length)}</strong>
                  </button>
                  <span>
                    {calculatedFolders[folder]
                      ? formatBytes(calculatedFolders[folder].bytes)
                      : "—"}
                  </span>
                  <span>
                    {calculatedFolders[folder]?.lastModified
                      ? new Date(
                          calculatedFolders[folder].lastModified,
                        ).toLocaleString()
                      : "—"}
                  </span>
                  <span className="explorer-row-actions">
                    <button
                      type="button"
                      className="icon-button"
                      title="Folder details and statistics"
                      aria-label={`Folder statistics: ${folder}`}
                      onClick={() => showFolderDetails(folder)}
                    >
                      <Info size={16} />
                    </button>
                    <ChevronRight size={16} />
                  </span>
                </div>
              ))}
              {visibleItems.map((item) => (
                <div
                  className={`explorer-row ${activeItem?.key === item.key ? "active" : ""}`}
                  key={item.key}
                >
                  <span>
                    {canDelete && (
                      <input
                        type="checkbox"
                        aria-label={`Select ${item.key}`}
                        checked={selected.includes(item.key)}
                        disabled={busy}
                        onChange={() => toggle(item.key)}
                      />
                    )}
                  </span>
                  <button
                    className="explorer-name"
                    onClick={() => {
                      clearFolderDetails();
                      setActiveItem(item);
                      clearPreview();
                    }}
                  >
                    <File size={17} />
                    <strong title={item.key}>{displayedName(item.key)}</strong>
                  </button>
                  <span>{formatBytes(item.size)}</span>
                  <span>
                    {item.modified
                      ? new Date(item.modified).toLocaleString()
                      : "—"}
                  </span>
                  <span className="explorer-row-actions">
                    <button
                      className="icon-button"
                      title="Preview"
                      disabled={busy}
                      onClick={() => {
                        clearFolderDetails();
                        setActiveItem(item);
                        void openPreview(item);
                      }}
                    >
                      <Eye size={16} />
                    </button>
                    <button
                      className="icon-button"
                      title="Download"
                      disabled={busy}
                      onClick={() => void download(item.key)}
                    >
                      <Download size={16} />
                    </button>
                  </span>
                </div>
              ))}
            </div>
            {appliedQuery && searchMatches > 100 && (
              <div className="object-pagination">
                <button
                  className="secondary"
                  disabled={searchPage === 0}
                  onClick={() => {
                    setSearchPage((value) => value - 1);
                    setSelected([]);
                  }}
                >
                  Previous
                </button>
                <span>Page {searchPage + 1}</span>
                <button
                  className="secondary"
                  disabled={(searchPage + 1) * 100 >= searchMatches}
                  onClick={() => {
                    setSearchPage((value) => value + 1);
                    setSelected([]);
                  }}
                >
                  Next
                </button>
              </div>
            )}
            {(history.length > 0 || page.nextToken) && (
              <div className="object-pagination">
                <button
                  className="secondary"
                  disabled={loading || history.length === 0}
                  onClick={() => {
                    setToken(history.at(-1) || "");
                    setHistory((tokens) => tokens.slice(0, -1));
                    setSelected([]);
                    setSelectedFolders([]);
                    setActiveItem(undefined);
                    clearPreview();
                  }}
                >
                  Previous
                </button>
                <span>Page {history.length + 1}</span>
                <button
                  className="secondary"
                  disabled={loading || !page.nextToken}
                  onClick={() => {
                    setHistory((tokens) => [...tokens, token]);
                    setToken(page.nextToken);
                    setSelected([]);
                    setSelectedFolders([]);
                    setActiveItem(undefined);
                    clearPreview();
                  }}
                >
                  Next
                </button>
              </div>
            )}
          </div>
          <aside className="explorer-details" aria-label="Object details">
            <div className="explorer-details-head">
              <strong>
                {activeFolder ||
                  (activeItem ? displayedName(activeItem.key) : "Details")}
              </strong>
              {(activeItem || activeFolder) && (
                <button
                  className="icon-button"
                  title="Close details"
                  aria-label="Close details"
                  onClick={() => {
                    setActiveItem(undefined);
                    clearFolderDetails();
                    clearPreview();
                  }}
                >
                  <X size={16} />
                </button>
              )}
            </div>
            {activeFolder ? (
              <>
                <div className="explorer-preview">
                  <Folder size={48} strokeWidth={1.3} />
                </div>
                <dl className="explorer-metadata">
                  <div>
                    <dt>Path</dt>
                    <dd>{activeFolder}</dd>
                  </div>
                  <div>
                    <dt>Total size</dt>
                    <dd>
                      {folderStatistics
                        ? `${formatBytes(folderStatistics.bytes)} (${folderStatistics.bytes.toLocaleString()} bytes)`
                        : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt>Objects</dt>
                    <dd>
                      {folderStatistics
                        ? folderStatistics.objects.toLocaleString()
                        : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt>Last modified object</dt>
                    <dd>
                      {folderStatistics?.lastModified
                        ? new Date(
                            folderStatistics.lastModified,
                          ).toLocaleString()
                        : "—"}
                    </dd>
                  </div>
                </dl>
                {folderStatisticsState === "running" && (
                  <p className="explorer-folder-scan-note" role="status">
                    <LoaderCircle size={14} className="spin" /> Scanning…{" "}
                    {folderStatistics?.objects.toLocaleString() || "0"} objects
                  </p>
                )}
                {folderStatisticsState === "cancelled" && (
                  <p className="explorer-folder-scan-note">
                    Scan cancelled · totals are incomplete.
                  </p>
                )}
                {folderStatisticsState === "failed" && (
                  <p
                    className="object-error explorer-folder-scan-note"
                    role="alert"
                  >
                    {folderStatisticsError}
                  </p>
                )}
                <div className="explorer-detail-actions">
                  {folderStatisticsState === "running" ? (
                    <button
                      className="secondary"
                      onClick={() => {
                        folderStatisticsRequest.current?.abort();
                        setFolderStatisticsState("cancelled");
                      }}
                    >
                      Cancel calculation
                    </button>
                  ) : (
                    <button
                      className="secondary"
                      onClick={() => void calculateFolderStatistics()}
                    >
                      <RefreshCw size={15} />{" "}
                      {folderStatisticsState === "complete"
                        ? "Recalculate"
                        : "Calculate statistics"}
                    </button>
                  )}
                </div>
                <p className="explorer-folder-scan-note">
                  Calculated on demand from Garage; results may change if other
                  S3 clients modify objects.
                </p>
              </>
            ) : activeItem ? (
              <>
                <div className="explorer-preview">
                  <ObjectPreview preview={preview} item={activeItem} />
                </div>
                <dl className="explorer-metadata">
                  <div>
                    <dt>Size</dt>
                    <dd>
                      {formatBytes(activeItem.size)} (
                      {activeItem.size.toLocaleString()} bytes)
                    </dd>
                  </div>
                  <div>
                    <dt>Modified</dt>
                    <dd>
                      {activeItem.modified
                        ? new Date(activeItem.modified).toLocaleString()
                        : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt>Path</dt>
                    <dd>{activeItem.key}</dd>
                  </div>
                </dl>
                <div className="explorer-detail-actions">
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() => void download(activeItem.key)}
                  >
                    <Download size={15} />
                    Download
                  </button>

                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() => void openPreview(activeItem)}
                  >
                    <Eye size={15} />
                    Preview
                  </button>
                  {directTransfersEnabled && (
                    <button
                      className="secondary direct-transfer-action"
                      disabled={busy}
                      onClick={() => void download(activeItem.key, true)}
                      title="Download from S3 using a short-lived signed URL"
                    >
                      <Download size={15} /> Download directly from S3
                    </button>
                  )}
                  {preview?.key === activeItem.key &&
                    preview.kind === PreviewKind.External && (
                      <a
                        className="secondary"
                        href={preview.url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Open in new tab
                      </a>
                    )}
                  {canDelete && (
                    <>
                      <button
                        className="secondary"
                        disabled={busy}
                        onClick={() =>
                          void relocate(activeItem.key, activeItem.size, false)
                        }
                      >
                        <Copy size={15} />
                        Copy
                      </button>
                      <button
                        className="secondary"
                        disabled={busy}
                        onClick={() =>
                          void relocate(activeItem.key, activeItem.size, true)
                        }
                      >
                        <MoveRight size={15} />
                        Move or rename
                      </button>
                      <button
                        className="secondary danger explorer-delete"
                        disabled={busy}
                        onClick={() => void remove([activeItem.key])}
                      >
                        <Trash2 size={15} />
                        Delete
                      </button>
                    </>
                  )}
                </div>
              </>
            ) : (
              <div className="explorer-placeholder">
                <File size={28} />
                <span>Select a file to see its details.</span>
              </div>
            )}
          </aside>
        </div>
      )}
    </section>
  );
}
