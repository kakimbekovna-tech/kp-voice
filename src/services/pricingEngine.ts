import { DEFAULT_CURRENCY, ROUND_TO_KZT } from "../config/tariffs.js";
import type {
  PatchOperation,
  ProposalDraft,
  ProposalItem,
} from "../types/patch.js";
import type {
  CalculatedItem,
  CalculatedProposal,
  ExtractedProposal,
} from "../types/proposal.js";
import {
  extraMarkupPctForCategory,
  matchCatalogItem,
} from "./catalogService.js";

export type CatalogLookupResult = {
  catalogItemId?: string;
  title: string;
  unit: string;
  unitPriceKzt: number;
};

export type CatalogMatcher = (query: string) => CatalogLookupResult | null;

export type ApplyPatchOptions = {
  roundTo?: 1 | 10 | 100;
  catalogMatcher?: CatalogMatcher;
};

export type ApplyPatchOutcome = {
  updatedDraft: ProposalDraft;
  previousTotalKzt: number;
  newTotalKzt: number;
  changeLog: string[];
  warnings: string[];
};

function normalizePatchText(value: string): string {
  return value
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^a-zа-я0-9\s]/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function roundKzt(amount: number, step: 1 | 10 | 100 = 1): number {
  const safe = Number.isFinite(amount) ? Math.max(0, amount) : 0;
  if (step <= 1) return Math.round(safe);
  return Math.round(safe / step) * step;
}

/** Форматирование суммы: 1 250 000 ₸ */
export function formatKzt(amount: number, currency = DEFAULT_CURRENCY): string {
  const formatted = Math.round(Number.isFinite(amount) ? amount : 0)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return `${formatted} ${currency}`;
}

/**
 * Серверный расчёт первичного КП — единственный источник истины по цифрам в ₸.
 * Приоритет цены: голос → каталог БД → price_missing.
 */
export function calculateProposal(
  extracted: ExtractedProposal,
  currency: string = DEFAULT_CURRENCY,
): CalculatedProposal {
  const items: CalculatedItem[] = extracted.items.map((item) => {
    const match = matchCatalogItem(item.title, item.tariffKey);
    const catalog = match?.product;

    let unitPriceKzt: number;
    let priceSource: CalculatedItem["priceSource"];
    let needsClarification = false;
    let markupPct = 0;
    let catalogPriceKzt: number | undefined;
    let priceDiffersFromCatalog = false;

    if (catalog) {
      catalogPriceKzt = catalog.basePriceKzt;
      markupPct =
        (catalog.defaultMarkupPct ?? 0) +
        extraMarkupPctForCategory(catalog.category);
    }

    if (item.unitPriceKzt != null && item.unitPriceKzt > 0) {
      unitPriceKzt = item.unitPriceKzt;
      priceSource = "voice";
      if (catalogPriceKzt != null && catalogPriceKzt !== unitPriceKzt) {
        priceDiffersFromCatalog = true;
      }
    } else if (catalog) {
      unitPriceKzt = catalog.basePriceKzt * (1 + markupPct / 100);
      priceSource = "catalog";
    } else {
      unitPriceKzt = 0;
      priceSource = "missing";
      needsClarification = true;
    }

    const quantity = item.quantity > 0 ? item.quantity : 1;
    const discountPct = Math.min(100, Math.max(0, item.discountPct ?? 0));
    const lineSubtotal = roundKzt(quantity * unitPriceKzt, ROUND_TO_KZT as 1);
    const lineTotal = roundKzt(lineSubtotal * (1 - discountPct / 100), 1);

    const title = item.title || catalog?.title || "Позиция без названия";
    const unit = item.unit || catalog?.unit || "шт";

    const notesParts = [
      item.notes,
      priceDiffersFromCatalog && catalogPriceKzt != null
        ? `в каталоге ${roundKzt(catalogPriceKzt)} ₸`
        : null,
      needsClarification ? "цена не указана — требуется уточнение" : null,
    ].filter(Boolean);

    return {
      title,
      quantity,
      unit,
      unitPriceKzt: roundKzt(unitPriceKzt),
      discountPct,
      markupPct,
      lineSubtotal,
      lineTotal,
      notes: notesParts.length ? notesParts.join("; ") : undefined,
      needsClarification,
      priceSource,
      catalogPriceKzt,
      priceDiffersFromCatalog,
      catalogCode: catalog?.code ?? undefined,
    };
  });

  const subtotalKzt = roundKzt(items.reduce((s, i) => s + i.lineSubtotal, 0));
  const totalKzt = roundKzt(items.reduce((s, i) => s + i.lineTotal, 0));
  const totalDiscountKzt = roundKzt(subtotalKzt - totalKzt);

  return {
    clientName: extracted.clientName ?? undefined,
    company: extracted.company ?? undefined,
    projectGoal: extracted.projectGoal ?? undefined,
    summary: extracted.summary ?? undefined,
    items,
    assumptions: extracted.assumptions ?? [],
    questions: extracted.questions ?? [],
    subtotalKzt,
    totalDiscountKzt,
    totalKzt,
    currency,
    needsClarification: items.some((i) => i.needsClarification),
  };
}

