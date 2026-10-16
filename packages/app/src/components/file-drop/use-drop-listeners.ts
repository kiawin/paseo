import { useEffect, useRef } from "react";
import type { RefObject } from "react";
import type { SharedValue } from "react-native-reanimated";
import type { ImageAttachment } from "@/composer/types";
import { getDesktopHost } from "@/desktop/host";
import { persistAttachmentFromBlob } from "@/attachments/service";
import { isRasterImageFile, resolveRasterImageMimeType } from "@/attachments/file-types";
import { isWeb } from "@/constants/platform";
import { deliverDroppedPaths, normalizeDroppedPaths } from "./deliver-dropped-paths";
import type { DroppedFileItem, DroppedItem, FileDropSink } from "./types";
import {
  parseWorkspaceFileDragPayload,
  WORKSPACE_FILE_DRAG_MIME,
} from "@/attachments/workspace-file-drag";
import { takeNativeWorkspaceFileDrop } from "@/attachments/native-workspace-file-drag";
import { getDroppedFilePath } from "@/desktop/dropped-file-path";

type DesktopDragDropPayload =
  | { type: "enter"; paths: string[] }
  | { type: "over" }
  | { type: "drop"; paths: string[] }
  | { type: "leave" };

interface DesktopDragDropEvent {
  payload: DesktopDragDropPayload;
}

async function fileToImageAttachment(file: File): Promise<ImageAttachment> {
  const mimeType = resolveRasterImageMimeType({ mimeType: file.type, path: file.name });
  if (!mimeType) {
    throw new Error(`Unsupported image type for '${file.name}'.`);
  }
  return await persistAttachmentFromBlob({
    blob: file,
    mimeType,
    fileName: file.name,
  });
}

function acceptsDomTransfer(types: ReadonlySet<string>, sink: FileDropSink): boolean {
  return (
    types.has("Files") || (types.has(WORKSPACE_FILE_DRAG_MIME) && Boolean(sink.onWorkspaceFile))
  );
}

interface UseDropListenersOptions {
  isDragging: SharedValue<boolean>;
  /** Returns the currently eligible sink, or null when disabled, suppressed, or sinkless. */
  getEligibleSink: () => FileDropSink | null;
  disabled: boolean;
}

/**
 * Expands a dropped DataTransfer entry into files, recursing into directories.
 *
 * `dataTransfer.items` must be read synchronously in the drop handler — the entries are
 * detached once the handler yields — so callers capture the entries first and await this
 * afterwards.
 */
export async function expandDropEntry(
  entry: FileSystemEntry,
  prefix: string,
): Promise<DroppedFileItem[]> {
  if (entry.isFile) {
    const fileEntry = entry as FileSystemFileEntry;
    const file = await new Promise<File | null>((resolve) => {
      fileEntry.file(resolve, () => resolve(null));
    });
    if (!file) {
      return [];
    }
    // Only a file *inside* a dropped folder carries a tree path. A plain dropped file has
    // no prefix, and tagging it with one would make the upload look like a tree.
    return prefix
      ? [{ kind: "web-file", file, relativePath: `${prefix}${file.name}` }]
      : [{ kind: "web-file", file }];
  }

  if (!entry.isDirectory) {
    return [];
  }

  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const children: FileSystemEntry[] = [];
  // readEntries yields in batches and signals the end with an empty array.
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve) => {
      reader.readEntries(resolve, () => resolve([]));
    });
    if (batch.length === 0) {
      break;
    }
    children.push(...batch);
  }

  const nested = await Promise.all(
    children.map((child) => expandDropEntry(child, `${prefix}${entry.name}/`)),
  );
  return nested.flat();
}

/** Must run synchronously inside the drop handler; the entries detach once it yields. */
function collectDropEntries(dataTransfer: DataTransfer | null | undefined): FileSystemEntry[] {
  return Array.from(dataTransfer?.items ?? [])
    .map((item) => item.webkitGetAsEntry?.() ?? null)
    .filter((entry): entry is FileSystemEntry => entry !== null);
}

