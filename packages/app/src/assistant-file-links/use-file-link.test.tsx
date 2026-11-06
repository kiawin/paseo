/**
 * @vitest-environment jsdom
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import React, { useCallback, useMemo, useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ToastApi } from "@/components/toast-host";
import type { InlinePathTarget } from "./parse";
import { AssistantFileLinkResolverProvider } from "./provider";
import type { DirectorySuggestionResult } from "./resolver";
import { useAssistantFileLinkActions, useFileLink } from "./use-file-link";
import { isElectronRuntime } from "@/desktop/host";
import { DEFAULT_APP_SETTINGS, loadAppSettingsFromStorage } from "@/hooks/use-settings";
import { APP_SETTINGS_QUERY_KEY } from "@/hooks/use-settings/storage";
import { openExternalUrl } from "@/utils/open-external-url";
import type { OpenFileDisposition } from "@/workspace/file-open";
import { useOpenLink } from "@/plugins/use-open-link";

vi.mock("@/utils/open-external-url", () => ({
  openExternalUrl: vi.fn(async () => {}),
}));

vi.mock("@/desktop/host", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/desktop/host")>()),
  isElectronRuntime: vi.fn(() => true),
}));

vi.mock("@/hooks/use-settings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/use-settings")>()),
  loadAppSettingsFromStorage: vi.fn(async () => ({ agentLinkBehavior: "external" })),
}));

const SOURCE = {
  href: "http://dumm.md",
  text: "dumm.md",
  markup: "linkify",
};

function resolvedSuggestions(
  entries: DirectorySuggestionResult["entries"],
): DirectorySuggestionResult {
  return { entries, error: null };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });

  return { promise, resolve, reject };
}

/**
 * Resolves a pending lookup and waits until React Query has delivered the result. It delivers on a
 * timer, which would otherwise fire after the test, when jsdom is gone.
 */
