import fs from "node:fs";
import { getDb } from "../src/db/db.js";
import { ensureCatalogSeeded } from "../src/db/seedCatalog.js";
import { calculateProposal } from "../src/services/pricingEngine.js";
import {
  cleanupPdfFile,
  generateProposalPdf,
} from "../src/services/pdfGenerator.js";
import { toProposalDraft } from "../src/services/proposalAdapter.js";

getDb();
console.log("seed", ensureCatalogSeeded());

const calc = calculateProposal({
  clientName: "Test",
  company: "ТОО Алатау",
  projectGoal: "Поставка и монтаж",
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

const draft = toProposalDraft(calc, {
  id: "KP-TEST",
  version: 1,
  draftNumber: "KP-TEST",
});

const pdf = await generateProposalPdf({ draft });
console.log({
  total: calc.totalKzt,
  items: calc.items.map((i) => ({
    t: i.title,
    p: i.unitPriceKzt,
    s: i.priceSource,
  })),
  pdf: pdf.fileName,
  pages: pdf.pageCount,
  bytes: fs.statSync(pdf.filePath).size,
});
await cleanupPdfFile(pdf.filePath);
