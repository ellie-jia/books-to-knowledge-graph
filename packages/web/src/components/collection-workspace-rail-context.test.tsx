import { render, screen } from "@testing-library/react";
import { StrictMode, useLayoutEffect } from "react";
import { describe, expect, it } from "vitest";
import {
  CollectionWorkspaceRailProvider,
  useCollectionWorkspaceRail,
} from "./collection-workspace-rail-context.js";

function RailState() {
  const rail = useCollectionWorkspaceRail();
  return <output data-testid="rail-state">{rail?.railOpen ? "open" : "closed"}</output>;
}

function Registration() {
  const rail = useCollectionWorkspaceRail();
  useLayoutEffect(() => {
    if (rail === null) return undefined;
    return rail.registerRail();
  }, [rail]);
  return null;
}

function Registrations({ count }: { readonly count: number }) {
  return <>{Array.from({ length: count }, (_, index) => <Registration key={index} />)}</>;
}

describe("CollectionWorkspaceRailProvider", () => {
  it("returns null outside a provider", () => {
    render(<RailState />);
    expect(screen.getByTestId("rail-state")).toHaveTextContent("closed");
  });

  it("derives reactive railOpen from live registrations and survives StrictMode cleanup", () => {
    const { rerender } = render(
      <StrictMode>
        <CollectionWorkspaceRailProvider>
          <RailState />
          <Registrations count={2} />
        </CollectionWorkspaceRailProvider>
      </StrictMode>,
    );
    expect(screen.getByTestId("rail-state")).toHaveTextContent("open");

    rerender(
      <StrictMode>
        <CollectionWorkspaceRailProvider>
          <RailState />
          <Registrations count={1} />
        </CollectionWorkspaceRailProvider>
      </StrictMode>,
    );
    expect(screen.getByTestId("rail-state")).toHaveTextContent("open");

    rerender(
      <StrictMode>
        <CollectionWorkspaceRailProvider>
          <RailState />
          <Registrations count={0} />
        </CollectionWorkspaceRailProvider>
      </StrictMode>,
    );
    expect(screen.getByTestId("rail-state")).toHaveTextContent("closed");
  });
});