async function resolveLookupAndDeliver(
  lookup: ReturnType<typeof createDeferred<DirectorySuggestionResult>>,
  result: DirectorySuggestionResult,
): Promise<void> {
  await act(async () => {
    lookup.resolve(result);
    await lookup.promise;
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

interface OpenedFile {
  target: InlinePathTarget;
  disposition: OpenFileDisposition;
}

interface TestClient {
  getDirectorySuggestions: (input: {
    query: string;
    cwd: string;
    includeFiles: true;
    includeDirectories: false;
    matchMode: "suffix";
    limit: number;
  }) => Promise<DirectorySuggestionResult>;
  listDirectory?: (root: string, path: string) => Promise<unknown>;
}

function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
}

function createToast(): ToastApi {
  return {
    show: vi.fn<ToastApi["show"]>(),
    copied: vi.fn<ToastApi["copied"]>(),
    error: vi.fn<ToastApi["error"]>(),
  };
}

function createWrapper(input: { client: TestClient; openedFiles: OpenedFile[]; toast?: ToastApi }) {
  const queryClient = createQueryClient();
  return function Wrapper({ children }: { children: ReactNode }) {
    const openWorkspaceFile = useCallback(
      (target: InlinePathTarget, disposition: OpenFileDisposition) => {
        input.openedFiles.push({ target, disposition });
      },
      [],
    );

    return (
      <QueryClientProvider client={queryClient}>
        <AssistantFileLinkResolverProvider
          client={input.client}
          serverId="server-1"
          workspaceRoot="/Users/test/project"
          onOpenWorkspaceFile={openWorkspaceFile}
          toast={input.toast}
        >
          {children}
        </AssistantFileLinkResolverProvider>
      </QueryClientProvider>
    );
  };
}

describe("useFileLink", () => {
  // Lookups resolve after a test's last assertion; an unmounted hook cannot re-render
  // once jsdom is torn down.
  afterEach(() => {
    cleanup();
  });

  it("returns the same object across no-op parent rerenders", () => {
    const getDirectorySuggestions = vi.fn(async () => resolvedSuggestions([]));
    const queryClient = createQueryClient();
    const Provider = AssistantFileLinkResolverProvider as React.ComponentType<
      Omit<React.ComponentProps<typeof AssistantFileLinkResolverProvider>, "children"> & {
        children?: ReactNode;
      }
    >;

    function ChurningProviderWrapper({ children }: { children: ReactNode }) {
      return React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(
          Provider,
          {
            client: { getDirectorySuggestions },
            serverId: "server-1",
            workspaceRoot: "/Users/test/project",
            onOpenWorkspaceFile: () => {},
            toast: createToast(),
          },
          children,
        ),
      );
    }

    const { result, rerender } = renderHook(() => useFileLink({ ...SOURCE }), {
      wrapper: ChurningProviderWrapper,
    });
    const first = result.current;

    rerender();

    expect(result.current).toBe(first);
    expect(result.current.onHoverIn).toBe(first.onHoverIn);
    expect(result.current.onPress).toBe(first.onPress);
    expect(result.current.open).toBe(first.open);
  });

  it("does not cache unresolved lookups forever", async () => {
    const getDirectorySuggestions = vi
      .fn()
      .mockResolvedValueOnce(resolvedSuggestions([]))
      .mockResolvedValueOnce(resolvedSuggestions([{ path: "docs/dumm.md", kind: "file" }]));
    const openedFiles: OpenedFile[] = [];
    const toast = createToast();
    const { result } = renderHook(() => useFileLink(SOURCE), {
      wrapper: createWrapper({
        client: { getDirectorySuggestions },
        openedFiles,
        toast,
      }),
    });

    act(() => {
      result.current.onPress();
    });
    await waitFor(() => {
      expect(toast.show).toHaveBeenCalledWith("No file found for dumm.md", {
        variant: "error",
        testID: "assistant-file-link-not-found-toast",
      });
    });

    act(() => {
      result.current.onPress();
    });
    await waitFor(() => {
      expect(openedFiles).toEqual([
        {
          target: {
            raw: "dumm.md",
            path: "/Users/test/project/docs/dumm.md",
            lineStart: undefined,
            lineEnd: undefined,
          },
          disposition: "preferred",
        },
      ]);
    });
    expect(getDirectorySuggestions).toHaveBeenCalledTimes(2);
  });

  it("click retries after hover prefetch fails", async () => {
    const getDirectorySuggestions = vi
      .fn()
      .mockRejectedValueOnce(new Error("daemon unavailable"))
      .mockResolvedValueOnce(resolvedSuggestions([{ path: "docs/dumm.md", kind: "file" }]));
    const openedFiles: OpenedFile[] = [];
    const { result } = renderHook(() => useFileLink(SOURCE), {
      wrapper: createWrapper({
        client: { getDirectorySuggestions },
        openedFiles,
      }),
    });

    act(() => {
      result.current.onHoverIn();
    });
    await waitFor(() => {
      expect(getDirectorySuggestions).toHaveBeenCalledTimes(1);
    });

    act(() => {
      result.current.onPress();
    });
    await waitFor(() => {
      expect(openedFiles).toHaveLength(1);
    });
    expect(getDirectorySuggestions).toHaveBeenCalledTimes(2);
  });

  it("dedupes two links pointing at the same source", async () => {
    const deferred = createDeferred<DirectorySuggestionResult>();
    const getDirectorySuggestions = vi.fn(() => deferred.promise);
    const openedFiles: OpenedFile[] = [];
    const { result } = renderHook(
      () => ({
        first: useFileLink(SOURCE),
        second: useFileLink(SOURCE),
      }),
      {
        wrapper: createWrapper({
          client: { getDirectorySuggestions },
          openedFiles,
        }),
      },
    );

    act(() => {
      result.current.first.onHoverIn();
      result.current.second.onHoverIn();
    });
    await waitFor(() => {
      expect(getDirectorySuggestions).toHaveBeenCalledTimes(1);
    });
    deferred.resolve(resolvedSuggestions([{ path: "docs/dumm.md", kind: "file" }]));
    await waitFor(() => {
      expect(result.current.first.target?.path).toBe("/Users/test/project/docs/dumm.md");
      expect(result.current.second.target?.path).toBe("/Users/test/project/docs/dumm.md");
    });
  });

  it("hover then click uses the prefetched result", async () => {
    const getDirectorySuggestions = vi.fn(async () =>
      resolvedSuggestions([{ path: "docs/dumm.md", kind: "file" }]),
    );
    const openedFiles: OpenedFile[] = [];
    const { result } = renderHook(() => useFileLink(SOURCE), {
      wrapper: createWrapper({
        client: { getDirectorySuggestions },
        openedFiles,
      }),
    });

    act(() => {
      result.current.onHoverIn();
    });
    await waitFor(() => {
      expect(result.current.target?.path).toBe("/Users/test/project/docs/dumm.md");
    });

    act(() => {
      result.current.onPress();
    });
    await waitFor(() => {
      expect(openedFiles).toHaveLength(1);
    });
    expect(getDirectorySuggestions).toHaveBeenCalledTimes(1);
  });

  it("does not open a stale result after the workspace changes", async () => {
    const deferred = createDeferred<DirectorySuggestionResult>();
    const getDirectorySuggestions = vi.fn(() => deferred.promise);
    const openedFiles: OpenedFile[] = [];
    const queryClient = createQueryClient();

    function Wrapper({ children }: { children: ReactNode }) {
      const [workspaceRoot, setWorkspaceRoot] = useState("/Users/test/project");
      const client = useMemo(() => ({ getDirectorySuggestions }), []);
      const openWorkspaceFile = useCallback(
        (target: InlinePathTarget, disposition: OpenFileDisposition) => {
          openedFiles.push({ target, disposition });
        },
        [],
      );
      return (
        <QueryClientProvider client={queryClient}>
          <AssistantFileLinkResolverProvider
            client={client}
            serverId="server-1"
            workspaceRoot={workspaceRoot}
            onOpenWorkspaceFile={openWorkspaceFile}
          >
            <WorkspaceSwitchContext.Provider value={setWorkspaceRoot}>
              {children}
            </WorkspaceSwitchContext.Provider>
          </AssistantFileLinkResolverProvider>
        </QueryClientProvider>
      );
    }

    const { result } = renderHook(
      () => ({
        link: useFileLink(SOURCE),
        setWorkspaceRoot: React.useContext(WorkspaceSwitchContext),
      }),
      { wrapper: Wrapper },
    );

    act(() => {
      result.current.link.onPress();
    });
    act(() => {
      result.current.setWorkspaceRoot("/Users/test/other");
    });
    await resolveLookupAndDeliver(
      deferred,
      resolvedSuggestions([{ path: "docs/dumm.md", kind: "file" }]),
    );

    expect(getDirectorySuggestions).toHaveBeenCalledTimes(1);
    expect(openedFiles).toEqual([]);
  });
});

describe("inspecting a link before acting on it", () => {
  afterEach(() => {
    cleanup();
  });

  /** A workspace holding `docs/notes.md` and the folder `src/utils`. */
  function inspectLinks(toast?: ToastApi) {
    const client: TestClient = {
      getDirectorySuggestions: async ({ query }) =>
        resolvedSuggestions(query === "notes.md" ? [{ path: "docs/notes.md", kind: "file" }] : []),
      listDirectory: async (_root, path) => {
        if (path !== "src/utils") throw new Error("not a directory");
        return {};
      },
    };
    return renderHook(() => useAssistantFileLinkActions(), {
      wrapper: createWrapper({ client, openedFiles: [], toast }),
    }).result.current;
  }

  function pathInspection(inspection: ReturnType<ReturnType<typeof inspectLinks>["inspect"]>) {
    if (inspection?.kind !== "path") throw new Error("Expected a path link");
    return inspection;
  }

  it("reports a web link by its URL", () => {
    const links = inspectLinks();

    expect(links.inspect({ href: "https://example.test/doc" })).toEqual({
      kind: "url",
      url: "https://example.test/doc",
    });
  });

  it("finds the file a bare name refers to without opening it", async () => {
    const links = inspectLinks();
    const report = pathInspection(
      links.inspect({ href: "notes.md", text: "notes.md", markup: "linkify" }),
    );

    expect(report.written.kind).toBe("file");
    await expect(report.lookup()).resolves.toEqual({ path: "docs/notes.md", kind: "file" });
  });

  it("tells a folder from a file by asking the host", async () => {
    const links = inspectLinks();

    await expect(pathInspection(links.inspect({ href: "src/utils" })).lookup()).resolves.toEqual({
      path: "src/utils",
      kind: "directory",
    });
  });

  it("knows a trailing slash names a folder before asking", () => {
    const links = inspectLinks();

    expect(pathInspection(links.inspect({ href: "src/utils/" })).written.kind).toBe("directory");
  });

  it("says a name was not found only when asked to", async () => {
    const toast = createToast();
    const missing = pathInspection(
      inspectLinks(toast).inspect({ href: "gone.md", text: "gone.md", markup: "linkify" }),
    );

    await expect(missing.lookup()).resolves.toBeNull();
    expect(toast.show).not.toHaveBeenCalled();

    missing.reportNotFound();
    expect(toast.show).toHaveBeenCalledWith(expect.stringContaining("gone.md"), {
      variant: "error",
      testID: "assistant-file-link-not-found-toast",
    });
  });
});

const WorkspaceSwitchContext = React.createContext<(workspaceRoot: string) => void>(() => {});

const EXTERNAL_SOURCE = { href: "https://example.com/docs", text: "the docs" };

const EXTERNAL_TEST_CLIENT: TestClient = {
  getDirectorySuggestions: vi.fn(async () => resolvedSuggestions([])),
};

function createExternalWrapper(input: { onOpenUrlInBrowserTab?: ((url: string) => void) | null }) {
  const queryClient = createQueryClient();
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <AssistantFileLinkResolverProvider
          client={EXTERNAL_TEST_CLIENT}
          serverId="server-1"
          workspaceRoot="/Users/test/project"
          onOpenUrlInBrowserTab={input.onOpenUrlInBrowserTab}
        >
          {children}
        </AssistantFileLinkResolverProvider>
      </QueryClientProvider>
    );
  };
}