function findItemIndex(
  items: ProposalItem[],
  lineId?: number,
  targetQuery?: string,
): number {
  if (typeof lineId === "number") {
    const byId = items.findIndex((i) => i.lineId === lineId);
    if (byId !== -1) return byId;
  }

  if (!targetQuery) return -1;
  const q = normalizePatchText(targetQuery);
  if (!q) return -1;

  const exactIdx = items.findIndex((i) => normalizePatchText(i.title) === q);
  if (exactIdx !== -1) return exactIdx;

  const subIdx = items.findIndex(
    (i) =>
      normalizePatchText(i.title).includes(q) ||
      q.includes(normalizePatchText(i.title)),
  );
  if (subIdx !== -1) return subIdx;

  const tokens = q.split(" ").filter((t) => t.length >= 3);
  if (tokens.length === 0) return -1;

  let bestIdx = -1;
  let bestScore = 0;

  items.forEach((item, idx) => {
    const normTitle = normalizePatchText(item.title);
    const score = tokens.reduce(
      (acc, token) => acc + (normTitle.includes(token) ? 1 : 0),
      0,
    );
    if (score > bestScore) {
      bestScore = score;
      bestIdx = idx;
    }
  });

  return bestScore > 0 ? bestIdx : -1;
}

function recalculateTotals(
  items: ProposalItem[],
  proposalDiscountPct: number,
  roundTo: 1 | 10 | 100,
): {
  recalculatedItems: ProposalItem[];
  subtotalKzt: number;
  proposalDiscountAmountKzt: number;
  totalKzt: number;
} {
  let subtotalKzt = 0;

  const recalculatedItems = items.map((item, index) => {
    const qty = Math.max(0, Number(item.quantity) || 0);
    const price = Math.max(0, Number(item.unitPriceKzt) || 0);
    const itemDisc = Math.min(100, Math.max(0, Number(item.discountPct) || 0));

    const rawLine = qty * price;
    const lineTotalKzt = roundKzt(rawLine * (1 - itemDisc / 100), roundTo);
    subtotalKzt += lineTotalKzt;

    return {
      ...item,
      lineId: index + 1,
      quantity: qty,
      unitPriceKzt: price,
      discountPct: itemDisc,
      lineTotalKzt,
      priceMissing: price <= 0 ? true : item.priceMissing,
    };
  });

  const safeProposalDisc = Math.min(
    100,
    Math.max(0, Number(proposalDiscountPct) || 0),
  );
  const proposalDiscountAmountKzt = roundKzt(
    subtotalKzt * (safeProposalDisc / 100),
    roundTo,
  );
  const totalKzt = Math.max(0, subtotalKzt - proposalDiscountAmountKzt);

  return {
    recalculatedItems,
    subtotalKzt,
    proposalDiscountAmountKzt,
    totalKzt,
  };
}

/** Матчер каталога для add_item в правках. */
export function defaultCatalogMatcher(query: string): CatalogLookupResult | null {
  const match = matchCatalogItem(query);
  if (!match) return null;
  const p = match.product;
  const price = roundKzt(p.basePriceKzt * (1 + (p.defaultMarkupPct || 0) / 100));
  return {
    catalogItemId: p.code ?? String(p.id),
    title: p.title,
    unit: p.unit,
    unitPriceKzt: price,
  };
}

/**
 * Применение голосовых операций + серверный пересчёт в ₸.
 */