/** Hands a raw-file sink everything that was dropped, folders expanded. */
async function deliverRawDrop(
  sink: FileDropSink,
  entries: FileSystemEntry[],
  files: File[],
): Promise<void> {
  try {
    const expanded = entries.length
      ? (await Promise.all(entries.map((entry) => expandDropEntry(entry, "")))).flat()
      : files.map((file) => ({ kind: "web-file" as const, file }));
    if (sink.onGenericFiles && expanded.length > 0) {
      sink.onGenericFiles(expanded);
    }
  } catch (error) {
    console.error("[useDropListeners] Failed to expand dropped folders:", error);
  }
}

/**
 * Attaches web/desktop drag-and-drop listeners to the returned element ref. Drag state is
 * written to a shared value (no React renders); dropped files are routed to the eligible sink.
 */
export function useDropListeners({
  isDragging,
  getEligibleSink,
  disabled,
}: UseDropListenersOptions): RefObject<HTMLElement | null> {
  const containerRef = useRef<HTMLElement | null>(null);
  const dragCounter = useRef(0);

  // Reset the DOM nested-enter counter when the zone becomes disabled (the shared controller
  // owns resetting `isDragging` and checking eligibility).
  useEffect(() => {
    if (disabled) {
      dragCounter.current = 0;
    }
  }, [disabled]);

  useEffect(() => {
    if (!isWeb) return;

    let disposed = false;
    let cleanup: (() => void) | undefined;
    let didCleanup = false;

    function runCleanup(unlisten?: () => void | Promise<void>) {
      if (didCleanup) return;
      const cleanupFn = unlisten ?? cleanup;
      if (!cleanupFn) return;
      didCleanup = true;
      try {
        void Promise.resolve(cleanupFn()).catch((error) => {
          console.warn("[useDropListeners] Failed to remove desktop drag-drop listener:", error);
        });
      } catch (error) {
        console.warn("[useDropListeners] Failed to remove desktop drag-drop listener:", error);
      }
    }

    // Desktop drag-drop (Tauri-style) is window-scoped, not element-scoped: with multiple zones
    // mounted, every zone would react to the same drop. Dormant today — current Electron does not
    // expose onDragDropEvent, so the element-scoped HTML5 DOM path below is what actually runs.
    async function setupDesktopDragDrop(): Promise<boolean> {
      const desktopHost = getDesktopHost();
      if (desktopHost === null) {
        return false;
      }

      const desktopWindow = desktopHost.window?.getCurrentWindow?.();
      if (!desktopWindow || typeof desktopWindow.onDragDropEvent !== "function") {
        return false;
      }

      try {
        const unlisten = await desktopWindow.onDragDropEvent((event: DesktopDragDropEvent) => {
          const payload = event.payload;
          if (payload.type === "leave") {
            isDragging.value = false;
            return;
          }

          if (payload.type === "enter" || payload.type === "over") {
            if (getEligibleSink()) {
              isDragging.value = true;
            }
            return;
          }

          // Drop always ends the current drag operation.
          isDragging.value = false;

          const sink = getEligibleSink();
          if (!sink) return;

          const items = normalizeDroppedPaths(payload.paths.map((path) => ({ path })));
          void deliverDroppedPaths({ items, sink });
        });

        if (disposed) {
          runCleanup(unlisten);
          return true;
        }

        cleanup = unlisten;
        return true;
      } catch (error) {
        console.warn("[useDropListeners] Failed to listen for desktop drag-drop:", error);
        return false;
      }
    }

    function setupDomDragDrop() {
      const element = containerRef.current;
      if (!element) {
        return;
      }

      function handleDragEnter(e: DragEvent) {
        e.preventDefault();
        e.stopPropagation();

        const sink = getEligibleSink();
        if (!sink) return;

        dragCounter.current++;
        const types = new Set(e.dataTransfer?.types ?? []);
        if (acceptsDomTransfer(types, sink)) {
          isDragging.value = true;
        }
      }

      function handleDragOver(e: DragEvent) {
        e.preventDefault();
        e.stopPropagation();

        if (!e.dataTransfer) return;
        // Only advertise "copy" when the drop would actually be accepted, so the cursor doesn't
        // promise a drop that the handler then discards (suppressed/archived/no consumer mounted).
        const sink = getEligibleSink();
        const types = new Set(e.dataTransfer.types);
        const canAccept = sink !== null && acceptsDomTransfer(types, sink);
        e.dataTransfer.dropEffect = canAccept ? "copy" : "none";
      }

      function handleDragLeave(e: DragEvent) {
        e.preventDefault();
        e.stopPropagation();

        if (dragCounter.current === 0) return;

        dragCounter.current--;
        if (dragCounter.current === 0) {
          isDragging.value = false;
        }
      }

      async function handleDrop(e: DragEvent) {
        e.preventDefault();
        e.stopPropagation();

        isDragging.value = false;
        dragCounter.current = 0;

        const sink = getEligibleSink();
        if (!sink) return;

        const serializedWorkspaceFile = e.dataTransfer?.getData(WORKSPACE_FILE_DRAG_MIME);
        if (serializedWorkspaceFile && sink.onWorkspaceFile) {
          const payload = parseWorkspaceFileDragPayload(serializedWorkspaceFile);
          if (payload) {
            sink.onWorkspaceFile(payload);
          }
        }

        const files = Array.from(e.dataTransfer?.files ?? []);
        // A workspace file dragged out as an OS file (desktop) comes back here as a file drop.
        // Treat it as the in-app workspace file drag: attach it, never upload a copy of it.
        const desktopHost = getDesktopHost();
        const nativeWorkspaceFileDrag = takeNativeWorkspaceFileDrop(
          files.flatMap((file) => getDroppedFilePath(file, desktopHost) ?? []),
        );
        if (nativeWorkspaceFileDrag) {
          sink.onWorkspaceFile?.(nativeWorkspaceFileDrag.payload);
          return;
        }

        if (sink.rawFiles) {
          // Read the entries synchronously: DataTransfer is detached once this handler yields.
          await deliverRawDrop(sink, collectDropEntries(e.dataTransfer), files);
          return;
        }

        const genericItems: DroppedItem[] = files.map((file) => ({
          kind: "web-file",
          file,
        }));

        if (sink.onGenericFiles && genericItems.length > 0) {
          sink.onGenericFiles(genericItems);
        }

        const onFiles = sink.onFiles;
        const imageFiles = onFiles ? files.filter(isRasterImageFile) : [];

        if (!onFiles || imageFiles.length === 0) return;

        try {
          const attachments = await Promise.all(imageFiles.map(fileToImageAttachment));
          // No post-persist busy re-check: a mixed drop's own generic upload flips the busy flag,
          // and re-checking would discard the image from the same drop. The guard at drop start
          // already rejects drops that begin while busy.
          onFiles(attachments);
        } catch (error) {
          console.error("[useDropListeners] Failed to process dropped files:", error);
        }
      }

      element.addEventListener("dragenter", handleDragEnter);
      element.addEventListener("dragover", handleDragOver);
      element.addEventListener("dragleave", handleDragLeave);
      element.addEventListener("drop", handleDrop);

      cleanup = () => {
        element.removeEventListener("dragenter", handleDragEnter);
        element.removeEventListener("dragover", handleDragOver);
        element.removeEventListener("dragleave", handleDragLeave);
        element.removeEventListener("drop", handleDrop);
      };
    }

    void (async () => {
      const desktopListenersAttached = await setupDesktopDragDrop();
      if (disposed || desktopListenersAttached) {
        return;
      }
      setupDomDragDrop();
    })();

    return () => {
      disposed = true;
      runCleanup();
    };
  }, [isDragging, getEligibleSink]);

  return containerRef;
}
