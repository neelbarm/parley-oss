// Ownership: tests for the link confirm sheet — Cancel is focused first, plain http is blocked, https opens only on tap.
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { uiActions } from "../../app/uiStore";
import { LinkConfirm } from "./LinkConfirm";
import { classifyLink, isOpenableExternal } from "../../platform/links";

const opened = vi.hoisted(() => vi.fn());
vi.mock("../../platform/openLink", () => ({ openOrToast: opened }));

afterEach(() => {
  uiActions.closeLink();
  opened.mockReset();
});

describe("LinkConfirm", () => {
  it("focuses Cancel by default for https links and opens only after Open is pressed", async () => {
    const user = userEvent.setup();
    render(<LinkConfirm />);
    act(() => uiActions.confirmLink("https://example.com/a"));
    const cancel = await screen.findByRole("button", { name: "Cancel" });
    expect(document.activeElement).toBe(cancel);
    expect(opened).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: /Open in browser/ }));
    expect(opened).toHaveBeenCalledWith("https://example.com/a");
  });

  it("blocks plain http links: no Open button, explains why", async () => {
    render(<LinkConfirm />);
    act(() => uiActions.confirmLink("http://example.com/insecure"));
    await screen.findByRole("button", { name: "Cancel" });
    expect(screen.queryByRole("button", { name: /Open in browser/ })).toBeNull();
    expect(screen.getByText(/isn't secure/)).toBeTruthy();
  });
});

describe("link classification", () => {
  it("allows https and sms only", () => {
    expect(classifyLink("https://a.b")).toBe("https");
    expect(classifyLink("http://a.b")).toBe("insecure-http");
    expect(classifyLink("sms:")).toBe("sms");
    expect(classifyLink("javascript:alert(1)")).toBe("blocked");
    expect(classifyLink("file:///etc/passwd")).toBe("blocked");
    expect(classifyLink("not a url")).toBe("blocked");
    expect(isOpenableExternal("http://a.b")).toBe(false);
    expect(isOpenableExternal("sms:?body=hi")).toBe(true);
  });
});
