import { getDb } from "../db/db.js";

export type CatalogImportItem = {
  key: string;
  title: string;
  basePriceKzt: number;
  markupPct: number;
  unit: string;
  aliases: string[];
  isActive: boolean;
  category: "product" | "service" | "package" | "buyer_fee";
  sku?: string | null;
};

export type CatalogImportExample = {
  key: string;
  title: string;
  basePriceKzt: number;
  markupPct: number;
  effectivePriceKzt: number;
  unit: string;
};

export type CatalogImportReport = {
  /** Совместимость со старым кодом */
  added: number;
  inserted: number;
  updated: number;
  failed: number;
  errors: string[];
  examples: CatalogImportExample[];
  mode: "upsert";
};

const KEY_RE = /^[A-Za-z0-9_]+$/;

export function effectiveCatalogPriceKzt(
  basePriceKzt: number,
  markupPct: number,
): number {
  const safeBase = Number.isFinite(basePriceKzt) ? Math.max(0, basePriceKzt) : 0;
  const safeMarkup = Number.isFinite(markupPct) ? markupPct : 0;
  return Math.round(safeBase * (1 + safeMarkup / 100));
}

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function parseNumberLoose(raw: unknown, fallback?: number): number | null {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw !== "string") {
    return fallback !== undefined ? fallback : null;
  }
  const cleaned = raw
    .trim()
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, "")
    .replace(",", ".");
  if (!cleaned) return fallback !== undefined ? fallback : null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function parseBool(raw: unknown, fallback = true): boolean {
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "number") return raw !== 0;
  if (typeof raw !== "string") return fallback;
  const v = raw.trim().toLowerCase();
  if (["1", "true", "yes", "y", "да"].includes(v)) return true;
  if (["0", "false", "no", "n", "нет"].includes(v)) return false;
  return fallback;
}

function parseAliases(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw
      .filter((x): x is string => typeof x === "string")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (typeof raw === "string") {
    const t = raw.trim();
    if (!t) return [];
    try {
      const parsed = JSON.parse(t) as unknown;
      if (Array.isArray(parsed)) return parseAliases(parsed);
    } catch {
      // pipe / semicolon list
    }
    return t
      .split(/[|;]/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

function pick(
  row: Record<string, unknown>,
  ...keys: string[]
): unknown {
  for (const key of keys) {
    if (row[key] !== undefined && row[key] !== null && row[key] !== "") {
      return row[key];
    }
    const lower = key.toLowerCase();
    for (const [k, v] of Object.entries(row)) {
      if (k.toLowerCase() === lower && v !== undefined && v !== null && v !== "") {
        return v;
      }
    }
  }
  return undefined;
}

/**
 * Нормализация одной сырой строки CSV/JSON → CatalogImportItem или ошибка.
 */
export function normalizeImportRow(
  raw: unknown,
  rowIndex: number,
): { ok: true; item: CatalogImportItem } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") {
    return { ok: false, error: `Строка ${rowIndex}: ожидался объект` };
  }
  const row = raw as Record<string, unknown>;

  const keyRaw = pick(row, "key", "code", "sku");
  const key =
    typeof keyRaw === "string"
      ? keyRaw.trim()
      : typeof keyRaw === "number"
        ? String(keyRaw)
        : "";

  const titleRaw = pick(row, "title", "name");
  const title = typeof titleRaw === "string" ? titleRaw.trim() : "";

  if (!key) {
    return { ok: false, error: `Строка ${rowIndex}: пустой key` };
  }
  if (!KEY_RE.test(key)) {
    return {
      ok: false,
      error: `Строка ${rowIndex}: key «${key}» — только латиница, цифры и _`,
    };
  }
  if (!title) {
    return { ok: false, error: `Строка ${rowIndex}: пустой title` };
  }

  const price = parseNumberLoose(
    pick(
      row,
      "basePriceKzt",
      "base_price_kzt",
      "price",
      "unitPriceKzt",
      "unit_price_kzt",
    ),
  );
  if (price == null || price < 0 || !Number.isFinite(price)) {
    return {
      ok: false,
      error: `Строка ${rowIndex}: невалидная цена base_price_kzt`,
    };
  }

  const markup = parseNumberLoose(
    pick(row, "markupPct", "markup_pct", "default_markup_pct", "defaultMarkupPct"),
    0,
  );
  if (markup == null || markup < 0 || markup > 500) {
    return {
      ok: false,
      error: `Строка ${rowIndex}: markup_pct должен быть 0…500`,
    };
  }

  const unitRaw = pick(row, "unit");
  const unit =
    typeof unitRaw === "string" && unitRaw.trim() ? unitRaw.trim() : "шт.";

  const categoryRaw = pick(row, "category");
  const categoryAllowed = ["product", "service", "package", "buyer_fee"] as const;
  let category: CatalogImportItem["category"] = "service";
  if (typeof categoryRaw === "string" && categoryRaw.trim()) {
    const c = categoryRaw.trim() as CatalogImportItem["category"];
    if ((categoryAllowed as readonly string[]).includes(c)) category = c;
  }

  const skuRaw = pick(row, "sku");
  const sku =
    typeof skuRaw === "string" && skuRaw.trim() ? skuRaw.trim() : null;

  return {
    ok: true,
    item: {
      key,
      title,
      basePriceKzt: Math.round(price),
      markupPct: markup,
      unit,
      aliases: parseAliases(pick(row, "aliases", "aliases_json")),
      isActive: parseBool(pick(row, "isActive", "is_active"), true),
      category,
      sku,
    },
  };
}

function detectCsvDelimiter(headerLine: string): "," | ";" | "\t" {
  if (headerLine.includes("\t") && !headerLine.includes(",")) return "\t";
  const commas = (headerLine.match(/,/g) ?? []).length;
  const semis = (headerLine.match(/;/g) ?? []).length;
  return semis > commas ? ";" : ",";
}

/** Простой CSV split с учётом кавычек. */
function splitCsvLine(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (ch === delimiter && !inQuotes) {
      out.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  out.push(cur.trim());
  return out;
}

export function parseCatalogCsv(text: string): {
  rows: Record<string, string>[];
  errors: string[];
} {
  const cleaned = stripBom(text);
  const lines = cleaned
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) {
    return { rows: [], errors: ["CSV пустой или без данных"] };
  }

  const delimiter = detectCsvDelimiter(lines[0]!);
  const headers = splitCsvLine(lines[0]!, delimiter).map((h) =>
    h.replace(/^\uFEFF/, "").trim(),
  );

  const rows: Record<string, string>[] = [];
  const errors: string[] = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]!, delimiter);
    if (cols.every((c) => !c)) continue;
    if (cols.length !== headers.length) {
      errors.push(
        `Строка ${i + 1}: число колонок ${cols.length}, ожидалось ${headers.length}`,
      );
    }
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      obj[h] = (cols[idx] ?? "").trim();
    });
    rows.push(obj);
  }

  return { rows, errors };
}

