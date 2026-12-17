// "Save to Reference Manager": a bookmarklet, dragged to the bookmarks bar from Settings, that reads the reference on the page it's clicked on and hands it to this app. It replaces a browser extension, so nothing needs installing.
//
// The handover: the bookmarklet opens this app at CLIP_HASH in a new tab (from the click, so no popup blocker stops it), keeping the tab's opener so the two can talk. This app says { type: "rm-clip-ready" } to its opener until the bookmarklet answers with { type: "rm-clip", clip, pdf }, sent to this app's origin only. Everything in it comes from someone else's page, so readClipMessage checks every value, and nothing is saved until the person confirms the usual Add a reference preview.

/** The address fragment that opens this app to receive a clip. */
export const CLIP_HASH = "#clip";
/** The largest PDF accepted from a page: a long thesis, with room to spare. */
export const MAX_CLIP_PDF_BYTES = 200 * 1024 * 1024;
const MAX_TEXT = 2_000;
const MAX_AUTHORS = 500;

/** What the bookmarklet read from the page. */
export interface PageClip {
  /** The page's address: the article's landing page, or the PDF itself. */
  url: string;
  title: string | null;
  doi: string | null;
  /** One person per entry, as the page lists them ("Smith, John" or "John Smith"). */
  authors: string[];
  /** The publication date as the page gives it, in any format (see yearFromInput). */
  date: string | null;
  journal: string | null;
  /** The page is a PDF, open in the browser's own viewer. */
  isPdf: boolean;
  /** Why the PDF couldn't be brought along, for the preview to say; null when there was none to fetch, or it came. */
  pdfNote: string | null;
}

/** A clip with the PDF it brought, if any, as a File ready for import. */
export interface ReceivedClip {
  clip: PageClip;
  pdf: File | null;
}

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim()
    ? value.replace(/\s+/g, " ").trim().slice(0, MAX_TEXT)
    : null;

/** The clip in a message from the bookmarklet, checked value by value, or null when it isn't one. Only http(s) addresses are kept, and a PDF only if its bytes start as a PDF's do. `senderOrigin` is the message event's own origin, which the browser sets and the sender can't: the clip's address must be on it, so a page can't pass its reference off as another site's ("Add from" names the host). */
export async function readClipMessage(
  data: unknown,
  senderOrigin: string,
): Promise<ReceivedClip | null> {
  if (!data || typeof data !== "object") return null;
  const message = data as { type?: unknown; clip?: unknown; pdf?: unknown };
  if (message.type !== "rm-clip" || !message.clip) return null;
  const raw = message.clip as Record<string, unknown>;
  const url = webUrl(raw.url);
  if (!url || new URL(url).origin !== senderOrigin) return null;
  const clip: PageClip = {
    url,
    title: text(raw.title),
    doi: text(raw.doi),
    authors: Array.isArray(raw.authors)
      ? raw.authors
          .slice(0, MAX_AUTHORS)
          .map(text)
          .filter((a): a is string => a !== null)
      : [],
    date: text(raw.date),
    journal: text(raw.journal),
    isPdf: raw.isPdf === true,
    pdfNote: text(raw.pdfNote),
  };
  let pdf: File | null = null;
  if (message.pdf instanceof Blob) {
    if (message.pdf.size > MAX_CLIP_PDF_BYTES) {
      clip.pdfNote = "The PDF is too large to bring along.";
    } else if (!(await startsAsPdf(message.pdf))) {
      clip.pdfNote =
        "The site sent a web page instead of the PDF, perhaps a sign-in or a check.";
    } else {
      pdf = new File([message.pdf], pdfName(url), { type: "application/pdf" });
    }
  }
  return { clip, pdf };
}

async function startsAsPdf(blob: Blob): Promise<boolean> {
  const head = new Uint8Array(await blob.slice(0, 1024).arrayBuffer());
  // "%PDF-" within the first kilobyte, as PDF readers allow.
  for (let i = 0; i + 5 <= head.length; i++) {
    if (
      head[i] === 0x25 &&
      head[i + 1] === 0x50 &&
      head[i + 2] === 0x44 &&
      head[i + 3] === 0x46 &&
      head[i + 4] === 0x2d
    )
      return true;
  }
  return false;
}

function webUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > MAX_TEXT) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.href
      : null;
  } catch {
    return null;
  }
}

