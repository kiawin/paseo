import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { JSDOM } from "jsdom";
import { Pressable, Text, View } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createNativePointerCapabilitiesSource,
  PointerCapabilitiesProvider,
  type PointerCapabilitiesSource,
} from "@/hooks/pointer-capabilities";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ContextWindowDetails } from "../context-window-details";

const platform = vi.hoisted(() => ({ isWeb: true, isNative: false }));
const fixture = vi.hoisted(() => ({
  supportsContextUsage: false,
  getAgentContextUsage: vi.fn(),
}));

vi.mock("@/constants/platform", () => ({
  get isWeb() {
    return platform.isWeb;
  },
  get isNative() {
    return platform.isNative;
  },
}));

vi.mock("@/components/ui/modal", () => ({
  Modal: ({ visible, children }: { visible: boolean; children: React.ReactNode }) =>
    visible ? children : null,
}));

vi.mock("@/components/ui/floating", () => ({
  FloatingSurface: ({
    children,
    pointerEvents,
    testID,
  }: {
    children: React.ReactNode;
    pointerEvents: string;
    testID: string;
  }) => (
    <div data-testid={testID} data-pointer-events={pointerEvents}>
      {children}
    </div>
  ),
}));
vi.mock("react-native-gesture-handler", () => ({
  GestureHandlerRootView: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="gesture-root">{children}</div>
  ),
}));

vi.mock("@/runtime/host-runtime", () => ({
  useHostRuntimeConnectionStatus: () => "online",
  useHostRuntimeStore: () => ({
    getClient: () => ({ getAgentContextUsage: fixture.getAgentContextUsage }),
    getSnapshot: () => ({ connectionStatus: "online" }),
  }),
}));
vi.mock("@/stores/session-store", () => ({
  useSessionStore: (select: (state: unknown) => unknown) =>
    select({
      sessions: {
        host: { serverInfo: { features: { agentContextUsage: fixture.supportsContextUsage } } },
      },
    }),
}));
vi.mock("@/usage", () => ({ AgentUsage: () => null }));
vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, options?: { tokens?: string }) =>
      options?.tokens ? `${options.tokens} tokens` : key,
    i18n: { resolvedLanguage: "en" },
  }),
}));
vi.mock("lucide-react-native", () => ({ ChevronDown: () => null, ChevronRight: () => null }));

vi.mock("@/constants/layout", () => ({
  useIsCompactFormFactor: () => false,
}));

