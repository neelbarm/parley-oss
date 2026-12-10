// Ownership: Mac wave 1 review fixes for MAC1 file previews — PDF page turns cancel the running render (10), the
// session token only goes to the Convex site's origin (11), card previews hold no links or tables inside the open
// button (12), the CSV mini table reads only its first lines and shows 4 rows (13), image blobs only take an allowlisted
// type (15, in previews/imageType.test.ts), keyboard-reachable context menus (16), and binary footers without a draft ordinal (17).
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DemoBackend } from "../../data/demo/demoBackend";
import { RoomProvider } from "../../data/RoomContext";
import { fetchSignedResource } from "../../platform/native";
import { renderInRoom } from "../../test/renderRoom";
import { Thread } from "../room/Thread";
import { ArtifactCard } from "./ArtifactCard";
import { PdfReaderViewer } from "./Viewers";
import { csvRowCount, CsvMiniPreview, MarkdownCardPreview } from "./previews/TextPreviews";

const pdf = vi.hoisted(() => ({ busy: new Set<unknown>(), cancels: 0, renders: 0 }));
vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: { workerSrc: "" },
  getDocument: () => ({
    promise: Promise.resolve({
      numPages: 5,
      getPage: async () => ({
        getViewport: ({ scale }: { scale: number }) => ({ width: 300 * scale, height: 400 * scale }),
        // Like pdf.js: a second render on a canvas that is still drawing throws; cancel rejects with RenderingCancelledException.
        render: ({ canvas }: { canvas: unknown }) => {
          pdf.renders += 1;
          if (pdf.busy.has(canvas)) {
            return { promise: Promise.reject(new Error("Cannot use the same canvas during multiple render() operations.")), cancel: () => undefined };
          }
          pdf.busy.add(canvas);
          let reject: (e: unknown) => void = () => undefined;
          const promise = new Promise<void>((res, rej) => {
            reject = rej;
            setTimeout(() => {
              pdf.busy.delete(canvas);
              res();
            }, 40);
          });
          return {
            promise,
            cancel: () => {
              pdf.cancels += 1;
              pdf.busy.delete(canvas);
              reject(Object.assign(new Error("Rendering cancelled, page 1"), { name: "RenderingCancelledException" }));
            },
          };
        },
      }),
    }),
    destroy: async () => undefined,
  }),
}));

vi.mock("@legendapp/list/react", () => ({
  LegendList: ({ data, renderItem, keyExtractor }: { data: Array<{ key: string }>; renderItem: (a: { item: { key: string } }) => React.ReactNode; keyExtractor?: (i: { key: string }) => string }) => (
    <div role="log" aria-label="Room messages">
      {data.map((item) => (
        <div key={keyExtractor ? keyExtractor(item) : item.key}>{renderItem({ item })}</div>
      ))}
    </div>
  ),
}));

vi.mock("sonner", () => {
  const toast = Object.assign(() => undefined, { error: () => undefined });
  return { toast, Toaster: () => null };
});

beforeEach(() => {
  pdf.busy.clear();
  pdf.cancels = 0;
  pdf.renders = 0;
  HTMLCanvasElement.prototype.getContext = (() => ({})) as unknown as typeof HTMLCanvasElement.prototype.getContext;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("10: fast page turns in the PDF reader", () => {
  it("cancels the running render and never shows the error state", async () => {
    const backend = new DemoBackend("full");
    backend.start();
    render(
      <RoomProvider backend={backend}>
        <PdfReaderViewer versionId="v-manual-1" title="manual.pdf" initialPageCount={5} bytes={1000} />
      </RoomProvider>,
    );
    const next = await screen.findByRole("button", { name: "Next" });
    await waitFor(() => expect(pdf.renders).toBeGreaterThan(0));
    fireEvent.click(next);
    fireEvent.click(next);
    fireEvent.click(next);
    await new Promise((r) => setTimeout(r, 150));
    expect(screen.queryByText("Couldn't load the preview.")).toBeNull();
    expect(pdf.cancels).toBeGreaterThan(0);
    expect(screen.getByText(/Page 4 of 5/)).toBeTruthy();
  });
});

describe("11: the session token goes to the Convex site's origin only", () => {
  it("adds Authorization for the site's /files/ path and never for another origin that merely contains /files/", async () => {
    const seen: Array<{ url: string; auth: string | null }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        seen.push({ url, auth: new Headers(init.headers).get("Authorization") });
        return new Response("ok");
      }),
    );
    const site = "https://deploy.convex.site";
    await fetchSignedResource("https://evil.example/files/v1", {}, site, "secret-token");
    await fetchSignedResource("https://deploy.convex.site.evil.example/files/v1", {}, site, "secret-token");
    await fetchSignedResource(`${site}/files/v1`, {}, site, "secret-token");
    await fetchSignedResource(`${site}/files/signed/tok`, {}, site, "secret-token");
    expect(seen.map((s) => s.auth)).toEqual([null, null, "Bearer secret-token", null]);
  });
});

