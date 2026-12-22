import { getDb } from "../src/db/db.js";
import {
  clearActiveProposal,
  getActiveProposal,
  markForcePatch,
  setActiveProposal,
} from "../src/services/proposalSession.js";
import { draftMatchesServerTotals } from "../src/services/formatter.js";
import type { ProposalDraft } from "../src/types/patch.js";
import type { CalculatedProposal } from "../src/types/proposal.js";

getDb();

const userId = 9_000_001;
clearActiveProposal(userId);

const draft: ProposalDraft = {
  id: "KP-SESSION-SMOKE",
  version: 2,
  meta: { companyName: "ТОО Сессия" },
  items: [
    {
      lineId: 1,
      title: "Консультация",
      quantity: 2,
      unit: "час",
      unitPriceKzt: 25_000,
      discountPct: 0,
      lineTotalKzt: 50_000,
    },
  ],
  proposalDiscountPct: 0,
  subtotalKzt: 50_000,
  proposalDiscountAmountKzt: 0,
  totalKzt: 50_000,
  updatedAt: new Date().toISOString(),
  dbId: 42,
  draftNumber: "KP-SESSION-SMOKE",
};

setActiveProposal(userId, draft, false);
const loaded = getActiveProposal(userId);
if (!loaded || loaded.draft.totalKzt !== 50_000 || loaded.historyId !== draft.id) {
  throw new Error(`session load failed: ${JSON.stringify(loaded)}`);
}

if (!markForcePatch(userId)) throw new Error("markForcePatch failed");
const forced = getActiveProposal(userId);
if (!forced?.forcePatch) throw new Error("forcePatch not persisted");

clearActiveProposal(userId);
if (getActiveProposal(userId)) throw new Error("clear failed");

const calc: CalculatedProposal = {
  company: "ТОО",
  items: [
    {
      title: "A",
      quantity: 1,
      unit: "шт",
      unitPriceKzt: 10_000,
      discountPct: 0,
      markupPct: 0,
      lineSubtotal: 10_000,
      lineTotal: 10_000,
      needsClarification: false,
      priceSource: "voice",
    },
  ],
  assumptions: [],
  questions: [],
  subtotalKzt: 10_000,
  totalDiscountKzt: 0,
  totalKzt: 10_000,
  currency: "₸",
  needsClarification: false,
};

const good = `Итого к оплате: 10 000 ₸\n1. A\n   1 шт × 10 000 ₸ = 10 000 ₸`;
const bad = `Итого к оплате: 99 999 ₸\n1. A\n   1 шт × 10 000 ₸ = 10 000 ₸`;

if (!draftMatchesServerTotals(good, calc)) {
  throw new Error("good text should pass");
}
if (draftMatchesServerTotals(bad, calc)) {
  throw new Error("bad total should fail");
}

console.log({
  sessionPersist: "ok",
  forcePatch: "ok",
  totalGuard: "ok",
});
