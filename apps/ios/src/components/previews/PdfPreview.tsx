// Ownership: PDF preview in the iPhone build: no page is drawn yet (no QuickLook thumbnail module is installed, and no
// heavy native PDF library is added); the card carries the title and "pdf, 12 pages, 1.7 MB" in its footer.
import type { VersionPreview } from "@parley/core";

export function PdfPreview(_props: { versionId: string | null; preview: VersionPreview | null | undefined; title: string }) {
  return null;
}