export function applyVoiceOperations(
  draft: ProposalDraft,
  operations: PatchOperation[],
  options: ApplyPatchOptions = {},
): ApplyPatchOutcome {
  const roundTo = options.roundTo ?? 1;
  const previousTotalKzt = draft.totalKzt;

  let items = draft.items.map((item) => ({ ...item }));
  let proposalDiscountPct = draft.proposalDiscountPct;
  const meta = { ...draft.meta };

  const changeLog: string[] = [];
  const warnings: string[] = [];

  for (const op of operations) {
    switch (op.type) {
      case "set_quantity": {
        const idx = findItemIndex(items, op.lineId, op.targetQuery);
        if (idx === -1) {
          warnings.push(
            `Не найдена позиция для изменения количества: "${op.targetQuery ?? `#${op.lineId}`}"`,
          );
          break;
        }
        const target = items[idx]!;
        if (op.quantity === 0) {
          items.splice(idx, 1);
          changeLog.push(`Удалена позиция «${target.title}» (количество 0)`);
        } else {
          const oldQty = target.quantity;
          target.quantity = op.quantity;
          changeLog.push(
            `«${target.title}»: количество ${oldQty} → ${op.quantity} ${target.unit}`,
          );
        }
        break;
      }

      case "set_unit_price": {
        const idx = findItemIndex(items, op.lineId, op.targetQuery);
        if (idx === -1) {
          warnings.push(
            `Не найдена позиция для изменения цены: "${op.targetQuery ?? `#${op.lineId}`}"`,
          );
          break;
        }
        const target = items[idx]!;
        const oldPrice = target.unitPriceKzt;
        const newPrice = roundKzt(op.unitPriceKzt, roundTo);
        target.unitPriceKzt = newPrice;
        target.priceMissing = newPrice <= 0;
        changeLog.push(
          `«${target.title}»: цена за ${target.unit} ${formatKzt(oldPrice)} → ${formatKzt(newPrice)}`,
        );
        break;
      }

      case "add_item": {
        const matched = options.catalogMatcher?.(op.title) ?? null;
        const resolvedPrice =
          typeof op.unitPriceKzt === "number"
            ? roundKzt(op.unitPriceKzt, roundTo)
            : matched
              ? roundKzt(matched.unitPriceKzt, roundTo)
              : 0;

        const priceMissing = resolvedPrice <= 0;
        const newItem: ProposalItem = {
          lineId: items.length + 1,
          catalogItemId: matched?.catalogItemId,
          title: matched ? matched.title : op.title.trim(),
          quantity: op.quantity,
          unit: matched ? matched.unit : op.unit.trim() || "шт.",
          unitPriceKzt: resolvedPrice,
          discountPct: 0,
          lineTotalKzt: 0,
          priceMissing,
        };

        items.push(newItem);
        changeLog.push(
          priceMissing
            ? `Добавлена позиция «${newItem.title}» (${newItem.quantity} ${newItem.unit}) — цена не указана`
            : `Добавлена позиция «${newItem.title}» (${newItem.quantity} ${newItem.unit} × ${formatKzt(newItem.unitPriceKzt)})`,
        );
        if (priceMissing) {
          warnings.push(
            `Для позиции «${newItem.title}» не задана цена в ₸ — укажите её голосом или в прайсе.`,
          );
        }
        break;
      }

      case "remove_item": {
        const idx = findItemIndex(items, op.lineId, op.targetQuery);
        if (idx === -1) {
          warnings.push(
            `Не найдена позиция для удаления: "${op.targetQuery ?? `#${op.lineId}`}"`,
          );
          break;
        }
        const [removed] = items.splice(idx, 1);
        if (removed) {
          changeLog.push(`Удалена позиция «${removed.title}»`);
        }
        break;
      }

      case "set_discount": {
        const pct = Math.min(100, Math.max(0, op.discountPct));
        if (op.scope === "item") {
          const idx = findItemIndex(items, op.lineId, op.targetQuery);
          if (idx === -1) {
            warnings.push(
              `Не найдена позиция для скидки: "${op.targetQuery ?? `#${op.lineId}`}"`,
            );
            break;
          }
          const target = items[idx]!;
          target.discountPct = pct;
          changeLog.push(
            pct > 0
              ? `Скидка ${pct}% на позицию «${target.title}»`
              : `Снята скидка с позиции «${target.title}»`,
          );
        } else {
          proposalDiscountPct = pct;
          changeLog.push(
            pct > 0
              ? `Общая скидка на КП: ${pct}%`
              : "Общая скидка на КП отменена",
          );
        }
        break;
      }

      case "update_meta": {
        if (op.clientName) {
          meta.clientName = op.clientName;
          changeLog.push(`Клиент: ${op.clientName}`);
        }
        if (op.companyName) {
          meta.companyName = op.companyName;
          changeLog.push(`Компания: ${op.companyName}`);
        }
        if (op.projectSummary) {
          meta.projectSummary = op.projectSummary;
          changeLog.push("Обновлено описание задачи");
        }
        if (op.leadTime) {
          meta.leadTime = op.leadTime;
          changeLog.push(`Сроки: ${op.leadTime}`);
        }
        if (typeof op.prepaymentPct === "number") {
          meta.prepaymentPct = op.prepaymentPct;
          changeLog.push(`Предоплата: ${op.prepaymentPct}%`);
        }
        if (op.notes) {
          meta.notes = op.notes;
          changeLog.push("Обновлены примечания");
        }
        break;
      }
    }
  }

  const totals = recalculateTotals(items, proposalDiscountPct, roundTo);

  const updatedDraft: ProposalDraft = {
    ...draft,
    version: draft.version + 1,
    meta,
    items: totals.recalculatedItems,
    proposalDiscountPct,
    subtotalKzt: totals.subtotalKzt,
    proposalDiscountAmountKzt: totals.proposalDiscountAmountKzt,
    totalKzt: totals.totalKzt,
    updatedAt: new Date().toISOString(),
  };

  return {
    updatedDraft,
    previousTotalKzt,
    newTotalKzt: updatedDraft.totalKzt,
    changeLog,
    warnings,
  };
}
