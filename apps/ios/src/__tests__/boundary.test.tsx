// Ownership: Error boundaries — only an explicit server UNAUTHORIZED signs out; every other failure is a calm retry.
import { fireEvent, render, screen } from "@testing-library/react-native";
import { Text } from "react-native";
import { CalmRetry, RoomBoundary } from "../components/RoomBoundary";
import { handleUnauthorized, isUnauthorizedError, SESSION_REVOKED_NOTICE } from "../data/authErrors";
import { Providers, makeActions, makeState } from "./harness";

let shouldThrow: unknown = null;
function Bomb() {
  if (shouldThrow) throw shouldThrow;
  return <Text>room ok</Text>;
}

function mount(onUnauthorized: () => void) {
  return render(
    <Providers state={makeState()} actions={makeActions()}>
      <RoomBoundary onUnauthorized={onUnauthorized} fallback={(retry) => <CalmRetry title="Couldn't load the room" body="x" onRetry={retry} />}>
        <Bomb />
      </RoomBoundary>
    </Providers>,
  );
}

describe("isUnauthorizedError", () => {
  it("accepts only the structured server code", () => {
    expect(isUnauthorizedError({ data: { code: "UNAUTHORIZED", message: "x" } })).toBe(true);
    expect(isUnauthorizedError({ data: "UNAUTHORIZED" })).toBe(true);
    expect(isUnauthorizedError(new Error("UNAUTHORIZED"))).toBe(false);
    expect(isUnauthorizedError(new Error("session expired"))).toBe(false);
    expect(isUnauthorizedError({ data: { code: "RATE_LIMITED" } })).toBe(false);
    expect(isUnauthorizedError(null)).toBe(false);
  });
});

describe("RoomBoundary", () => {
  let spy: jest.SpyInstance;
  beforeEach(() => {
    spy = jest.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => {
    spy.mockRestore();
    shouldThrow = null;
  });

  it("does NOT sign out on an arbitrary error and offers a retry that recovers", async () => {
    const onUnauthorized = jest.fn();
    shouldThrow = new Error("session foo exploded");
    await mount(onUnauthorized);
    expect(screen.getByText("Couldn't load the room")).toBeTruthy();
    expect(onUnauthorized).not.toHaveBeenCalled();
    shouldThrow = null;
    await fireEvent.press(screen.getByLabelText("Try again"));
    expect(screen.getByText("room ok")).toBeTruthy();
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it("signs out only for an explicit UNAUTHORIZED code", async () => {
    const onUnauthorized = jest.fn();
    shouldThrow = { data: { code: "UNAUTHORIZED", message: "Device session is invalid or revoked" } };
    await mount(onUnauthorized);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Couldn't load the room")).toBeNull();
  });
});

describe("handleUnauthorized", () => {
  it("signs out right away and tries (but does not depend on) revoking the device row", async () => {
    const revoke = jest.fn(async () => {
      throw new Error("offline");
    });
    const signOut = jest.fn();
    handleUnauthorized({ revoke, signOut });
    expect(signOut).toHaveBeenCalledWith(SESSION_REVOKED_NOTICE);
    await Promise.resolve();
    await Promise.resolve();
    expect(revoke).toHaveBeenCalledTimes(1);
  });
});
