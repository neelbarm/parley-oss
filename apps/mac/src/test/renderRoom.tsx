// Ownership: test helper — renders UI inside a started DemoBackend room.
import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import { Tooltip } from "@base-ui/react/tooltip";
import { DemoBackend, type DemoVariant } from "../data/demo/demoBackend";
import type { PresenceScenario } from "../data/demo/presenceFixtures";
import { RoomProvider } from "../data/RoomContext";

export function renderInRoom(ui: ReactElement, variant: DemoVariant = "full", scenario: PresenceScenario | null = null) {
  const backend = new DemoBackend(variant, 0, scenario);
  const stop = backend.start();
  const utils = render(
    <Tooltip.Provider>
      <RoomProvider backend={backend}>{ui}</RoomProvider>
    </Tooltip.Provider>,
  );
  return { ...utils, backend, stop };
}
