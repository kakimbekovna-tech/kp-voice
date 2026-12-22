import {
  pushProposalVersion,
  undoLastPatch,
} from "../src/services/proposalHistory.js";
import { sqliteProposalStore } from "../src/services/proposalStore.js";
import { getDb } from "../src/db/db.js";
import { cleanupPdfFile } from "../src/services/pdfGenerator.js";
import type { ProposalDraft } from "../src/types/patch.js";

getDb();

const id = `KP-UNDO-${Date.now()}`;

function makeDraft(version: number, total: number): ProposalDraft {
  return {
    id,
    version,
    meta: { companyName: "ТОО Тест" },
    items: [
      {
        lineId: 1,
        title: "Консультация",
        quantity: version,
        unit: "час",
        unitPriceKzt: 25_000,
        discountPct: 0,
        lineTotalKzt: total,
      },
    ],
    proposalDiscountPct: 0,
    subtotalKzt: total,
    proposalDiscountAmountKzt: 0,
    totalKzt: total,
    updatedAt: new Date().toISOString(),
    draftNumber: id,
  };
}

await pushProposalVersion(
  id,
  makeDraft(1, 25_000),
  ["Создан исходный черновик КП"],
  sqliteProposalStore,
);
await pushProposalVersion(
  id,
  makeDraft(2, 50_000),
  ["«Консультация»: количество 1 → 2 час"],
  sqliteProposalStore,
);

const undo = await undoLastPatch(id, sqliteProposalStore, {});
console.log({
  ok: undo.ok,
  version: undo.restoredDraft?.version,
  total: undo.restoredDraft?.totalKzt,
  reverted: undo.revertedChanges,
  pdf: undo.pdf?.fileName,
  pages: undo.pdf?.pageCount,
});

if (undo.pdf) await cleanupPdfFile(undo.pdf.filePath);

const again = await undoLastPatch(id, sqliteProposalStore, {});
console.log({ secondUndo: again });