describe("useFileLink external link routing", () => {
  beforeEach(() => {
    vi.mocked(openExternalUrl).mockClear();
    vi.mocked(isElectronRuntime).mockReturnValue(true);
    vi.mocked(loadAppSettingsFromStorage).mockResolvedValue({
      agentLinkBehavior: "external",
    } as Awaited<ReturnType<typeof loadAppSettingsFromStorage>>);
  });

  it("reports the resolved external URL so callers can offer a destination", () => {
    const { result } = renderHook(() => useFileLink(EXTERNAL_SOURCE), {
      wrapper: createExternalWrapper({ onOpenUrlInBrowserTab: vi.fn() }),
    });
    expect(result.current.externalUrl).toBe("https://example.com/docs");
  });

  it("reports no external URL for a file link", () => {
    const { result } = renderHook(() => useFileLink({ ...SOURCE }), {
      wrapper: createExternalWrapper({ onOpenUrlInBrowserTab: vi.fn() }),
    });
    expect(result.current.externalUrl).toBeNull();
  });

  it("opens in the platform browser under the default behavior", async () => {
    const openInBrowserTab = vi.fn();
    const { result } = renderHook(() => useFileLink(EXTERNAL_SOURCE), {
      wrapper: createExternalWrapper({ onOpenUrlInBrowserTab: openInBrowserTab }),
    });

    act(() => {
      result.current.onPress();
    });

    await waitFor(() => {
      expect(openExternalUrl).toHaveBeenCalledWith("https://example.com/docs");
    });
    expect(openInBrowserTab).not.toHaveBeenCalled();
  });

  it("opens a workspace browser tab when the user asked for in-app", async () => {
    vi.mocked(loadAppSettingsFromStorage).mockResolvedValue({
      agentLinkBehavior: "in-app",
    } as Awaited<ReturnType<typeof loadAppSettingsFromStorage>>);
    const openInBrowserTab = vi.fn();
    const { result } = renderHook(() => useFileLink(EXTERNAL_SOURCE), {
      wrapper: createExternalWrapper({ onOpenUrlInBrowserTab: openInBrowserTab }),
    });

    act(() => {
      result.current.onPress();
    });

    await waitFor(() => {
      expect(openInBrowserTab).toHaveBeenCalledWith("https://example.com/docs");
    });
    expect(openExternalUrl).not.toHaveBeenCalled();
  });

  it("falls back to the platform browser when no opener is mounted", async () => {
    vi.mocked(loadAppSettingsFromStorage).mockResolvedValue({
      agentLinkBehavior: "in-app",
    } as Awaited<ReturnType<typeof loadAppSettingsFromStorage>>);
    const { result } = renderHook(() => useFileLink(EXTERNAL_SOURCE), {
      wrapper: createExternalWrapper({ onOpenUrlInBrowserTab: null }),
    });

    act(() => {
      result.current.onPress();
    });

    await waitFor(() => {
      expect(openExternalUrl).toHaveBeenCalledWith("https://example.com/docs");
    });
  });

  it("falls back to the platform browser outside Electron", async () => {
    vi.mocked(loadAppSettingsFromStorage).mockResolvedValue({
      agentLinkBehavior: "in-app",
    } as Awaited<ReturnType<typeof loadAppSettingsFromStorage>>);
    vi.mocked(isElectronRuntime).mockReturnValue(false);
    const openInBrowserTab = vi.fn();
    const { result } = renderHook(() => useFileLink(EXTERNAL_SOURCE), {
      wrapper: createExternalWrapper({ onOpenUrlInBrowserTab: openInBrowserTab }),
    });

    act(() => {
      result.current.onPress();
    });

    await waitFor(() => {
      expect(openExternalUrl).toHaveBeenCalledWith("https://example.com/docs");
    });
    expect(openInBrowserTab).not.toHaveBeenCalled();
  });
});

