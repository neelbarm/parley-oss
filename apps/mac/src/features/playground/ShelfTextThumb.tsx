// Ownership: the Playground's real miniatures: each shelf thumbnail is the object itself drawn at 240 x 160 in the
// thumb palette and scaled to the cell (script lines, table rows, memo text, waveform, a video frame with the play disc, a link
// excerpt), never an icon on a tile. Text is loaded only once the cell nears the screen. Agent text is shown as plain text.
import { MAX_UPLOAD_BYTES, inspectUntrustedText } from "@parley/core";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useBackend } from "../../data/RoomContext";
import type { ArtifactSummary, RoomBackend } from "../../data/types";
import { Icon } from "../../ui/icons";
import { imageObjectUrl } from "../artifacts/previews/imageType";
import { officeKindSentence } from "../artifacts/previews/kindMap";
import { loadArtifactDetail, loadVersionText, parseBlocks } from "../artifacts/useArtifactContent";
import { reportExcerpt } from "../report/reportModel";
import { LiveThumb } from "../live/LiveThumb";
import { isLiveKind } from "../live/liveModel";
import { useLiveShelf } from "../live/useLiveObject";

export type ThumbLine = { kind: "title" | "text" | "check" | "row" | "head" | "code"; text: string; cells?: string[]; done?: boolean };

const MAX_LINES = 9;
const clip = (s: string, n = 96) => inspectUntrustedText(s).displayPlainText.replace(/\s+/g, " ").trim().slice(0, n);
const TEXT_KINDS = new Set(["blocks", "markdown", "html", "app", "svg", "csv", "json", "code"]);

/** Visible words of an HTML page: no tags, scripts or styles reach the screen (it is untrusted). */
function htmlWords(html: string): { title: string | null; lines: string[] } {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? null;
  const body = html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/(p|div|h[1-6]|li|tr|section|header|footer|br)\s*>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
  return { title: title ? title.replace(/<[^>]*>/g, "") : null, lines: body.split(/\n/).map((l) => l.trim()).filter(Boolean) };
}

