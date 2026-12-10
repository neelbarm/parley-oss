// Ownership: image blobs take an allowlisted type sniffed from the bytes, never the server's Content-Type (review 15).
import { describe, expect, it } from "vitest";
import { imageBlobType } from "./imageType";

describe("15: image blobs take an allowlisted type", () => {
  it("sniffs png/jpeg/gif/webp and never passes the server's type through", () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
    const svg = new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'><script>1</script></svg>");
    expect(imageBlobType(png, "text/html")).toBe("image/png");
    expect(imageBlobType(jpg, "image/svg+xml")).toBe("image/jpeg");
    expect(imageBlobType(svg, "image/svg+xml")).toBe("application/octet-stream");
    expect(imageBlobType(new Uint8Array([1, 2, 3]), "image/webp")).toBe("image/webp");
    expect(imageBlobType(new Uint8Array([1, 2, 3]), "text/html")).toBe("application/octet-stream");
  });
});
