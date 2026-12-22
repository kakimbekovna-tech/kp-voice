import {
  applyVoiceOperations,
  formatKzt,
} from "../src/services/pricingEngine.js";
import type { ProposalDraft } from "../src/types/patch.js";

const draft: ProposalDraft = {
  id: "KP-TEST",
  version: 1,
  meta: { companyName: "ТОО Алатау", clientName: "Айгуль" },
  items: [
    {
      lineId: 1,
      title: "Консультация / час",
      quantity: 4,
      unit: "час",
      unitPriceKzt: 25_000,
      discountPct: 0,
      lineTotalKzt: 100_000,
    },
    {
      lineId: 2,
      title: "Монтаж / установка",
      quantity: 2,
      unit: "шт",
      unitPriceKzt: 40_000,
      discountPct: 0,
      lineTotalKzt: 80_000,
    },
  ],
  proposalDiscountPct: 0,
  subtotalKzt: 180_000,
  proposalDiscountAmountKzt: 0,
  totalKzt: 180_000,
  updatedAt: new Date().toISOString(),
};

const outcome = applyVoiceOperations(
  draft,
  [
    { type: "set_quantity", targetQuery: "консультация", quantity: 6 },
    { type: "remove_item", targetQuery: "монтаж" },
    { type: "set_discount", scope: "proposal", discountPct: 10 },
  ],
  { roundTo: 1 },
);

console.log({
  changeLog: outcome.changeLog,
  warnings: outcome.warnings,
  previous: formatKzt(outcome.previousTotalKzt),
  next: formatKzt(outcome.newTotalKzt),
  version: outcome.updatedDraft.version,
  items: outcome.updatedDraft.items.map((i) => ({
    id: i.lineId,
    t: i.title,
    q: i.quantity,
    total: i.lineTotalKzt,
  })),
  proposalDiscountPct: outcome.updatedDraft.proposalDiscountPct,
});
