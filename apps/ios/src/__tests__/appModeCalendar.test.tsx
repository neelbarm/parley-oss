// Ownership: The calendar switch belongs to one pairing (review #5): pairing again starts with it off, and so does signing out.
import { act, render } from "@testing-library/react-native";
import { AppModeProvider, useAppMode } from "../data/AppMode";
import { calendarPrefOn, resetCalendarPrefForTests, setCalendarPref } from "../data/connections/deviceCalendar";

jest.mock("../lib/storage", () => ({ readItem: jest.fn(async () => null), writeItem: jest.fn(async () => undefined), deleteItem: jest.fn(async () => undefined) }));
jest.mock("../data/session", () => ({
  CONVEX_URL: "",
  CONVEX_SITE_URL: "",
  readSession: jest.fn(async () => null),
  writeSession: jest.fn(async () => undefined),
  clearSession: jest.fn(async () => undefined),
}));
jest.mock("../data/convexApi", () => ({ api: {}, getConvexClient: () => null }));
jest.mock("../data/LiveRoomsProvider", () => ({ LiveRoomsProvider: ({ children }: { children: unknown }) => children }));
jest.mock("../data/DemoRoomsProvider", () => ({ DemoRoomsProvider: ({ children }: { children: unknown }) => children }));

let api!: ReturnType<typeof useAppMode>;
function Grab() {
  api = useAppMode();
  return null;
}

beforeEach(() => resetCalendarPrefForTests());

describe("calendar switch and pairing", () => {
  it("a new pairing starts with the switch off, even if an old setting was kept", async () => {
    await render(
      <AppModeProvider>
        <Grab />
      </AppModeProvider>,
    );
    await act(async () => undefined);
    setCalendarPref(true);
    await act(async () => api.paired({ sessionToken: "t", deviceId: "d" } as never));
    expect(calendarPrefOn()).toBe(false);
  });

  it("signing out turns it off", async () => {
    await render(
      <AppModeProvider>
        <Grab />
      </AppModeProvider>,
    );
    await act(async () => undefined);
    setCalendarPref(true);
    await act(async () => api.signedOut());
    expect(calendarPrefOn()).toBe(false);
  });
});
