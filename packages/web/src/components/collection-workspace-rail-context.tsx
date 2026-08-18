import { createContext, type ReactElement, type ReactNode, useCallback, useContext, useMemo, useRef, useState } from "react";

export type CollectionWorkspaceRailContextValue = {
  readonly railOpen: boolean;
  registerRail(): () => void;
};

const CollectionWorkspaceRailContext = createContext<CollectionWorkspaceRailContextValue | null>(null);

export function CollectionWorkspaceRailProvider({ children }: { readonly children: ReactNode }): ReactElement {
  const registrations = useRef(new Set<symbol>());
  const [railOpen, setRailOpen] = useState(false);

  const registerRail = useCallback(() => {
    const token = Symbol("collection-workspace-rail");
    registrations.current.add(token);
    setRailOpen(true);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      registrations.current.delete(token);
      setRailOpen(registrations.current.size > 0);
    };
  }, []);

  const value = useMemo<CollectionWorkspaceRailContextValue>(() => ({ railOpen, registerRail }), [railOpen, registerRail]);
  return <CollectionWorkspaceRailContext.Provider value={value}>{children}</CollectionWorkspaceRailContext.Provider>;
}

export function useCollectionWorkspaceRail(): CollectionWorkspaceRailContextValue | null {
  return useContext(CollectionWorkspaceRailContext);
}