describe("plugin useOpenLink", () => {
  let queryClient: QueryClient;
  const openInBrowser = vi.fn();

  beforeEach(() => {
    queryClient = createQueryClient();
    openInBrowser.mockClear();
    vi.mocked(openExternalUrl).mockReset().mockResolvedValue();
    vi.mocked(isElectronRuntime).mockReturnValue(true);
  });
  afterEach(cleanup);

  function settingsWrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  }

  function workspaceWrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <AssistantFileLinkResolverProvider onOpenUrlInBrowserTab={openInBrowser}>
          {children}
        </AssistantFileLinkResolverProvider>
      </QueryClientProvider>
    );
  }

  it("honors agent and forge preferences independently and updates after a setting change", async () => {
    const settings = {
      ...DEFAULT_APP_SETTINGS,
      agentLinkBehavior: "in-app",
      forgeLinkBehavior: "external",
    } satisfies typeof DEFAULT_APP_SETTINGS;
    queryClient.setQueryData(APP_SETTINGS_QUERY_KEY, settings);
    const { result } = renderHook(() => ({ agent: useOpenLink(), forge: useOpenLink("forge") }), {
      wrapper: workspaceWrapper,
    });
    await result.current.agent("https://example.com/agent");
    await result.current.forge("https://example.com/pr");
    expect(openInBrowser).toHaveBeenCalledExactlyOnceWith("https://example.com/agent");
    expect(openExternalUrl).toHaveBeenCalledExactlyOnceWith("https://example.com/pr");
    queryClient.setQueryData(APP_SETTINGS_QUERY_KEY, {
      ...settings,
      agentLinkBehavior: "external",
    });
    await result.current.agent("https://example.com/changed");
    expect(openExternalUrl).toHaveBeenLastCalledWith("https://example.com/changed");
    expect(openInBrowser).toHaveBeenCalledTimes(1);
  });

  it("opens externally without a containing workspace", async () => {
    const { result } = renderHook(() => useOpenLink(), { wrapper: settingsWrapper });
    await result.current("https://example.com");
    expect(openExternalUrl).toHaveBeenCalledExactlyOnceWith("https://example.com");
  });

  it("opens externally outside Electron even with a workspace", async () => {
    vi.mocked(isElectronRuntime).mockReturnValue(false);
    const { result } = renderHook(() => useOpenLink(), { wrapper: workspaceWrapper });
    await result.current("https://example.com");
    expect(openExternalUrl).toHaveBeenCalledExactlyOnceWith("https://example.com");
    expect(openInBrowser).not.toHaveBeenCalled();
  });

  it.each(["javascript:alert(1)", "file:///tmp/a", "/relative", "invalid"])(
    "ignores unsafe or malformed URLs: %s",
    async (url) => {
      const { result } = renderHook(() => useOpenLink(), { wrapper: workspaceWrapper });
      await result.current(url);
      expect(openInBrowser).not.toHaveBeenCalled();
      expect(openExternalUrl).not.toHaveBeenCalled();
    },
  );

  it("propagates opener failures to the caller", async () => {
    const error = new Error("Could not open browser");
    vi.mocked(openExternalUrl).mockRejectedValueOnce(error);
    const { result } = renderHook(() => useOpenLink(), { wrapper: settingsWrapper });
    await expect(result.current("https://example.com")).rejects.toBe(error);
  });
});