describe("12: nothing interactive or tabular inside a card's open button", () => {
  it("the markdown card preview is text only (a link is not a link)", () => {
    const { container } = render(<MarkdownCardPreview text={"# Title\nRead [the guide](https://example.com/guide) first.\nSecond line."} />);
    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).toContain("the guide");
  });

  it("the CSV table sits outside the open button and is hidden from assistive tech", async () => {
    const { container } = renderInRoom(<ArtifactCard artifactId="a-sizes" />);
    const table = await waitFor(() => {
      const t = container.querySelector("table");
      if (!t) throw new Error("no table yet");
      return t;
    });
    expect(table.closest("button")).toBeNull();
    expect(table.closest("[aria-hidden='true']")).not.toBeNull();
    expect(screen.getByRole("button", { name: /Open Table Backup sizes by folder/i })).toBeTruthy();
  });

  it("the code preview sits outside the open button too", async () => {
    const { container } = renderInRoom(<ArtifactCard artifactId="a-script" />);
    const pre = await waitFor(() => {
      const p = container.querySelector("pre");
      if (!p) throw new Error("no code yet");
      return p;
    });
    expect(pre.closest("button")).toBeNull();
  });
});

describe("13: the CSV mini table", () => {
  it("shows 5 rows × 4 columns and counts every row without parsing them", () => {
    const lines = ["a,b,c,d,e", ...Array.from({ length: 42 }, (_, i) => `${i},${i},${i},${i},${i}`)];
    const { container } = render(<CsvMiniPreview text={lines.join("\n")} />);
    expect(container.querySelectorAll("tbody tr")).toHaveLength(5);
    expect(container.querySelectorAll("thead th")).toHaveLength(4);
    expect(csvRowCount(lines.join("\n"))).toBe(42);
  });
});

describe("17: binary footers read like the spec", () => {
  it("the viewer's meta for a file has no draft ordinal either", async () => {
    const { ArtifactPane } = await import("./ArtifactPane");
    const { container } = renderInRoom(<ArtifactPane artifactId="a-manual" />);
    await waitFor(() => expect(container.querySelector(".pane-meta")?.textContent ?? "").toMatch(/^PDF, \d+ pages?$/));
    expect(container.querySelector(".pane-meta")?.textContent ?? "").not.toMatch(/draft/i);
  });

  it("a PDF card's meta is 'PDF, 3 pages' with no draft ordinal", async () => {
    const { container } = renderInRoom(<ArtifactCard artifactId="a-manual" />);
    await waitFor(() => expect(container.querySelector(".c-meta")?.textContent ?? "").toMatch(/^PDF, \d+ pages?$/));
    expect(container.querySelector(".c-meta")?.textContent ?? "").not.toMatch(/draft/i);
  });
});

describe("16: message context menu from the keyboard", () => {
  it("Shift+F10 on a focused group opens the menu with focus on its first item; Escape returns focus", async () => {
    renderInRoom(<Thread />);
    const log = await screen.findByRole("log", { name: "Room messages" });
    const group = within(log).getAllByRole("group").find((g) => g.getAttribute("data-thread-group") === "true")!;
    act(() => group.focus());
    fireEvent.keyDown(group, { key: "F10", shiftKey: true });
    const menu = await screen.findByRole("menu", { name: "Message options" });
    const first = within(menu).getAllByRole("menuitem")[0]!;
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu", { name: "Message options" })).toBeNull());
    expect(document.activeElement).toBe(group);
  });
});

describe("34: the audio card is a named group", () => {
  it("has role=group with its label", () => {
    renderInRoom(<ArtifactCard artifactId="a-audio" />);
    expect(screen.getByRole("group", { name: "nas-fan-check.wav, audio" })).toBeTruthy();
  });
});
