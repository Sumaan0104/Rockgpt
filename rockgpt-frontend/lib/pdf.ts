import { extractText } from "unpdf";

export const MAX_PDF_BYTES = Math.floor(3.2 * 1024 * 1024); // 3.2 MB raw limit (~4.25 MB base64)
export const MAX_PDF_TEXT_CHARS = 22_000;
export const MAX_PDF_HISTORY_CHARS = 4_500;
const MIN_TOTAL_TEXT_CHARS = 50;
const SCANNED_CHARS_PER_PAGE = 45;

export const VISUAL_PDF_QUERY_RE =
  /\b(scan|scanned|ocr|chart|graph|diagram|figure|plot|table\s+layout|handwrit|signature|stamp|seal|logo|image\s+inside|photo\s+on\s+page|visual|screenshot)\b/i;

export type PdfAttachmentLike = {
  name?: string;
  type?: string;
  size?: number;
  text?: string;
  dataUrl?: string;
  url?: string;
};

export type PdfInspectionResult =
  | {
      ok: true;
      name: string;
      totalPages: number;
      byteSize: number;
      nonWsChars: number;
      avgCharsPerPage: number;
      isLikelyScanned: boolean;
      needsMultimodal: boolean;
      truncated: boolean;
      pagesIncluded: number[];
      formattedText: string;
      historyExcerpt: string;
      base64Data: string;
    }
  | {
      ok: false;
      name: string;
      status: "too_large" | "corrupt" | "encrypted" | "empty";
      error: string;
    };

export function isPdfAttachment(att?: PdfAttachmentLike | null): boolean {
  if (!att) return false;
  const type = String(att.type || "").toLowerCase();
  const name = String(att.name || "").toLowerCase();
  const src = String(att.dataUrl || att.url || "").toLowerCase();
  return (
    type === "application/pdf" ||
    name.endsWith(".pdf") ||
    src.startsWith("data:application/pdf")
  );
}