/** The first lines of an object as the miniature draws them. Pure, so it is tested without a backend. */
export function thumbLines(kind: ArtifactSummary["kind"], title: string, text: string, ticks: Record<string, boolean> = {}): ThumbLine[] {
  const out: ThumbLine[] = [];
  if (kind === "blocks") {
    const blocks = parseBlocks(text);
    out.push({ kind: "title", text: clip(title) });
    for (const b of blocks?.blocks ?? []) {
      if (out.length >= MAX_LINES) break;
      if (b.type === "heading") {
        // A leading heading that repeats the title is drawn once.
        if (out.length === 1 && clip(b.text).toLowerCase() === out[0]!.text.toLowerCase()) continue;
        out.push({ kind: "title", text: clip(b.text) });
      } else if (b.type === "report") out.push({ kind: "text", text: clip(reportExcerpt(b.text), 220) });
      else if (b.type === "text" || b.type === "callout") out.push({ kind: "text", text: clip(b.text, 220) });
      else if (b.type === "checklist")
        for (const it of b.items.slice(0, 5)) out.push({ kind: "check", text: clip(it.text), done: it.id in ticks ? Boolean(ticks[it.id]) : Boolean(it.done) });
      else if (b.type === "table") {
        out.push({ kind: "head", text: "", cells: b.headers.slice(0, 4).map((h) => clip(h, 20)) });
        for (const r of b.rows.slice(0, 5)) out.push({ kind: "row", text: "", cells: r.slice(0, 4).map((c) => clip(c, 20)) });
      } else if (b.type === "link_list") for (const it of b.items.slice(0, 3)) out.push({ kind: "text", text: clip(it.label) });
    }
    return out.slice(0, MAX_LINES);
  }
  if (kind === "html" || kind === "app" || kind === "svg") {
    const w = htmlWords(text);
    out.push({ kind: "title", text: clip(w.title ?? title) });
    for (const l of w.lines) {
      if (out.length >= MAX_LINES) break;
      if (clip(l).toLowerCase() === out[0]!.text.toLowerCase()) continue;
      out.push({ kind: "text", text: clip(l, 220) });
    }
    return out;
  }
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (kind === "csv") {
    const [head, ...rows] = lines;
    if (head) out.push({ kind: "head", text: "", cells: head.split(",").slice(0, 4).map((c) => clip(c, 20)) });
    for (const r of rows.slice(0, 7)) out.push({ kind: "row", text: "", cells: r.split(",").slice(0, 4).map((c) => clip(c, 20)) });
    return out;
  }
  if (kind === "json" || kind === "code") return lines.slice(0, MAX_LINES).map((l) => ({ kind: "code", text: inspectUntrustedText(l).displayPlainText.slice(0, 64) }));
  // markdown and anything else with words: a "#" line is a title, the rest is prose.
  for (const l of lines.slice(0, MAX_LINES)) {
    const h = /^#{1,6}\s+(.*)$/.exec(l);
    const task = /^\s*[-*]\s+\[([ xX])\]\s+(.*)$/.exec(l);
    if (h) out.push({ kind: "title", text: clip(h[1] ?? "") });
    else if (task) out.push({ kind: "check", text: clip(task[2] ?? ""), done: (task[1] ?? " ") !== " " });
    else out.push({ kind: "text", text: clip(l.replace(/^\s*(?:[-*]|>)\s+/, "").replace(/\*\*|__|`/g, ""), 220) });
  }
  if (out[0]?.kind !== "title") out.unshift({ kind: "title", text: clip(title) });
  return out.slice(0, MAX_LINES);
}

/** True once the element nears the screen. Without IntersectionObserver it answers `fallback`. */
function useNear(ref: RefObject<HTMLElement | null>, enabled: boolean, fallback: boolean): boolean {
  const [near, setNear] = useState(() => typeof IntersectionObserver === "undefined" && fallback);
  useEffect(() => {
    if (!enabled || near || !ref.current || typeof IntersectionObserver === "undefined") return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNear(true);
          obs.disconnect();
        }
      },
      { rootMargin: "200px" },
    );
    obs.observe(ref.current);
    return () => obs.disconnect();
  }, [enabled, near, ref]);
  return near;
}

/** Shelf image thumbnails: object URLs shared by version id across cells and visits (oldest revoked past the cap). */
const THUMB_CAP = 60;
const thumbUrls = new Map<string, Promise<string | null>>();

function thumbUrlFor(backend: RoomBackend, versionId: string): Promise<string | null> {
  const hit = thumbUrls.get(versionId);
  if (hit) return hit;
  const p = backend
    .getVersionBytes(versionId, { maxBytes: MAX_UPLOAD_BYTES })
    .then(({ bytes, mime }) => (typeof URL.createObjectURL === "function" ? imageObjectUrl(bytes, mime) : null))
    .catch(() => {
      thumbUrls.delete(versionId);
      return null;
    });
  thumbUrls.set(versionId, p);
  while (thumbUrls.size > THUMB_CAP) {
    const [oldest, url] = thumbUrls.entries().next().value as [string, Promise<string | null>];
    thumbUrls.delete(oldest);
    void url.then((u) => u && URL.revokeObjectURL(u));
  }
  return p;
}

/**
 * What a miniature needs from the object, loaded through the shared detail cache once it nears the screen: the current
 * version's text (text kinds), its link (links) or an object URL (images). Nothing is requested for cells never seen.
 */
export function useObjectContent(artifact: ArtifactSummary): { ref: RefObject<HTMLSpanElement | null>; text: string | null; url: string | null; image: string | null } {
  const backend = useBackend();
  const ref = useRef<HTMLSpanElement | null>(null);
  const isImage = artifact.kind === "image";
  const wantsText = TEXT_KINDS.has(artifact.kind);
  const wantsUrl = artifact.kind === "link";
  // Images load without an observer (the old shelf did too); text waits for one.
  const near = useNear(ref, isImage || wantsText || wantsUrl, isImage);
  const [text, setText] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [image, setImage] = useState<string | null>(null);
  useEffect(() => {
    if (!near) return;
    let alive = true;
    void (async () => {
      const d = await loadArtifactDetail(backend, artifact.id, artifact.currentVersion);
      const v = d?.versions.find((x) => x.n === artifact.currentVersion) ?? d?.versions[d.versions.length - 1];
      if (!v || !alive) return;
      if (wantsUrl) setUrl(v.url);
      if (wantsText) {
        const t = await loadVersionText(backend, v.id);
        if (alive) setText(t);
      }
      if (isImage) {
        const u = await thumbUrlFor(backend, v.id);
        if (alive) setImage(u);
      }
    })().catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [backend, artifact.id, artifact.currentVersion, near, wantsText, wantsUrl, isImage]);
  return { ref, text, url, image };
}

export function formatDuration(ms: number | null | undefined): string | null {
  if (!ms || !Number.isFinite(ms) || ms <= 0) return null;
  const totalSec = Math.round(ms / 1000);
  return `${Math.floor(totalSec / 60)}:${String(totalSec % 60).padStart(2, "0")}`;
}

/** Waveform bars 0..1: the stored peaks (0..255), or a placeholder seeded from the file id so it is stable. */
export function waveBars(artifact: ArtifactSummary, n: number): number[] {
  const peaks = artifact.preview?.waveform?.length ? artifact.preview.waveform : null;
  if (peaks) return Array.from({ length: n }, (_, i) => Math.max(0.08, (peaks[Math.floor((i * peaks.length) / n)] ?? 80) / 255));
  let h = 2166136261;
  for (const ch of artifact.id) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return Array.from({ length: n }, (_, i) => {
    h = Math.imul(h ^ (i + 1), 2654435761) >>> 0;
    const env = 0.35 + 0.65 * Math.sin((Math.PI * (i + 1)) / (n + 1));
    return Math.max(0.1, env * (0.35 + ((h % 1000) / 1000) * 0.65));
  });
}

function hostOf(url: string | null): { host: string; path: string } | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    const path = u.pathname.split("/").filter(Boolean).slice(0, 2).join(" / ");
    return { host: u.host.replace(/^www\./, ""), path };
  } catch {
    return null;
  }
}

/** A code or data line: a comment is faint, a key (or the command word) is ink, the rest dim. */
function CodeLine({ text }: { text: string }) {
  if (/^\s*(#|\/\/|--\s)/.test(text)) return <em>{text}</em>;
  const kv = /^(\s*"?[\w.@/-]+"?\s*:)(.*)$/.exec(text);
  if (kv) return (
    <>
      <strong>{kv[1]}</strong>
      {kv[2]}
    </>
  );
  const word = /^(\s*)(\S+)(.*)$/.exec(text);
  if (word && /^[a-z][\w.-]*$/i.test(word[2] ?? "") && !/[{}[\]]/.test(word[2] ?? "")) return (
    <>
      {word[1]}
      <strong>{word[2]}</strong>
      {word[3]}
    </>
  );
  return <>{text}</>;
}

/** Loading (8.5): two bars on the miniature's ground until the object's own lines arrive. */
function Waiting() {
  return (
    <span className="t-wait" aria-hidden="true">
      <i />
      <i />
    </span>
  );
}

/** The lines of a text object drawn as a document, a table or code: used by the miniature and by the "Changed" cards. */
export function TextMini({ kind, lines, title }: { kind: ArtifactSummary["kind"]; lines: ThumbLine[] | null; title: string }) {
  if (lines === null) return <Waiting />;
  if (kind === "csv") {
    return (
      <>
        {lines.map((l, i) => (
          <span key={i} className={`mini-r ${l.kind === "head" ? "is-head" : ""}`}>
            {(l.cells ?? []).map((c, j) => (
              <span key={j}>{c}</span>
            ))}
          </span>
        ))}
      </>
    );
  }
  if (kind === "code" || kind === "json") {
    return (
      <>
        {lines.map((l, i) => (
          <span key={i} className="mini-code">
            <CodeLine text={l.text} />
          </span>
        ))}
      </>
    );
  }
  void title;
  const body: ReactNode[] = [];
  const all = lines;
  let rows: ThumbLine[] = [];
  const flushRows = (key: number) => {
    if (rows.length === 0) return;
    const r = rows;
    rows = [];
    body.push(
      <span key={`t${key}`} className="mini-table">
        {r.map((x, i) => (
          <span key={i} className={`mini-r ${x.kind === "head" ? "is-head" : ""}`}>
            {(x.cells ?? []).map((c, j) => (
              <span key={j}>{c}</span>
            ))}
          </span>
        ))}
      </span>,
    );
  };
  all.forEach((l, i) => {
    if (l.kind === "head" || l.kind === "row") {
      rows.push(l);
      return;
    }
    flushRows(i);
    if (l.kind === "title") body.push(<b key={i}>{l.text}</b>);
    else if (l.kind === "check")
      body.push(
        <span key={i} className={`mini-check ${l.done ? "is-done" : ""}`}>
          <i className="mini-box" aria-hidden="true">
            {l.done ? <Icon name="check" size={12} stroke={2} /> : null}
          </i>
          {l.text}
        </span>,
      );
    else body.push(<span key={i} className="mini-p">{l.text}</span>);
  });
  flushRows(all.length);
  return <>{body}</>;
}

/** The miniature itself (240 x 160, scaled by `--ts` on the grid). */
/** A map, board or list is drawn from its stored shape; everything else from its content. */
export function ShelfThumb({ artifact }: { artifact: ArtifactSummary }) {
  if (isLiveKind(artifact.kind)) return <LiveShelfThumb artifact={artifact} />;
  return <FileShelfThumb artifact={artifact} />;
}

function LiveShelfThumb({ artifact }: { artifact: ArtifactSummary }) {
  const shape = useLiveShelf()[artifact.id]?.shape ?? null;
  return (
    <span className="thumb" aria-hidden="true" data-kind={artifact.kind} data-rendered={shape ? "true" : "false"}>
      <span className={`t t-live t-${artifact.kind}`}>
        <LiveThumb kind={artifact.kind as "map" | "board" | "list"} shape={shape} />
      </span>
    </span>
  );
}

function FileShelfThumb({ artifact }: { artifact: ArtifactSummary }) {
  const { ref, text, url, image } = useObjectContent(artifact);
  const k = artifact.kind;
  let inner: ReactNode;
  let cls: string;
  if (k === "image") {
    cls = "t-image";
    inner = image ? <img src={image} alt="" draggable={false} /> : null;
  } else if (k === "audio") {
    cls = "t-audio";
    inner = waveBars(artifact, 44).map((p, i) => <i key={i} style={{ height: `${Math.round(10 + p * 110)}px` }} />);
  } else if (k === "video") {
    cls = "t-video";
    const dur = formatDuration(artifact.preview?.durationMs);
    inner = (
      <>
        <span className="mini-code">
          <strong>{clip(artifact.title.replace(/\.[a-z0-9]{2,5}$/i, ""), 40)}</strong>
        </span>
        {dur ? <span className="mini-code">{dur}</span> : null}
        {artifact.preview?.width && artifact.preview.height ? (
          <span className="mini-code">
            {artifact.preview.width} x {artifact.preview.height}
          </span>
        ) : null}
        <span className="t-disc">
          <Icon name="play" size={18} filled />
        </span>
      </>
    );
  } else if (k === "link") {
    cls = "t-link";
    const h = hostOf(url);
    inner = url ? (
      <>
        {h ? <span className="t-u">{h.path ? `${h.host} / ${h.path}` : h.host}</span> : null}
        <b>{clip(artifact.title)}</b>
        <span className="mini-p">{clip(url, 140)}</span>
      </>
    ) : (
      <Waiting />
    );
  } else if (k === "pdf" || k === "office") {
    cls = "t-doc t-file";
    const pages = artifact.preview?.pageCount;
    inner = (
      <>
        <b>{clip(artifact.title.replace(/\.[a-z0-9]{2,5}$/i, ""))}</b>
        <span className="mini-p">
          {k === "pdf" ? `PDF${pages ? `, ${pages} ${pages === 1 ? "page" : "pages"}` : ""}.` : officeKindSentence(artifact.title, artifact.preview?.bytes)}
        </span>
      </>
    );
  } else {
    const lines = text !== null ? thumbLines(k, artifact.title, text, artifact.ticks) : null;
    cls = k === "csv" ? "t-table" : k === "code" || k === "json" ? "t-code" : "t-doc";
    inner = <TextMini kind={k} lines={lines} title={artifact.title} />;
  }
  return (
    <span ref={ref} className="thumb" aria-hidden="true" data-kind={k} data-rendered={text !== null || image !== null || url !== null ? "true" : "false"}>
      <span className={`t ${cls}`}>{inner}</span>
    </span>
  );
}

/** For tests and callers that only need the text kinds (the old export name). */
export function ShelfTextThumb({ artifact }: { artifact: ArtifactSummary }) {
  return <ShelfThumb artifact={artifact} />;
}
