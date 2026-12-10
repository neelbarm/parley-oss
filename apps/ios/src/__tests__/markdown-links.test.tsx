// Ownership: Agent markdown renderer — no remote images ever resolve, link taps and long-presses share the confirm route.
import { render } from "@testing-library/react-native";
import { ProseMarkdown, BLOCK_IMAGE_SOURCE } from "../components/markdown/ProseMarkdown.ios";
import { makeActions, makeState, Providers } from "./harness";

type Captured = Record<string, unknown> & {
  resolveImageSource: (i: { id: string; url: string }) => Promise<unknown>;
  onLinkPress: (e: { url: string }) => void;
  onLinkLongPress: (e: { url: string }) => void;
  selectable: boolean;
};
const captured: Captured[] = [];
jest.mock("react-native-enriched-markdown", () => ({
  EnrichedMarkdownText: (props: Captured) => {
    captured.push(props);
    return null;
  },
}));

async function mount(extra: { selectable?: boolean } = {}) {
  const onLink = jest.fn();
  captured.length = 0;
  await render(
    <Providers state={makeState()} actions={makeActions()}>
      <ProseMarkdown markdown="hello" onLink={onLink} {...extra} />
    </Providers>,
  );
  return { onLink, props: captured[captured.length - 1]! };
}

describe("ProseMarkdown (iPhone)", () => {
  it("resolves every image to an empty uri and routes tap + long-press through onLink", async () => {
    const { onLink, props } = await mount();
    await expect(props.resolveImageSource({ id: "x", url: "https://evil.test/p.png" })).resolves.toEqual({ uri: "" });
    await expect(BLOCK_IMAGE_SOURCE()).resolves.toEqual({ uri: "" });
    props.onLinkPress({ url: "https://a.test" });
    props.onLinkLongPress({ url: "https://b.test" });
    expect(onLink).toHaveBeenNthCalledWith(1, "https://a.test");
    expect(onLink).toHaveBeenNthCalledWith(2, "https://b.test");
    expect(props.selectable).toBe(false);
  });

  it("is selectable only when the viewer asks", async () => {
    const { props } = await mount({ selectable: true });
    expect(props.selectable).toBe(true);
  });
});