export function formatPdfBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function cleanPdfPageText(raw: string): string {
  return String(raw || "")
    .replace(/\u0000/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function formatPagesWithBudget(pages: string[], totalPages: number, charBudget = MAX_PDF_TEXT_CHARS) {
  const sections: string[] = [];
  const pagesIncluded: number[] = [];
  let used = 0;
  let truncated = false;

  for (let i = 0; i < pages.length; i++) {
    const pageNum = i + 1;
    const body = pages[i];
    if (!body) continue;
    const header = `[Page ${pageNum} of ${totalPages}]\n`;
    const block = `${header}${body}\n`;

    if (used + block.length <= charBudget) {
      sections.push(block);
      pagesIncluded.push(pageNum);
      used += block.length + 1;
    } else {
      const remaining = charBudget - used - header.length - 40;
      if (remaining > 180) {
        sections.push(`${header}${body.slice(0, remaining).trimEnd()}\n[...truncated...]`);
        pagesIncluded.push(pageNum);
      }
      truncated = true;
      break;
    }
  }

  return {
    formattedText: sections.join("\n").trim(),
    pagesIncluded,
    truncated,
  };
}

export async function inspectPdfAttachment(
  att: PdfAttachmentLike,
  userQuery = ""
): Promise<PdfInspectionResult> {
  const safeName = String(att.name || "document.pdf").trim() || "document.pdf";
  const rawSource = String(att.dataUrl || att.url || "");

  // If no binary dataUrl was uploaded (e.g., restored prior turn with stored text)
  const b64Match = rawSource.match(/^data:application\/pdf(?:;[^;,]+)*;base64,(.+)$/i);
  if (!b64Match) {
    if (att.text && att.text.trim()) {
      const cleaned = cleanPdfPageText(att.text);
      return {
        ok: true,
        name: safeName,
        totalPages: 1,
        byteSize: Buffer.byteLength(cleaned, "utf8"),
        nonWsChars: cleaned.replace(/\s+/g, "").length,
        avgCharsPerPage: cleaned.replace(/\s+/g, "").length,
        isLikelyScanned: false,
        needsMultimodal: false,
        truncated: false,
        pagesIncluded: [1],
        formattedText: cleaned.slice(0, MAX_PDF_TEXT_CHARS),
        historyExcerpt: cleaned.slice(0, MAX_PDF_HISTORY_CHARS),
        base64Data: "",
      };
    }
    return {
      ok: false,
      name: safeName,
      status: "empty",
      error: `PDF "${safeName}" has no readable content attached. Please re-upload the PDF file.`,
    };
  }

  const base64Data = b64Match[1].replace(/\s+/g, "");
  let buf: Buffer;
  try {
    buf = Buffer.from(base64Data, "base64");
  } catch {
    return {
      ok: false,
      name: safeName,
      status: "corrupt",
      error: `PDF "${safeName}" could not be decoded and appears corrupted.`,
    };
  }

  if (!buf || buf.length < 16) {
    return {
      ok: false,
      name: safeName,
      status: "empty",
      error: `PDF "${safeName}" is empty or incomplete.`,
    };
  }

  if (buf.length > MAX_PDF_BYTES) {
    return {
      ok: false,
      name: safeName,
      status: "too_large",
      error: `PDF "${safeName}" (${formatPdfBytes(buf.length)}) exceeds the 3 MB limit for live inspection.`,
    };
  }

  const head = buf.subarray(0, 64).toString("latin1");
  if (!head.includes("%PDF-")) {
    return {
      ok: false,
      name: safeName,
      status: "corrupt",
      error: `File "${safeName}" does not have a valid %PDF header and may be corrupted.`,
    };
  }

  try {
    const extractionPromise = extractText(new Uint8Array(buf), { mergePages: false });
    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("PDF_PARSE_TIMEOUT")), 4500)
    );
    const parsed = await Promise.race([extractionPromise, timeoutPromise]);

    const rawPages = Array.isArray(parsed?.text)
      ? parsed.text
      : [typeof parsed?.text === "string" ? parsed.text : ""];
    const totalPages = Math.max(1, Number(parsed?.totalPages) || rawPages.length || 1);
    const cleanedPages = rawPages.map(cleanPdfPageText);
    const nonWsChars = cleanedPages.reduce(
      (sum, p) => sum + p.replace(/\s+/g, "").length,
      0
    );
    const avgCharsPerPage = totalPages > 0 ? nonWsChars / totalPages : nonWsChars;
    const isLikelyScanned =
      nonWsChars < MIN_TOTAL_TEXT_CHARS || avgCharsPerPage < SCANNED_CHARS_PER_PAGE;

    const { formattedText, pagesIncluded, truncated } = formatPagesWithBudget(
      cleanedPages,
      totalPages,
      MAX_PDF_TEXT_CHARS
    );

    const wantsVisual = VISUAL_PDF_QUERY_RE.test(userQuery || "");
    const needsMultimodal = isLikelyScanned || wantsVisual || truncated;

    const summaryHeader = `[PDF Document: "${safeName}" | ${totalPages} page${totalPages === 1 ? "" : "s"} | ${formatPdfBytes(buf.length)} | ${
      isLikelyScanned ? "Scanned / image-based PDF (low/no selectable text)" : `Extracted text (${pagesIncluded.length}/${totalPages} pages)`
    }]`;

    const fullFormattedText = formattedText
      ? `${summaryHeader}\n${formattedText}`
      : `${summaryHeader}\nNo selectable text layer detected on any page.`;

    const historyExcerpt = formattedText
      ? `${summaryHeader}\n${formattedText.slice(0, MAX_PDF_HISTORY_CHARS)}${formattedText.length > MAX_PDF_HISTORY_CHARS ? "\n[...]" : ""}`
      : `${summaryHeader}\n[Scanned PDF analyzed via visual OCR.]`;

    return {
      ok: true,
      name: safeName,
      totalPages,
      byteSize: buf.length,
      nonWsChars,
      avgCharsPerPage,
      isLikelyScanned,
      needsMultimodal,
      truncated,
      pagesIncluded,
      formattedText: fullFormattedText,
      historyExcerpt,
      base64Data,
    };
  } catch (err: any) {
    const msg = String(err?.message || err || "");
    if (/password|encrypt/i.test(msg) || /PasswordException/i.test(String(err?.name || ""))) {
      return {
        ok: false,
        name: safeName,
        status: "encrypted",
        error: `PDF "${safeName}" is password-protected or encrypted and cannot be read.`,
      };
    }
    return {
      ok: false,
      name: safeName,
      status: "corrupt",
      error: `PDF "${safeName}" could not be read cleanly (${msg === "PDF_PARSE_TIMEOUT" ? "parsing timed out" : "invalid or damaged PDF structure"}).`,
    };
  }
}
