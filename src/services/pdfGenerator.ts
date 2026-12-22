import fs from "node:fs/promises";
import path from "node:path";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, type PDFFont, type PDFPage, rgb } from "pdf-lib";
import { env } from "../config/env.js";
import type { ProposalDraft, ProposalItem } from "../types/patch.js";

export type GenerateProposalPdfOptions = {
  draft: ProposalDraft;
  outputDir?: string;
  fontPath?: string;
  senderBrand?: string;
  senderContacts?: string;
};

export type GeneratedPdfResult = {
  filePath: string;
  fileName: string;
  pageCount: number;
  /** Алиасы для совместимости с voiceHandler */
  localPath: string;
};

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN_X = 40;
const MARGIN_TOP = 42;
const MARGIN_BOTTOM = 44;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2;

const COLOR_DARK = rgb(0.11, 0.13, 0.17);
const COLOR_MUTED = rgb(0.42, 0.46, 0.52);
const COLOR_ACCENT = rgb(0.09, 0.36, 0.72);
const COLOR_WARN = rgb(0.72, 0.25, 0.08);
const COLOR_BORDER = rgb(0.84, 0.87, 0.91);
const COLOR_ROW_ALT = rgb(0.97, 0.98, 0.99);
const COLOR_SUMMARY_BG = rgb(0.94, 0.97, 1.0);

function formatKzt(amount: number): string {
  const rounded = Math.round(Number.isFinite(amount) ? amount : 0);
  const grouped = rounded.toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return `${grouped} ₸`;
}

function formatQty(qty: number): string {
  if (!Number.isFinite(qty)) return "0";
  return Number.isInteger(qty) ? String(qty) : qty.toFixed(2).replace(".", ",");
}

function sanitizeFileSlug(input: string): string {
  const cleaned = input
    .trim()
    .replace(/[^a-zA-Zа-яА-ЯёЁ0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned.slice(0, 36) || "Client";
}

function wrapTextToLines(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number,
): string[] {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\t/g, " ");
  const paragraphs = normalized.split("\n");
  const lines: string[] = [];

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) {
      lines.push("");
      continue;
    }

    const words = trimmed.split(/\s+/);
    let currentLine = "";

    for (const word of words) {
      const candidate = currentLine ? `${currentLine} ${word}` : word;
      const width = font.widthOfTextAtSize(candidate, fontSize);

      if (width <= maxWidth) {
        currentLine = candidate;
      } else {
        if (currentLine) {
          lines.push(currentLine);
        }
        if (font.widthOfTextAtSize(word, fontSize) > maxWidth) {
          let chunk = "";
          for (const ch of word) {
            const nextChunk = chunk + ch;
            if (font.widthOfTextAtSize(nextChunk, fontSize) <= maxWidth) {
              chunk = nextChunk;
            } else {
              if (chunk) lines.push(chunk);
              chunk = ch;
            }
          }
          currentLine = chunk;
        } else {
          currentLine = word;
        }
      }
    }

    if (currentLine) {
      lines.push(currentLine);
    }
  }

  return lines.length > 0 ? lines : [""];
}

function drawFooter(
  page: PDFPage,
  font: PDFFont,
  pageNumber: number,
  totalPages: number,
): void {
  const footerY = 24;
  const note =
    "Черновик сформирован голосом — проверьте позиции и условия перед отправкой клиенту.";
  const pageLabel = `Стр. ${pageNumber} из ${totalPages}`;

  page.drawLine({
    start: { x: MARGIN_X, y: footerY + 12 },
    end: { x: PAGE_WIDTH - MARGIN_X, y: footerY + 12 },
    thickness: 0.7,
    color: COLOR_BORDER,
  });

  page.drawText(note, {
    x: MARGIN_X,
    y: footerY,
    size: 7.5,
    font,
    color: COLOR_MUTED,
  });

  const labelWidth = font.widthOfTextAtSize(pageLabel, 8);
  page.drawText(pageLabel, {
    x: PAGE_WIDTH - MARGIN_X - labelWidth,
    y: footerY,
    size: 8,
    font,
    color: COLOR_MUTED,
  });
}

function resolveFontPath(explicit?: string): string {
  if (explicit?.trim()) return path.resolve(explicit);
  if (env.PDF_FONT_PATH.trim()) return path.resolve(env.PDF_FONT_PATH);
  return path.resolve(process.cwd(), "assets", "fonts", "DejaVuSans.ttf");
}