export function parseCatalogJson(text: string): {
  rows: unknown[];
  mode: "upsert";
  errors: string[];
} {
  const cleaned = stripBom(text);
  let data: unknown;
  try {
    data = JSON.parse(cleaned);
  } catch {
    return { rows: [], mode: "upsert", errors: ["Невалидный JSON"] };
  }

  if (Array.isArray(data)) {
    return { rows: data, mode: "upsert", errors: [] };
  }

  if (data && typeof data === "object") {
    const obj = data as Record<string, unknown>;
    const items = obj.items ?? obj.data ?? obj.catalog;
    if (Array.isArray(items)) {
      return { rows: items, mode: "upsert", errors: [] };
    }
    // одиночный объект позиции
    if (pick(obj, "key", "code", "title")) {
      return { rows: [obj], mode: "upsert", errors: [] };
    }
  }

  return {
    rows: [],
    mode: "upsert",
    errors: ["JSON: ожидался массив или { items: [...] }"],
  };
}

function ensureUniqueCodeIndex(): void {
  getDb().exec(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_products_code_unique
     ON products_tariffs(code) WHERE code IS NOT NULL AND code != ''`,
  );
}

function upsertByKey(item: CatalogImportItem): "inserted" | "updated" {
  const db = getDb();
  const aliasesJson = JSON.stringify(item.aliases);
  const existing = db
    .prepare(
      `SELECT id FROM products_tariffs WHERE code = ? LIMIT 1`,
    )
    .get(item.key) as { id: number } | undefined;

  if (existing) {
    db.prepare(
      `UPDATE products_tariffs SET
        sku = COALESCE(?, sku),
        title = ?,
        category = ?,
        unit = ?,
        base_price_kzt = ?,
        default_markup_pct = ?,
        aliases_json = ?,
        is_active = ?,
        updated_at = datetime('now')
       WHERE id = ?`,
    ).run(
      item.sku ?? null,
      item.title,
      item.category,
      item.unit,
      item.basePriceKzt,
      item.markupPct,
      aliasesJson,
      item.isActive ? 1 : 0,
      existing.id,
    );
    return "updated";
  }

  db.prepare(
    `INSERT INTO products_tariffs
      (sku, code, title, category, unit, base_price_kzt, default_markup_pct, aliases_json, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    item.sku ?? null,
    item.key,
    item.title,
    item.category,
    item.unit,
    item.basePriceKzt,
    item.markupPct,
    aliasesJson,
    item.isActive ? 1 : 0,
  );
  return "inserted";
}

/**
 * Импорт позиций в транзакции: валидные строки пишутся, ошибки копятся построчно.
 */
export function importCatalogRows(rawItems: unknown[]): CatalogImportReport {
  ensureUniqueCodeIndex();

  const report: CatalogImportReport = {
    added: 0,
    inserted: 0,
    updated: 0,
    failed: 0,
    errors: [],
    examples: [],
    mode: "upsert",
  };

  const valid: CatalogImportItem[] = [];
  for (let i = 0; i < rawItems.length; i++) {
    const normalized = normalizeImportRow(rawItems[i], i + 1);
    if (!normalized.ok) {
      report.failed += 1;
      report.errors.push(normalized.error);
      continue;
    }
    valid.push(normalized.item);
  }

  if (valid.length === 0) {
    return report;
  }

  const db = getDb();
  db.exec("BEGIN");
  try {
    for (const item of valid) {
      const result = upsertByKey(item);
      if (result === "inserted") {
        report.inserted += 1;
        report.added += 1;
      } else {
        report.updated += 1;
      }
      if (report.examples.length < 5) {
        report.examples.push({
          key: item.key,
          title: item.title,
          basePriceKzt: item.basePriceKzt,
          markupPct: item.markupPct,
          effectivePriceKzt: effectiveCatalogPriceKzt(
            item.basePriceKzt,
            item.markupPct,
          ),
          unit: item.unit,
        });
      }
    }
    db.exec("COMMIT");
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // ignore
    }
    const msg = err instanceof Error ? err.message : String(err);
    report.errors.push(`Критическая ошибка БД (ROLLBACK): ${msg}`);
    report.failed += valid.length;
    report.inserted = 0;
    report.updated = 0;
    report.added = 0;
    report.examples = [];
  }

  return report;
}

