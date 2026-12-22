import fs from "node:fs";
import path from "node:path";
import { getDb } from "../src/db/db.js";
import {
  effectiveCatalogPriceKzt,
  importCatalogFromText,
  normalizeImportRow,
} from "../src/services/catalogImport.js";
import { findProductByCodeOrTitle } from "../src/services/catalogService.js";

getDb();

const bad = normalizeImportRow(
  { key: "bad key!", title: "X", base_price_kzt: -1 },
  1,
);
if (bad.ok) throw new Error("bad key should fail");

const spaced = normalizeImportRow(
  {
    key: "price_space",
    title: "Тест пробела",
    base_price_kzt: "25 000",
    markup_pct: "15",
    aliases: "а|б",
  },
  2,
);
if (!spaced.ok || spaced.item.basePriceKzt !== 25_000 || spaced.item.markupPct !== 15) {
  throw new Error(`space parse failed: ${JSON.stringify(spaced)}`);
}

const csvPath = path.resolve("data/examples/catalog_import.csv");
const jsonPath = path.resolve("data/examples/catalog_import.json");

const csvReport = importCatalogFromText(
  fs.readFileSync(csvPath, "utf8"),
  "csv",
);
const jsonReport = importCatalogFromText(
  fs.readFileSync(jsonPath, "utf8"),
  "json",
);

const buyer = findProductByCodeOrTitle("buyer_sourcing");
const effective = buyer
  ? effectiveCatalogPriceKzt(buyer.basePriceKzt, buyer.defaultMarkupPct)
  : null;

if (effective !== 130_000) {
  throw new Error(`expected 130000 got ${effective} product=${JSON.stringify(buyer)}`);
}

// semicolon CSV + one bad row
const semi = importCatalogFromText(
  [
    "key;title;base_price_kzt;markup_pct;unit;aliases;is_active",
    "semi_ok;Позиция ОК;1000;0;шт.;тест;true",
    ";Без ключа;1000;0;шт.;;true",
  ].join("\n"),
  "csv",
);

console.log({
  csv: {
    inserted: csvReport.inserted,
    updated: csvReport.updated,
    failed: csvReport.failed,
    examples: csvReport.examples.map((e) => ({
      k: e.key,
      eff: e.effectivePriceKzt,
    })),
  },
  json: {
    inserted: jsonReport.inserted,
    updated: jsonReport.updated,
    failed: jsonReport.failed,
  },
  buyerEffective: effective,
  semi: {
    inserted: semi.inserted,
    updated: semi.updated,
    failed: semi.failed,
    errors: semi.errors,
  },
});

if (semi.failed < 1) throw new Error("expected failed row in semi csv");
if (csvReport.failed !== 0) throw new Error("csv examples should be clean");