vi.mock("@gorhom/portal", () => ({
  Portal: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock("@gorhom/bottom-sheet", () => ({
  useBottomSheetModalInternal: () => null,
}));

vi.mock("react-native-reanimated", () => ({
  default: {
    View: "div",
  },
  FadeIn: { duration: () => ({}) },
  FadeOut: { duration: () => ({}) },
}));

vi.mock("react-native-unistyles", () => ({
  withUnistyles: (component: unknown) => component,
  StyleSheet: {
    create: (styles: unknown) =>
      typeof styles === "function"
        ? styles({
            colors: {
              foreground: "black",
              foregroundMuted: "gray",
              surface3: "gray",
              popover: "white",
              borderAccent: "gray",
              interactionHighlight: "gray",
              palette: {
                blue: { 500: "blue" },
                purple: { 500: "purple" },
                green: { 500: "green" },
                orange: { 500: "orange" },
                amber: { 500: "orange" },
                zinc: { 500: "gray" },
              },
            },
            spacing: { 0.5: 2, 1: 4, 1.5: 6, 2: 8, 3: 12, 4: 16 },
            fontSize: { sm: 12, base: 14 },
            borderRadius: { full: 999, xl: 12 },
            borderWidth: { 1: 1 },
            shadow: { md: {} },
          })
        : styles,
  },
}));

let root: Root | null = null;
let container: HTMLElement | null = null;

beforeEach(() => {
  platform.isWeb = true;
  platform.isNative = false;
  fixture.supportsContextUsage = false;
  fixture.getAgentContextUsage.mockReset();
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("window", dom.window);
  vi.stubGlobal("document", dom.window.document);
  vi.stubGlobal("HTMLElement", dom.window.HTMLElement);
  vi.stubGlobal("Node", dom.window.Node);
  vi.stubGlobal("navigator", dom.window.navigator);
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      private callback: IntersectionObserverCallback;
      constructor(callback: IntersectionObserverCallback) {
        this.callback = callback;
      }
      observe() {
        this.callback(
          [{ isIntersecting: true } as IntersectionObserverEntry],
          this as unknown as IntersectionObserver,
        );
      }
      disconnect() {}
    },
  );

  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  if (root) {
    act(() => {
      root?.unmount();
    });
  }
  root = null;
  container = null;
  vi.unstubAllGlobals();
});

function renderTrigger({
  childDisabled,
  onPress,
}: {
  childDisabled: boolean;
  onPress: () => void;
}): void {
  act(() => {
    root?.render(
      <Tooltip>
        <TooltipTrigger asChild>
          <Pressable disabled={childDisabled} onPress={onPress} testID="trigger">
            <Text>Send</Text>
          </Pressable>
        </TooltipTrigger>
      </Tooltip>,
    );
  });
}

function pressTrigger(): void {
  const trigger = container?.querySelector('[data-testid="trigger"]');
  expect(trigger).not.toBeNull();

  act(() => {
    trigger?.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
}

describe("TooltipTrigger", () => {
  it("keeps an asChild trigger disabled when the child is disabled", () => {
    const onPress = vi.fn();

    renderTrigger({ childDisabled: true, onPress });
    pressTrigger();

    expect(onPress).not.toHaveBeenCalled();
  });

  it("keeps an asChild trigger interactive when the child is not disabled", () => {
    const onPress = vi.fn();

    renderTrigger({ childDisabled: false, onPress });
    pressTrigger();

    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

const TOUCH_POINTER_SOURCE = createNativePointerCapabilitiesSource();
const FINE_POINTER_SNAPSHOT = { finePointer: true, touchScreen: false };
const FINE_POINTER_SOURCE: PointerCapabilitiesSource = {
  getSnapshot: () => FINE_POINTER_SNAPSHOT,
  subscribe: () => () => {},
  hasTouchPrimaryPointer: () => false,
};

function renderWithPointer(source: PointerCapabilitiesSource, node: React.ReactElement): void {
  act(() => {
    root?.render(<PointerCapabilitiesProvider value={source}>{node}</PointerCapabilitiesProvider>);
  });
}

function createContentProbe() {
  let mounts = 0;
  function Probe() {
    React.useEffect(() => {
      mounts += 1;
    }, []);
    return <Text>Hint</Text>;
  }
  return {
    node: <Probe />,
    getMounts: () => mounts,
  };
}

function createRefSpy() {
  let receivedRef: unknown = "unset";
  function Spy(props: {
    ref?: React.Ref<HTMLElement>;
    disabled?: boolean;
    onPress?: () => void;
    onMouseEnter?: React.MouseEventHandler<HTMLElement>;
    onPointerEnter?: React.PointerEventHandler<HTMLElement>;
    testID?: string;
    children?: React.ReactNode;
  }) {
    receivedRef = props.ref;
    return (
      <button
        type="button"
        ref={props.ref as React.Ref<HTMLButtonElement>}
        disabled={props.disabled}
        data-testid={props.testID}
        onClick={props.onPress}
        onMouseEnter={props.onMouseEnter}
        onPointerEnter={props.onPointerEnter}
      >
        {props.children}
      </button>
    );
  }
  return {
    Spy,
    hasInjectedRef: () => typeof receivedRef === "function",
  };
}

describe("Tooltip touch short-circuit", () => {
  it("skips TooltipTrigger ref injection and TooltipContent mounting when enabledOnMobile is false on touch", () => {
    const onPress = vi.fn();
    const onOpenChange = vi.fn();
    const content = createContentProbe();
    const triggerSpy = createRefSpy();

    renderWithPointer(
      TOUCH_POINTER_SOURCE,
      <Tooltip defaultOpen onOpenChange={onOpenChange} enabledOnMobile={false}>
        <TooltipTrigger asChild>
          <triggerSpy.Spy onPress={onPress} testID="trigger">
            <Text>Send</Text>
          </triggerSpy.Spy>
        </TooltipTrigger>
        <TooltipContent>{content.node}</TooltipContent>
      </Tooltip>,
    );

    expect(triggerSpy.hasInjectedRef()).toBe(false);
    expect(content.getMounts()).toBe(0);
    pressTrigger();
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(content.getMounts()).toBe(0);
  });

  it("preserves disabled on asChild TooltipTrigger when short-circuiting on touch", () => {
    const onPress = vi.fn();
    const content = createContentProbe();

    renderWithPointer(
      TOUCH_POINTER_SOURCE,
      <Tooltip enabledOnMobile={false}>
        <TooltipTrigger asChild disabled>
          <Pressable onPress={onPress} testID="trigger">
            <Text>Send</Text>
          </Pressable>
        </TooltipTrigger>
        <TooltipContent>{content.node}</TooltipContent>
      </Tooltip>,
    );

    expect(content.getMounts()).toBe(0);
    pressTrigger();
    expect(onPress).not.toHaveBeenCalled();
  });

  it("maps onHoverIn to web pointer/mouse enter events when short-circuiting on touch", () => {
    const onHoverIn = vi.fn();

    renderWithPointer(
      TOUCH_POINTER_SOURCE,
      <Tooltip enabledOnMobile={false}>
        <TooltipTrigger asChild onHoverIn={onHoverIn}>
          <Pressable testID="trigger">
            <Text>Link</Text>
          </Pressable>
        </TooltipTrigger>
        <TooltipContent>
          <Text>Preview</Text>
        </TooltipContent>
      </Tooltip>,
    );

    const trigger = container?.querySelector('[data-testid="trigger"]');
    expect(trigger).not.toBeNull();
    act(() => {
      trigger?.dispatchEvent(new window.MouseEvent("mouseover", { bubbles: true }));
    });
    expect(onHoverIn).toHaveBeenCalledTimes(1);
  });

  it("preserves non-asChild TooltipTrigger press behavior while skipping TooltipContent on touch", () => {
    const onPress = vi.fn();
    const content = createContentProbe();

    renderWithPointer(
      TOUCH_POINTER_SOURCE,
      <Tooltip enabledOnMobile={false}>
        <TooltipTrigger onPress={onPress} testID="trigger">
          <Text>Send</Text>
        </TooltipTrigger>
        <TooltipContent>{content.node}</TooltipContent>
      </Tooltip>,
    );

    expect(content.getMounts()).toBe(0);
    pressTrigger();
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(content.getMounts()).toBe(0);
  });

  it("keeps context available to nested triggers wrapped in opaque views on touch", () => {
    const onPress = vi.fn();
    const content = createContentProbe();

    renderWithPointer(
      TOUCH_POINTER_SOURCE,
      <Tooltip enabledOnMobile={false}>
        <View>
          <TooltipTrigger asChild>
            <Pressable onPress={onPress} testID="trigger">
              <Text>Send</Text>
            </Pressable>
          </TooltipTrigger>
          <TooltipContent>{content.node}</TooltipContent>
        </View>
      </Tooltip>,
    );

    expect(content.getMounts()).toBe(0);
    pressTrigger();
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(content.getMounts()).toBe(0);
  });

  it("opens and mounts TooltipContent on press when enabledOnMobile is true on touch", () => {
    const content = createContentProbe();
    const triggerSpy = createRefSpy();

    renderWithPointer(
      TOUCH_POINTER_SOURCE,
      <Tooltip enabledOnMobile>
        <TooltipTrigger asChild>
          <triggerSpy.Spy testID="trigger">
            <Text>Send</Text>
          </triggerSpy.Spy>
        </TooltipTrigger>
        <TooltipContent>{content.node}</TooltipContent>
      </Tooltip>,
    );

    expect(triggerSpy.hasInjectedRef()).toBe(true);
    expect(content.getMounts()).toBe(0);
    pressTrigger();
    expect(content.getMounts()).toBe(1);
  });

  it("opens and mounts TooltipContent on hover for a fine pointer even when enabledOnMobile is false", () => {
    const content = createContentProbe();
    const triggerSpy = createRefSpy();

    renderWithPointer(
      FINE_POINTER_SOURCE,
      <Tooltip enabledOnMobile={false}>
        <TooltipTrigger asChild>
          <triggerSpy.Spy testID="trigger">
            <Text>Send</Text>
          </triggerSpy.Spy>
        </TooltipTrigger>
        <TooltipContent>{content.node}</TooltipContent>
      </Tooltip>,
    );

    expect(triggerSpy.hasInjectedRef()).toBe(true);
    expect(content.getMounts()).toBe(0);
    const trigger = container?.querySelector('[data-testid="trigger"]');
    expect(trigger).not.toBeNull();
    act(() => {
      trigger?.dispatchEvent(new window.MouseEvent("mouseover", { bubbles: true }));
    });
    expect(content.getMounts()).toBe(1);
  });
});

describe("native interactive tooltip", () => {
  it("lets controls respond and dismisses from the backdrop", () => {
    platform.isWeb = false;
    platform.isNative = true;
    const onPress = vi.fn();
    act(() => {
      root?.render(
        <Tooltip defaultOpen enabledOnMobile>
          <TooltipContent interactive testID="details">
            <Pressable onPress={onPress} testID="detail-action">
              <Text>Expand</Text>
            </Pressable>
          </TooltipContent>
        </Tooltip>,
      );
    });
    const details = container?.querySelector('[data-testid="details"]');
    expect(container?.querySelector('[data-testid="gesture-root"]')).not.toBeNull();
    expect(details?.getAttribute("data-pointer-events")).toBe("auto");
    act(() => {
      container
        ?.querySelector('[data-testid="detail-action"]')
        ?.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    });
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(container?.querySelector('[data-testid="details"]')).not.toBeNull();
    act(() => {
      container
        ?.querySelector('[data-testid="tooltip-dismiss"]')
        ?.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    });
    expect(container?.querySelector('[data-testid="details"]')).toBeNull();
  });
});

describe("context window details", () => {
  it("requests data only from capable hosts and expands the matching category", async () => {
    fixture.getAgentContextUsage.mockResolvedValue({
      rawMaxTokens: 100,
      totalTokens: 60,
      percentage: 60,
      categories: [
        { id: "skills", name: "Skills from Claude", tokens: 20, kind: "used" },
        { id: "reserve", name: "Buffer", tokens: 10, kind: "buffer" },
        { id: "free", name: "Free", tokens: 30, kind: "free" },
        { id: "later", name: "Deferred", tokens: 200, kind: "deferred" },
      ],
      skills: [{ name: "review", source: "projectSettings", tokens: 12 }],
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = () => (
      <QueryClientProvider client={queryClient}>
        <ContextWindowDetails
          serverId="host"
          agentId="agent"
          context={null}
          sessionCost={null}
          sessionMetrics={[]}
          showTitle
          refreshable
        />
      </QueryClientProvider>
    );
    await act(async () => {
      root?.render(view());
    });
    expect(fixture.getAgentContextUsage).not.toHaveBeenCalled();

    fixture.supportsContextUsage = true;
    await act(async () => {
      root?.render(view());
    });
    expect(fixture.getAgentContextUsage).toHaveBeenCalledTimes(1);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(container?.textContent).toContain("Skills from Claude");
    expect(container?.textContent).toContain("contextWindow.notInWindow");
    expect(container?.textContent).not.toContain("review");
    const row = container?.querySelector('[aria-label="Skills from Claude"]');
    expect(row?.getAttribute("aria-expanded")).toBe("false");
    await act(async () => {
      row?.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    });
    expect(row?.getAttribute("aria-expanded")).toBe("true");
    expect(container?.textContent).toContain("review");
    expect(container?.textContent).toContain("12 tokens");
    queryClient.clear();
  });
});
