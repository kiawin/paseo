import { useCallback, useMemo, useSyncExternalStore } from "react";
import { useRouteLocationStore } from "@/navigation/route-location";
import { useGetIsWorkspaceSwitchActive, useRunAfterWorkspaceSwitch } from "./switch-cover";

type Subscribe = (notify: () => void) => () => void;

// Only defer the notification. Opening a surface during a switch still reads the live snapshot.
export function useOffscreenSubscription(subscribe: Subscribe): Subscribe {
  const runAfterSwitch = useRunAfterWorkspaceSwitch();
  return useCallback(
    (notify) => {
      let cancel: (() => void) | undefined;
      const unsubscribe = subscribe(() => {
        cancel?.();
        cancel = runAfterSwitch(notify);
      });
      return () => {
        unsubscribe();
        cancel?.();
      };
    },
    [runAfterSwitch, subscribe],
  );
}

export function useOffscreenWorkspaceSelection() {
  const store = useRouteLocationStore();
  const subscribe = useOffscreenSubscription(store.subscribe);
  const isSwitchActive = useGetIsWorkspaceSwitchActive();
  const read = useMemo(() => {
    let selection = store.getSnapshot().activeWorkspace;
    return () => {
      // Unrelated store updates can cause a render while route notifications are deferred.
      if (!isSwitchActive()) selection = store.getSnapshot().activeWorkspace;
      return selection;
    };
  }, [isSwitchActive, store]);
  return useSyncExternalStore(subscribe, read, read);
}
