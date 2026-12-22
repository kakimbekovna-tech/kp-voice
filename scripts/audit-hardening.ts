import { getDb } from "../src/db/db.js";
import { env } from "../src/config/env.js";
import {
  checkRateLimit,
  isUserAllowed,
} from "../src/middleware/accessControl.js";
import { catalogLinesForLlm } from "../src/services/catalogService.js";
import { draftMatchesServerTotals } from "../src/services/formatter.js";
import { calculateProposal } from "../src/services/pricingEngine.js";
import {
  pushProposalVersion,
  undoLastPatch,
} from "../src/services/proposalHistory.js";
import {
  clearActiveProposal,
  getActiveProposal,
  setActiveProposal,
} from "../src/services/proposalSession.js";
import { sqliteProposalStore } from "../src/services/proposalStore.js";
import type { ProposalDraft } from "../src/types/patch.js";
import type { CalculatedProposal } from "../src/types/proposal.js";

getDb();

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
function check(name: string, ok: boolean, detail: string): void {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}: ${detail}`);
}

check(
  "whitelist.env_loaded",
  env.ALLOWED_TELEGRAM_IDS.length > 0,
  `count=${env.ALLOWED_TELEGRAM_IDS.length}`,
);
check(
  "whitelist.allow_listed",
  isUserAllowed(env.ALLOWED_TELEGRAM_IDS[0]!),
  "first id allowed",
);
check("whitelist.deny_other", !isUserAllowed(1), "id=1 denied");
check(
  "rate_limit.sane",
  env.RATE_LIMIT_PER_MINUTE >= 10,
  `RATE_LIMIT_PER_MINUTE=${env.RATE_LIMIT_PER_MINUTE}`,
);

const rlUser = 7_777_001;
let allowedHits = 0;
for (let i = 0; i < env.RATE_LIMIT_PER_MINUTE + 5; i++) {
  if (checkRateLimit(rlUser)) allowedHits += 1;
}
check(
  "rate_limit.enforced",
  allowedHits === env.RATE_LIMIT_PER_MINUTE,
  `allowed=${allowedHits} limit=${env.RATE_LIMIT_PER_MINUTE}`,
);

const uid = 7_777_002;
clearActiveProposal(uid);
const draft: ProposalDraft = {
  id: "KP-HARDEN",
  version: 3,
  meta: { companyName: "ТОО Harden" },
  items: [
    {
      lineId: 1,
      title: "Аудит",
      quantity: 1,
      unit: "шт",
      unitPriceKzt: 200_000,
      discountPct: 0,
      lineTotalKzt: 200_000,
    },
  ],
  proposalDiscountPct: 0,
  subtotalKzt: 200_000,
  proposalDiscountAmountKzt: 0,
  totalKzt: 200_000,
  updatedAt: new Date().toISOString(),
  dbId: 99,
};
setActiveProposal(uid, draft, true);
const again = getActiveProposal(uid);
check(
  "session.roundtrip",
  again?.draft.version === 3 && again.forcePatch === true,
  `v=${again?.draft.version} force=${again?.forcePatch}`,
);

const hid = `KP-UNDO-SOFT-${Date.now()}`;
function mk(v: number, total: number): ProposalDraft {
  return {
    id: hid,
    version: v,
    meta: { companyName: "ТОО Soft" },
    items: [
      {
        lineId: 1,
        title: "X",
        quantity: v,
        unit: "шт",
        unitPriceKzt: total / v,
        discountPct: 0,
        lineTotalKzt: total,
      },
    ],
    proposalDiscountPct: 0,
    subtotalKzt: total,
    proposalDiscountAmountKzt: 0,
    totalKzt: total,
    updatedAt: new Date().toISOString(),
  };
}
await pushProposalVersion(hid, mk(1, 10_000), ["v1"], sqliteProposalStore);
await pushProposalVersion(hid, mk(2, 20_000), ["v2"], sqliteProposalStore);
const undo = await undoLastPatch(hid, sqliteProposalStore, {
  outputDir: "/nonexistent/path/that/should/fail/kp-pdf",
  fontPath: "/nonexistent/font.ttf",
});
check(
  "undo.ok_without_pdf",
  undo.ok === true && undo.restoredDraft?.version === 1 && !undo.pdf,
  `ok=${undo.ok} v=${undo.restoredDraft?.version} pdf=${Boolean(undo.pdf)}`,
);

const calc: CalculatedProposal = {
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
check(
  "formatter.good_itogo",
  draftMatchesServerTotals("Итого к оплате: 10 000 ₸\n1. A = 10 000 ₸", calc),
  "accept",
);
check(
  "formatter.bad_itogo",
  !draftMatchesServerTotals("Итого к оплате: 99 999 ₸\n1. A = 10 000 ₸", calc),
  "reject",
);

const lines = catalogLinesForLlm(5);
check(
  "catalog.live_prompt",
  lines.includes("₸") && lines.includes("key="),
  lines.slice(0, 140),
);

const priced = calculateProposal({
  clientName: null,
  company: null,
  projectGoal: null,
  summary: null,
  items: [
    {
      title: "монтаж",
      quantity: 2,
      unit: "шт",
      unitPriceKzt: null,
      discountPct: 0,
    },
    {
      title: "консультация",
      quantity: 4,
      unit: "час",
      unitPriceKzt: 25_000,
      discountPct: 5,
    },
  ],
  assumptions: [],
  questions: [],
});
check("pricing.smoke", priced.totalKzt === 175_000, `total=${priced.totalKzt}`);

const failed = results.filter((r) => !r.ok);
console.log(`\n--- checks=${results.length} fails=${failed.length}`);
process.exit(failed.length ? 1 : 0);
