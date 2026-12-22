import fs from "node:fs";
import path from "node:path";
import { getDb } from "./db.js";
import {
  importCatalogFromText,
  importCatalogRows,
  type CatalogImportReport,
} from "../services/catalogImport.js";

export type ImportReport = CatalogImportReport;

/** @deprecated используйте importCatalogRows — оставлено для совместимости. */
export function importCatalogItems(rawItems: unknown[]): ImportReport {
  return importCatalogRows(rawItems);
}

function resolveSeedCatalogPath(filePath?: string): string | null {
  if (filePath) {
    return fs.existsSync(filePath) ? filePath : null;
  }
  const candidates = [
    path.resolve(process.cwd(), "data", "seed-catalog.json"),
    path.resolve(process.cwd(), "seed", "seed-catalog.json"),
    "/app/seed/seed-catalog.json",
    "/app/data/seed-catalog.json",
  ];
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

export function seedCatalogFromFile(filePath?: string): ImportReport {
  const resolved = resolveSeedCatalogPath(filePath);
  if (!resolved) {
    return {
      added: 0,
      inserted: 0,
      updated: 0,
      failed: 1,
      errors: [
        "Файл seed-catalog.json не найден (искали data/, seed/, /app/seed/)",
      ],
      examples: [],
      mode: "upsert",
    };
  }

  const text = fs.readFileSync(resolved, "utf8");
  const ext = path.extname(resolved).toLowerCase();

  if (ext === ".json") return importCatalogFromText(text, "json");
  if (ext === ".csv") return importCatalogFromText(text, "csv");
  if (ext === ".tsv") return importCatalogFromText(text, "tsv");

  return {
    added: 0,
    inserted: 0,
    updated: 0,
    failed: 1,
    errors: [`Неподдерживаемый формат: ${ext}`],
    examples: [],
    mode: "upsert",
  };
}

/** Если каталог пуст — засеять стартовый прайс. */
export function ensureCatalogSeeded(): ImportReport | null {
  const db = getDb();
  const row = db
    .prepare(`SELECT COUNT(*) AS cnt FROM products_tariffs`)
    .get() as { cnt: number };
  if (row.cnt > 0) return null;
  return seedCatalogFromFile();
}