export function importCatalogFromText(
  text: string,
  format: "json" | "csv" | "tsv",
): CatalogImportReport {
  if (format === "json") {
    const parsed = parseCatalogJson(text);
    const report = importCatalogRows(parsed.rows);
    report.errors = [...parsed.errors, ...report.errors];
    report.failed += parsed.errors.length;
    return report;
  }

  const parsed = parseCatalogCsv(
    format === "tsv" && !text.includes("\t")
      ? text
      : text,
  );
  // tsv: force tab if header has tabs
  if (format === "tsv") {
    const cleaned = stripBom(text);
    const first = cleaned.split(/\r?\n/).find((l) => l.trim()) ?? "";
    if (first.includes("\t")) {
      const lines = cleaned
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const headers = lines[0]!.split("\t").map((h) => h.trim());
      const rows = lines.slice(1).map((line) => {
        const cols = line.split("\t");
        const obj: Record<string, string> = {};
        headers.forEach((h, idx) => {
          obj[h] = (cols[idx] ?? "").trim();
        });
        return obj;
      });
      const report = importCatalogRows(rows);
      return report;
    }
  }

  const report = importCatalogRows(parsed.rows);
  report.errors = [...parsed.errors, ...report.errors];
  report.failed += parsed.errors.length;
  return report;
}

export function formatImportReportTelegram(
  report: CatalogImportReport,
  currency = "₸",
): string {
  const lines = [
    "Импорт каталога завершён (upsert):",
    `• добавлено: ${report.inserted}`,
    `• обновлено: ${report.updated}`,
    `• ошибок: ${report.failed}`,
  ];

  if (report.examples.length) {
    lines.push("", "Примеры цен в каталоге:");
    for (const ex of report.examples) {
      const markup =
        ex.markupPct > 0 ? ` +${ex.markupPct}% → ` : " → ";
      lines.push(
        `• [${ex.key}] ${ex.title}: ${ex.basePriceKzt} ${currency}${markup}${ex.effectivePriceKzt} ${currency}/${ex.unit}`,
      );
    }
  }

  if (report.errors.length) {
    lines.push("", "Ошибки:");
    for (const err of report.errors.slice(0, 8)) {
      lines.push(`• ${err}`);
    }
    if (report.errors.length > 8) {
      lines.push(`… ещё ${report.errors.length - 8}`);
    }
  }

  return lines.join("\n");
}
