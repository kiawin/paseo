import { useCallback, useRef } from "react";
import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import { getDesktopHost, isElectronRuntime } from "@/desktop/host";
import { isWeb } from "@/constants/platform";
import { getMimeTypeFromPath } from "@/attachments/file-types";
import { assertUploadSize } from "@/attachments/upload-limit";
import {
  selectedFileFromDesktopPath,
  selectedFileFromWebFile,
  type SelectedFile,
} from "@/attachments/selected-file";
import type { PickedFile } from "@/attachments/picked-file";

async function pickFilesWithDesktopDialog(): Promise<SelectedFile[] | null> {
  const dialog = getDesktopHost()?.dialog;
  const dialogOpen = dialog?.open;
  if (typeof dialogOpen !== "function") {
    throw new Error("Desktop dialog API is not available.");
  }

  const selection = await dialogOpen({
    directory: false,
    multiple: true,
  });

  if (!selection) {
    return null;
  }

  const paths = Array.isArray(selection) ? selection : [selection];
  if (paths.length === 0) {
    return null;
  }

  return paths.map((path) => selectedFileFromDesktopPath(path));
}

function pickFilesWithWebInput(): Promise<SelectedFile[] | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.style.display = "none";

    input.addEventListener("change", async () => {
      const files = Array.from(input.files ?? []);
      if (files.length === 0) {
        resolve(null);
        return;
      }

      resolve(files.map(selectedFileFromWebFile));
    });

    input.addEventListener("cancel", () => {
      resolve(null);
    });

    document.body.appendChild(input);
    input.click();

    // Clean up after a short delay to allow the change event to fire
    setTimeout(() => {
      input.remove();
    }, 60_000);
  });
}

async function pickFilesWithDocumentPicker(): Promise<SelectedFile[] | null> {
  const result = await DocumentPicker.getDocumentAsync({
    multiple: true,
    copyToCacheDirectory: true,
  });

  if (result.canceled || result.assets.length === 0) {
    return null;
  }

  return result.assets.map((asset) => selectedFileFromPickerAsset({ asset, files: nativeFiles }));
}

export interface PickedFileAccess {
  size(uri: string): number;
  bytes(uri: string): Promise<Uint8Array>;
}

const nativeFiles: PickedFileAccess = {
  size: (uri) => new File(uri).size,
  bytes: (uri) => new File(uri).bytes(),
};

export function selectedFileFromPickerAsset(input: {
  asset: Pick<DocumentPicker.DocumentPickerAsset, "name" | "mimeType" | "size" | "uri">;
  files: PickedFileAccess;
}): SelectedFile {
  const { asset, files } = input;
  return {
    fileName: asset.name,
    mimeType: asset.mimeType ?? getMimeTypeFromPath(asset.name),
    readBytes: async (maxBytes) => {
      // Android File.bytes() holds the whole file in the Java heap, so an oversized file must be
      // rejected before it is read. The picker reports no size on Android when the provider has
      // none, and 0 on iOS when it cannot stat the file, so fall back to the cached copy.
      const size = asset.size || files.size(asset.uri);
      assertUploadSize({ fileName: asset.name, size, maxBytes });
      return files.bytes(asset.uri);
    },
  };
}

/**
 * Picks a folder and returns every file under it, each tagged with its path inside
 * the tree so the upload can recreate the structure.
 *
 * Electron is Chromium, so this input works there too — no desktop dialog and no
 * privileged directory-walk IPC is needed. iOS and Android have no equivalent:
 * their pickers hand back files, never trees.
 */
function pickDirectoryWithWebInput(): Promise<PickedFile[] | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    // Not in the HTML type definitions, but supported by every Chromium and WebKit build
    // that can reach this code path.
    (input as HTMLInputElement & { webkitdirectory: boolean }).webkitdirectory = true;
    input.style.display = "none";

    input.addEventListener("change", async () => {
      const files = Array.from(input.files ?? []);
      if (files.length === 0) {
        resolve(null);
        return;
      }

      const result: PickedFile[] = [];
      for (const file of files) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        // `File` in this module is expo-file-system's class, not the DOM one, so this
        // goes through unknown rather than intersecting the wrong type.
        const { webkitRelativePath } = file as unknown as { webkitRelativePath?: string };
        result.push({
          fileName: file.name,
          mimeType: file.type || getMimeTypeFromPath(file.name),
          bytes,
          relativePath: webkitRelativePath || file.name,
        });
      }
      resolve(result);
    });

    input.addEventListener("cancel", () => {
      resolve(null);
    });

    document.body.appendChild(input);
    input.click();

    setTimeout(() => {
      input.remove();
    }, 60_000);
  });
}

export function useFilePicker() {
  const isPickingRef = useRef(false);

  const pickFiles = useCallback(async (): Promise<SelectedFile[] | null> => {
    if (isPickingRef.current) {
      return null;
    }
    isPickingRef.current = true;

    try {
      if (isWeb && isElectronRuntime()) {
        return await pickFilesWithDesktopDialog();
      }

      if (isWeb) {
        return await pickFilesWithWebInput();
      }

      return await pickFilesWithDocumentPicker();
    } catch (error) {
      console.error("[FilePicker] Failed to pick files:", error);
      throw error;
    } finally {
      isPickingRef.current = false;
    }
  }, []);

  const pickDirectory = useCallback(async (): Promise<PickedFile[] | null> => {
    if (!isWeb) {
      throw new Error("Folder upload is not available on this platform.");
    }
    if (isPickingRef.current) {
      return null;
    }
    isPickingRef.current = true;

    try {
      return await pickDirectoryWithWebInput();
    } catch (error) {
      console.error("[FilePicker] Failed to pick a folder:", error);
      throw error;
    } finally {
      isPickingRef.current = false;
    }
  }, []);

  return { pickFiles, pickDirectory };
}