/** The paths publishers put a DOI in: /doi/10.…, /doi/pdf/10.… (Taylor & Francis, Wiley, SAGE, ACS and others), /article/10.… and /content/pdf/10.….pdf (Springer), and doi.org itself. Only the page's own address is read, never its text. */
const DOI_PATH =
  /^\/(?:doi\/(?:(?:abs|full|pdf|epdf|pdfdirect|epub|reader|book)\/)?|article\/|chapter\/|content\/pdf\/)?(10\.\d{4,9}\/[^?#\s]+?)(?:\.pdf)?\/?$/i;

/** The DOI in a publisher's page address, or null. A PDF page in the browser's viewer has no tags to read, but its address usually names the DOI. */
export function doiFromUrl(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  let path: string;
  try {
    path = decodeURIComponent(parsed.pathname);
  } catch {
    return null;
  }
  if (/^(?:dx\.)?doi\.org$/i.test(parsed.hostname)) path = `/doi${path}`;
  const match = DOI_PATH.exec(path);
  return match ? match[1] : null;
}

/** A file name for a PDF from its address: its last path segment when that is a .pdf, else "article.pdf". Import renames it anyway (see syncFileNames). */
function pdfName(url: string): string {
  let last = "";
  try {
    last = decodeURIComponent(new URL(url).pathname.split("/").pop() ?? "");
  } catch {
    // A malformed escape such as "%E0%A4%A": no name to keep.
  }
  return /^[\w.-]{1,120}\.pdf$/i.test(last) ? last : "article.pdf";
}

/**
 * The bookmarklet itself, run on the page it's clicked on. Kept to plain modern JavaScript with no dependencies, as it runs on any site. Reads, in order of trust: the citation_* meta tags publishers add for Google Scholar, then Dublin Core and PRISM tags, then Open Graph and the page title. A DOI is taken only from those tags (or an arXiv ID), never from the page's text, whose reference list is full of other papers' DOIs.
 */
function bookmarklet(appUrl: string, appOrigin: string) {
  const meta = (...names: string[]) => {
    for (const name of names) {
      const el = document.querySelector<HTMLMetaElement>(
        `meta[name="${name}" i], meta[property="${name}" i]`,
      );
      if (el?.content?.trim()) return el.content.trim();
    }
    return "";
  };
  const metas = (name: string) =>
    [
      ...document.querySelectorAll<HTMLMetaElement>(`meta[name="${name}" i]`),
    ].map((el) => el.content.trim());
  const isPdf = document.contentType === "application/pdf";
  const doiOf = (value: string) =>
    /10\.\d{4,9}\/\S+/.exec(decodeURIComponent(value))?.[0] ?? "";
  const arxiv = meta("citation_arxiv_id");
  const doi =
    doiOf(
      meta(
        "citation_doi",
        "dc.identifier",
        "prism.doi",
        "bepress_citation_doi",
      ),
    ) || (arxiv ? `10.48550/arXiv.${arxiv}` : "");
  const gh = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/(.+\.pdf)$/i.exec(
    location.href.split(/[?#]/)[0],
  );
  const embedded = document.querySelector<HTMLEmbedElement | HTMLIFrameElement>(
    'embed[type="application/pdf"], iframe[src*=".pdf" i], iframe[src*="getPDF" i]',
  )?.src;
  const pdfUrl = isPdf
    ? location.href
    : gh
      ? `https://raw.githubusercontent.com/${gh[1]}/${gh[2]}/${gh[3]}`
      : meta("citation_pdf_url") || embedded || "";
  const clip = {
    url: location.href,
    title: isPdf
      ? ""
      : meta("citation_title", "dc.title", "og:title") || document.title,
    doi,
    authors: metas("citation_author").length
      ? metas("citation_author")
      : metas("dc.creator"),
    date: meta(
      "citation_publication_date",
      "citation_date",
      "citation_online_date",
      "dc.date",
      "prism.publicationdate",
    ),
    journal: meta(
      "citation_journal_title",
      "citation_conference_title",
      "prism.publicationname",
    ),
    isPdf,
    pdfNote: "",
  };
  // Opened now, inside the click, or the popup blocker would stop it once the PDF had been fetched.
  const app = window.open(`${appUrl}#clip`, "_blank");
  if (!app) {
    alert("Your browser blocked the Reference Manager's window.");
    return;
  }
  const pdf: Promise<Blob | null> = pdfUrl
    ? fetch(new URL(pdfUrl, location.href), {
        credentials:
          new URL(pdfUrl, location.href).origin === location.origin
            ? "include"
            : "omit",
      })
        .then((response) => {
          if (!response.ok) throw new Error(String(response.status));
          return response.blob();
        })
        .catch(() => {
          clip.pdfNote =
            "The site doesn't let other pages fetch its PDF. Download it and drop it on the reference.";
          return null;
        })
    : Promise.resolve(null);
  let sent = false;
  window.addEventListener("message", (event) => {
    if (sent || event.source !== app || event.data?.type !== "rm-clip-ready")
      return;
    sent = true;
    void pdf.then((blob) =>
      app.postMessage({ type: "rm-clip", clip, pdf: blob }, appOrigin),
    );
  });
}

/** The bookmarklet as a javascript: address for a link to drag to the bookmarks bar, sending to the app at `appUrl`. */
export function bookmarkletHref(appUrl: string): string {
  const app = new URL(appUrl);
  app.hash = "";
  app.search = "";
  const source = `(${bookmarklet.toString()})(${JSON.stringify(app.href)},${JSON.stringify(app.origin)})`;
  return `javascript:${encodeURIComponent(source)}`;
}
