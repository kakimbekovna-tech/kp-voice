import type { ProposalDraft, ProposalItem } from "../types/patch.js";
import type { CalculatedProposal } from "../types/proposal.js";
import { DEFAULT_CURRENCY } from "../config/tariffs.js";

/** CalculatedProposal → ProposalDraft для голосовых правок. */
export function toProposalDraft(
  calculated: CalculatedProposal,
  options: { id: string; version?: number; dbId?: number; draftNumber?: string },
): ProposalDraft {
  const items: ProposalItem[] = calculated.items.map((item, index) => ({
    lineId: index + 1,
    catalogItemId: item.catalogCode,
    title: item.title,
    quantity: item.quantity,
    unit: item.unit,
    unitPriceKzt: item.unitPriceKzt,
    discountPct: item.discountPct,
    lineTotalKzt: item.lineTotal,
    priceMissing: item.needsClarification || item.priceSource === "missing",
  }));

  const proposalDiscountPct = 0;
  const proposalDiscountAmountKzt = 0;

  return {
    id: options.id,
    version: options.version ?? 1,
    meta: {
      clientName: calculated.clientName,
      companyName: calculated.company,
      projectSummary: calculated.projectGoal || calculated.summary,
    },
    items,
    proposalDiscountPct,
    subtotalKzt: calculated.subtotalKzt,
    proposalDiscountAmountKzt,
    totalKzt: calculated.totalKzt,
    updatedAt: new Date().toISOString(),
    dbId: options.dbId,
    draftNumber: options.draftNumber ?? calculated.draftNumber,
  };
}

/** ProposalDraft → CalculatedProposal для форматтера и PDF. */
export function toCalculatedProposal(draft: ProposalDraft): CalculatedProposal {
  const items = draft.items.map((item) => {
    const lineSubtotal = Math.round(item.quantity * item.unitPriceKzt);
    return {
      title: item.title,
      quantity: item.quantity,
      unit: item.unit,
      unitPriceKzt: item.unitPriceKzt,
      discountPct: item.discountPct,
      markupPct: 0,
      lineSubtotal,
      lineTotal: item.lineTotalKzt,
      notes: item.priceMissing
        ? "цена не указана — требуется уточнение"
        : undefined,
      needsClarification: Boolean(item.priceMissing),
      priceSource: (item.priceMissing
        ? "missing"
        : item.catalogItemId
          ? "catalog"
          : "voice") as "voice" | "catalog" | "missing",
      catalogCode: item.catalogItemId,
    };
  });

  const assumptions: string[] = [];
  if (draft.meta.leadTime) assumptions.push(`Сроки: ${draft.meta.leadTime}`);
  if (typeof draft.meta.prepaymentPct === "number") {
    assumptions.push(`Предоплата: ${draft.meta.prepaymentPct}%`);
  }
  if (draft.meta.notes) assumptions.push(draft.meta.notes);
  if (draft.proposalDiscountPct > 0) {
    assumptions.push(`Общая скидка на КП: ${draft.proposalDiscountPct}%`);
  }

  return {
    clientName: draft.meta.clientName,
    company: draft.meta.companyName,
    projectGoal: draft.meta.projectSummary,
    summary: draft.meta.projectSummary,
    items,
    assumptions,
    questions: [],
    subtotalKzt: draft.subtotalKzt,
    totalDiscountKzt:
      draft.proposalDiscountAmountKzt +
      Math.max(0, draft.subtotalKzt - draft.totalKzt - draft.proposalDiscountAmountKzt),
    totalKzt: draft.totalKzt,
    currency: DEFAULT_CURRENCY,
    needsClarification: items.some((i) => i.needsClarification),
    draftNumber: draft.draftNumber,
  };
}