export async function generateProposalPdf(
  options: GenerateProposalPdfOptions,
): Promise<GeneratedPdfResult> {
  const { draft } = options;
  const outputDir = options.outputDir ?? env.TEMP_PDF_DIR;
  const fontPath = resolveFontPath(options.fontPath);

  const senderBrand = options.senderBrand ?? env.COMPANY_NAME;
  const senderContacts =
    options.senderContacts ??
    (env.COMPANY_CONTACTS.trim() || "Расчёт в тенге (₸)");

  await fs.mkdir(outputDir, { recursive: true });

  const fontBytes = await fs.readFile(fontPath);
  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);

  const font = await pdfDoc.embedFont(fontBytes, { subset: true });

  const pages: PDFPage[] = [];
  let page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  pages.push(page);
  let y = PAGE_HEIGHT - MARGIN_TOP;

  const ensureSpace = (neededHeight: number): void => {
    if (y - neededHeight < MARGIN_BOTTOM + 18) {
      page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
      pages.push(page);
      y = PAGE_HEIGHT - MARGIN_TOP;
    }
  };

  page.drawText("КОММЕРЧЕСКОЕ ПРЕДЛОЖЕНИЕ", {
    x: MARGIN_X,
    y,
    size: 16,
    font,
    color: COLOR_ACCENT,
  });

  const dateLabel = `v${draft.version} • ${draft.updatedAt.slice(0, 10)}`;
  const dateWidth = font.widthOfTextAtSize(dateLabel, 9.5);
  page.drawText(dateLabel, {
    x: PAGE_WIDTH - MARGIN_X - dateWidth,
    y: y + 3,
    size: 9.5,
    font,
    color: COLOR_MUTED,
  });

  y -= 18;
  page.drawText(`${senderBrand}  |  ${senderContacts}`, {
    x: MARGIN_X,
    y,
    size: 9,
    font,
    color: COLOR_MUTED,
  });

  y -= 12;
  page.drawLine({
    start: { x: MARGIN_X, y },
    end: { x: PAGE_WIDTH - MARGIN_X, y },
    thickness: 1,
    color: COLOR_BORDER,
  });
  y -= 18;

  const clientParts: string[] = [];
  if (draft.meta.companyName) clientParts.push(`Компания: ${draft.meta.companyName}`);
  if (draft.meta.clientName) clientParts.push(`Контакт: ${draft.meta.clientName}`);
  if (clientParts.length > 0) {
    const clientLines = wrapTextToLines(
      clientParts.join("   •   "),
      font,
      9.5,
      CONTENT_WIDTH,
    );
    ensureSpace(clientLines.length * 13 + 8);
    for (const line of clientLines) {
      page.drawText(line, { x: MARGIN_X, y, size: 9.5, font, color: COLOR_DARK });
      y -= 13;
    }
    y -= 4;
  }

  if (draft.meta.projectSummary) {
    ensureSpace(26);
    page.drawText("Задача по итогам встречи:", {
      x: MARGIN_X,
      y,
      size: 9.5,
      font,
      color: COLOR_MUTED,
    });
    y -= 13;

    const summaryLines = wrapTextToLines(
      draft.meta.projectSummary,
      font,
      9.5,
      CONTENT_WIDTH,
    );
    ensureSpace(summaryLines.length * 13 + 10);
    for (const line of summaryLines) {
      page.drawText(line, { x: MARGIN_X, y, size: 9.5, font, color: COLOR_DARK });
      y -= 13;
    }
    y -= 8;
  }

  const colX = {
    num: MARGIN_X,
    title: MARGIN_X + 24,
    qty: MARGIN_X + 252,
    price: MARGIN_X + 316,
    disc: MARGIN_X + 398,
    total: MARGIN_X + 442,
  };
  const titleMaxWidth = colX.qty - colX.title - 8;
  const totalColWidth = PAGE_WIDTH - MARGIN_X - colX.total;

  const drawTableHeader = (): void => {
    ensureSpace(24);
    page.drawRectangle({
      x: MARGIN_X,
      y: y - 4,
      width: CONTENT_WIDTH,
      height: 18,
      color: COLOR_ROW_ALT,
    });
    page.drawText("#", { x: colX.num + 2, y, size: 8.5, font, color: COLOR_MUTED });
    page.drawText("Позиция / тариф", {
      x: colX.title,
      y,
      size: 8.5,
      font,
      color: COLOR_MUTED,
    });
    page.drawText("Кол-во", { x: colX.qty, y, size: 8.5, font, color: COLOR_MUTED });
    page.drawText("Цена", { x: colX.price, y, size: 8.5, font, color: COLOR_MUTED });
    page.drawText("Скидка", { x: colX.disc, y, size: 8.5, font, color: COLOR_MUTED });
    page.drawText("Сумма", { x: colX.total, y, size: 8.5, font, color: COLOR_MUTED });
    y -= 18;
    page.drawLine({
      start: { x: MARGIN_X, y: y + 10 },
      end: { x: PAGE_WIDTH - MARGIN_X, y: y + 10 },
      thickness: 0.7,
      color: COLOR_BORDER,
    });
  };

  drawTableHeader();

  draft.items.forEach((item: ProposalItem, index: number) => {
    const titleLines = wrapTextToLines(item.title, font, 9, titleMaxWidth);
    const rowHeight = Math.max(20, titleLines.length * 12 + 8);

    if (y - rowHeight < MARGIN_BOTTOM + 22) {
      page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
      pages.push(page);
      y = PAGE_HEIGHT - MARGIN_TOP;
      drawTableHeader();
    }

    if (index % 2 === 1) {
      page.drawRectangle({
        x: MARGIN_X,
        y: y - rowHeight + 12,
        width: CONTENT_WIDTH,
        height: rowHeight,
        color: COLOR_ROW_ALT,
      });
    }

    const rowTopY = y;
    page.drawText(String(item.lineId || index + 1), {
      x: colX.num + 2,
      y: rowTopY,
      size: 9,
      font,
      color: COLOR_DARK,
    });

    titleLines.forEach((line, lineIdx) => {
      page.drawText(line, {
        x: colX.title,
        y: rowTopY - lineIdx * 12,
        size: 9,
        font,
        color: COLOR_DARK,
      });
    });

    const qtyText = `${formatQty(item.quantity)} ${item.unit}`;
    const priceText = item.priceMissing ? "уточн." : formatKzt(item.unitPriceKzt);
    const discText = item.discountPct > 0 ? `-${item.discountPct}%` : "—";
    const sumText = item.priceMissing ? "—" : formatKzt(item.lineTotalKzt);

    page.drawText(qtyText, {
      x: colX.qty,
      y: rowTopY,
      size: 8.5,
      font,
      color: COLOR_DARK,
    });
    page.drawText(priceText, {
      x: colX.price,
      y: rowTopY,
      size: 8.5,
      font,
      color: item.priceMissing ? COLOR_WARN : COLOR_DARK,
    });
    page.drawText(discText, {
      x: colX.disc,
      y: rowTopY,
      size: 8.5,
      font,
      color: COLOR_DARK,
    });

    const sumWidth = font.widthOfTextAtSize(sumText, 9);
    page.drawText(sumText, {
      x: Math.min(
        PAGE_WIDTH - MARGIN_X - sumWidth,
        colX.total + totalColWidth - sumWidth,
      ),
      y: rowTopY,
      size: 9,
      font,
      color: COLOR_DARK,
    });

    y -= rowHeight;
  });

  y -= 10;
  const hasDiscount =
    draft.proposalDiscountPct > 0 && draft.proposalDiscountAmountKzt > 0;
  const summaryBoxHeight = hasDiscount ? 66 : 44;
  ensureSpace(summaryBoxHeight + 12);

  page.drawRectangle({
    x: MARGIN_X,
    y: y - summaryBoxHeight + 10,
    width: CONTENT_WIDTH,
    height: summaryBoxHeight,
    color: COLOR_SUMMARY_BG,
    borderColor: COLOR_BORDER,
    borderWidth: 0.8,
  });

  let sumY = y;
  if (hasDiscount) {
    page.drawText(`Подытог: ${formatKzt(draft.subtotalKzt)}`, {
      x: MARGIN_X + 12,
      y: sumY,
      size: 9.5,
      font,
      color: COLOR_DARK,
    });
    sumY -= 15;

    page.drawText(
      `Скидка (${draft.proposalDiscountPct}%): -${formatKzt(draft.proposalDiscountAmountKzt)}`,
      {
        x: MARGIN_X + 12,
        y: sumY,
        size: 9.5,
        font,
        color: COLOR_WARN,
      },
    );
    sumY -= 18;
  }

  page.drawText(`Итого к оплате: ${formatKzt(draft.totalKzt)}`, {
    x: MARGIN_X + 12,
    y: sumY,
    size: 12.5,
    font,
    color: COLOR_ACCENT,
  });

  y -= summaryBoxHeight + 10;

  const terms: string[] = [];
  if (draft.meta.leadTime) terms.push(`Сроки: ${draft.meta.leadTime}`);
  if (typeof draft.meta.prepaymentPct === "number") {
    terms.push(`Предоплата: ${draft.meta.prepaymentPct}%`);
  }
  if (draft.meta.notes) terms.push(`Примечания: ${draft.meta.notes}`);
  if (draft.draftNumber) terms.push(`Номер: ${draft.draftNumber}`);

  if (terms.length > 0) {
    const termLines = wrapTextToLines(terms.join("  •  "), font, 9, CONTENT_WIDTH);
    ensureSpace(termLines.length * 13 + 8);
    for (const line of termLines) {
      page.drawText(line, { x: MARGIN_X, y, size: 9, font, color: COLOR_DARK });
      y -= 13;
    }
  }

  const totalPages = pages.length;
  pages.forEach((p, idx) => {
    drawFooter(p, font, idx + 1, totalPages);
  });

  const clientSlug = sanitizeFileSlug(
    draft.meta.companyName ?? draft.meta.clientName ?? "KP",
  );
  const datePart = draft.updatedAt.slice(0, 10);
  const fileName = `KP_${clientSlug}_v${draft.version}_${datePart}.pdf`;
  const filePath = path.join(outputDir, fileName);

  const pdfBytes = await pdfDoc.save();
  await fs.writeFile(filePath, pdfBytes);

  return {
    filePath,
    fileName,
    pageCount: totalPages,
    localPath: filePath,
  };
}

export async function cleanupPdfFile(
  localPath: string | undefined,
): Promise<void> {
  if (!localPath) return;
  try {
    await fs.unlink(localPath);
  } catch {
    // ignore
  }
}
