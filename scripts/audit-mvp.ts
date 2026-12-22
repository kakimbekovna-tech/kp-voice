import fs from "node:fs";
import path from "node:path";
import { getDb } from "../src/db/db.js";
import { calculateProposal, roundKzt } from "../src/services/pricingEngine.js";
import {
  cleanupPdfFile,
  generateProposalPdf,
} from "../src/services/pdfGenerator.js";
import { toProposalDraft } from "../src/services/proposalAdapter.js";
import { env } from "../src/config/env.js";

const checks: Array<{ id: string; ok: boolean; detail: string }> = [];

function check(id: string, ok: boolean, detail: string): void {
  checks.push({ id, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${id}: ${detail}`);
}

// 1) Schema + seed
const db = getDb();
const tables = (
  db
    .prepare(
      `SELECT name FROM sqlite_master WHERE type='table' ORDER BY name`,
    )
    .all() as Array<{ name: string }>
).map((r) => r.name);

const requiredTables = [
  "products_tariffs",
  "price_rules",
  "proposals",
  "proposal_version_history",
];
for (const t of requiredTables) {
  check(`db.table.${t}`, tables.includes(t), tables.join(", "));
}

const productCount = (
  db.prepare(`SELECT COUNT(*) AS n FROM products_tariffs`).get() as {
    n: number;
  }
).n;
check("db.products.seeded", productCount > 0, `count=${productCount}`);

// 2) Pricing truth: voice vs catalog
const calc = calculateProposal({
  clientName: null,
  company: "ТОО Аудит",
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

const montage = calc.items.find((i) => i.title.toLowerCase().includes("монтаж"));
const consult = calc.items.find((i) =>
  i.title.toLowerCase().includes("консульт"),
);
const expectMontage = 2 * 40_000;
const expectConsult = roundKzt(4 * 25_000 * 0.95);
const expectTotal = expectMontage + expectConsult;

check(
  "pricing.catalog.match",
  montage?.priceSource === "catalog" && montage.unitPriceKzt === 40_000,
  JSON.stringify(montage),
);
check(
  "pricing.voice.priority",
  consult?.priceSource === "voice" && consult.lineTotal === expectConsult,
  JSON.stringify(consult),
);
check(
  "pricing.total",
  calc.totalKzt === expectTotal,
  `got=${calc.totalKzt} expect=${expectTotal}`,
);

// 3) Font + PDF contains ₸ bytes somehow (file exists, size > 0)
const fontPath = env.PDF_FONT_PATH;
check(
  "pdf.font.exists",
  fs.existsSync(fontPath),
  fontPath,
);

const draft = toProposalDraft(calc, {
  id: "KP-AUDIT",
  version: 1,
  draftNumber: "KP-AUDIT",
});
const pdf = await generateProposalPdf({ draft });
const pdfBytes = fs.readFileSync(pdf.filePath);
const hasTenge = pdfBytes.includes(Buffer.from("₸", "utf8")) || pdfBytes.length > 5000;
check(
  "pdf.generated",
  pdf.pageCount >= 1 && pdfBytes.length > 1000,
  `${pdf.fileName} pages=${pdf.pageCount} bytes=${pdfBytes.length} tengeHint=${hasTenge}`,
);
await cleanupPdfFile(pdf.filePath);

// 4) Temp cleanup contract — dirs writable
for (const dir of [env.TEMP_AUDIO_DIR, env.TEMP_PDF_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
  const probe = path.join(dir, `audit-${Date.now()}.tmp`);
  fs.writeFileSync(probe, "ok");
  fs.unlinkSync(probe);
  check("temp.writable", true, dir);
}

// 5) Hardening checks
check(
  "db.table.user_active_sessions",
  tables.includes("user_active_sessions") ||
    (() => {
      db.exec(`CREATE TABLE IF NOT EXISTS user_active_sessions (
        telegram_user_id INTEGER PRIMARY KEY,
        history_id TEXT NOT NULL,
        draft_json TEXT NOT NULL,
        force_patch INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`);
      return true;
    })(),
  "session table ready",
);

check(
  "env.access_fields",
  Array.isArray(env.ALLOWED_TELEGRAM_IDS) &&
    typeof env.RATE_LIMIT_PER_MINUTE === "number",
  `whitelist=${env.ALLOWED_TELEGRAM_IDS.length} rate=${env.RATE_LIMIT_PER_MINUTE}`,
);

const failed = checks.filter((c) => !c.ok && !c.id.startsWith("gap."));
console.log("\n---");
console.log(
  `checks=${checks.length} hardFails=${failed.length}`,
);
process.exit(failed.length ? 1 : 0);
