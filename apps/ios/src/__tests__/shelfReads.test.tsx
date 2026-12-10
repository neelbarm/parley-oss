// Ownership: B10 UI review, reads: opening a document stamps it seen (`playground.markOpened`) and invalidates the shelf, but that never reads
// `playground.list` by itself (the owner may have opened it from a chat). The shelf only goes stale; Playground reads it again when it is on screen.
import { act, render } from "@testing-library/react-native";
import { invalidateShelf, PlacesProvider, useShelf, type ShelfValue } from "../data/placesData";
import { RoomsContext, type RoomsContextValue } from "../data/RoomsContext";

const mockClient = { query: jest.fn() };
jest.mock("../data/convexApi", () => ({ ...jest.requireActual("../data/convexApi"), getConvexClient: () => mockClient }));
jest.mock("../data/AppMode", () => ({ useAppMode: () => ({ mode: { kind: "live", session: { sessionToken: "TOK", deviceId: "d" } } }) }));

const rooms = {
  rooms: { status: "ready", rooms: [{ id: "r-main", slug: "main", name: "Main", members: [], lastMessage: { author: "muse", preview: "hi", createdAt: 1 } }], archived: [] },
  actions: {},
} as unknown as RoomsContextValue;

let shelf!: ShelfValue;
function Grab() {
  shelf = useShelf();
  return null;
}

beforeEach(() => {
  mockClient.query.mockReset();
  mockClient.query.mockResolvedValue({ table: [], page: [], isDone: true, continueCursor: "" });
});

describe("the shelf after a document is opened", () => {
  const mount = async () => {
    await render(
      <RoomsContext.Provider value={rooms}>
        <PlacesProvider>
          <Grab />
        </PlacesProvider>
      </RoomsContext.Provider>,
    );
  };

  it("off screen, invalidating marks it stale without a read; the next time Playground is on screen, it reads once", async () => {
    await mount();
    let off: void | (() => void);
    await act(async () => void (off = shelf.ensure()));
    expect(mockClient.query).toHaveBeenCalledTimes(1);
    await act(async () => (off as () => void)());
    await act(async () => invalidateShelf());
    expect(mockClient.query).toHaveBeenCalledTimes(1);
    await act(async () => void shelf.ensure());
    expect(mockClient.query).toHaveBeenCalledTimes(2);
  });

  it("on screen (a map closed after Playground took focus back), invalidating reads at once, whatever order the two came in", async () => {
    await mount();
    await act(async () => void shelf.ensure());
    expect(mockClient.query).toHaveBeenCalledTimes(1);
    await act(async () => void shelf.ensure());
    expect(mockClient.query).toHaveBeenCalledTimes(1);
    await act(async () => invalidateShelf());
    expect(mockClient.query).toHaveBeenCalledTimes(2);
  });
});
