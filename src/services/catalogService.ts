import { getDb } from "../db/db.js";
import type { CalculatedProposal } from "../types/proposal.js";
import {
  effectiveCatalogPriceKzt,
  importCatalogRows,
  type CatalogImportReport,
} from "./catalogImport.js";

export type CatalogProduct = {
  id: number;
  sku: string | null;
  code: string | null;
  title: string;
  category: "product" | "service" | "package" | "buyer_fee";
  unit: string;
  basePriceKzt: number;
  defaultMarkupPct: number;
  aliases: string[];
  isActive: boolean;
};

export type CatalogMatch = {
  product: CatalogProduct;
  score: number;
  matchType: "code" | "sku" | "exact_title" | "alias" | "fuzzy";
};

type ProductRow = {
  id: number;
  sku: string | null;
  code: string | null;
  title: string;
  category: string;
  unit: string;
  base_price_kzt: number;
  default_markup_pct: number;
  aliases_json: string;
  is_active: number;
};

export function normalizeText(input: string): string {
  return input
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseRow(row: ProductRow): CatalogProduct {
  let aliases: string[] = [];
  try {
    const parsed = JSON.parse(row.aliases_json) as unknown;
    if (Array.isArray(parsed)) {
      aliases = parsed.filter((x): x is string => typeof x === "string");
    }
  } catch {
    aliases = [];
  }

  return {
    id: row.id,
    sku: row.sku,
    code: row.code,
    title: row.title,
    category: row.category as CatalogProduct["category"],
    unit: row.unit,
    basePriceKzt: row.base_price_kzt,
    defaultMarkupPct: row.default_markup_pct,
    aliases,
    isActive: row.is_active === 1,
  };
}

export function listActiveProducts(limit = 50): CatalogProduct[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT * FROM products_tariffs WHERE is_active = 1 ORDER BY title LIMIT ?`,
    )
    .all(limit) as ProductRow[];
  return rows.map(parseRow);
}

export function findProductByCodeOrTitle(
  codeOrTitle: string,
): CatalogProduct | undefined {
  const db = getDb();
  const q = codeOrTitle.trim();
  const row = db
    .prepare(
      `SELECT * FROM products_tariffs
       WHERE is_active = 1 AND (
         code = ? OR sku = ? OR lower(title) = lower(?)
       )
       LIMIT 1`,
    )
    .get(q, q, q) as ProductRow | undefined;
  return row ? parseRow(row) : undefined;
}

export function setProductPrice(
  codeOrTitle: string,
  priceKzt: number,
): CatalogProduct | undefined {
  const product = findProductByCodeOrTitle(codeOrTitle);
  if (!product) return undefined;

  const db = getDb();
  db.prepare(
    `UPDATE products_tariffs
     SET base_price_kzt = ?, updated_at = datetime('now')
     WHERE id = ?`,
  ).run(Math.round(priceKzt), product.id);

  return findProductByCodeOrTitle(codeOrTitle);
}

function tokenOverlapScore(a: string, b: string): number {
  const ta = new Set(normalizeText(a).split(" ").filter(Boolean));
  const tb = new Set(normalizeText(b).split(" ").filter(Boolean));
  if (ta.size === 0 || tb.size === 0) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter += 1;
  return inter / Math.max(ta.size, tb.size);
}

/**
 * Поиск позиции: code/sku → точный title → aliases → нечёткий overlap.
 */
export function matchCatalogItem(
  title: string,
  tariffKey?: string | null,
): CatalogMatch | undefined {
  const products = listActiveProducts(500);
  const normTitle = normalizeText(title);
  const normKey = tariffKey ? normalizeText(tariffKey) : "";

  if (normKey) {
    const byCode = products.find(
      (p) =>
        (p.code && normalizeText(p.code) === normKey) ||
        (p.sku && normalizeText(p.sku) === normKey),
    );
    if (byCode) return { product: byCode, score: 1, matchType: "code" };
  }

  const exact = products.find((p) => normalizeText(p.title) === normTitle);
  if (exact) return { product: exact, score: 1, matchType: "exact_title" };

  for (const p of products) {
    if (p.code && normalizeText(p.code) === normTitle) {
      return { product: p, score: 1, matchType: "code" };
    }
    if (p.sku && normalizeText(p.sku) === normTitle) {
      return { product: p, score: 1, matchType: "sku" };
    }
  }

  let bestAlias: CatalogMatch | undefined;
  for (const p of products) {
    for (const alias of p.aliases) {
      const na = normalizeText(alias);
      if (!na) continue;
      if (normTitle === na || normTitle.includes(na) || na.includes(normTitle)) {
        const score = na.length / Math.max(normTitle.length, na.length);
        if (!bestAlias || score > bestAlias.score) {
          bestAlias = { product: p, score, matchType: "alias" };
        }
      }
    }
  }
  if (bestAlias && bestAlias.score >= 0.35) return bestAlias;

  let bestFuzzy: CatalogMatch | undefined;
  for (const p of products) {
    const score = Math.max(
      tokenOverlapScore(title, p.title),
      ...p.aliases.map((a) => tokenOverlapScore(title, a)),
    );
    if (score >= 0.55 && (!bestFuzzy || score > bestFuzzy.score)) {
      bestFuzzy = { product: p, score, matchType: "fuzzy" };
    }
  }
  return bestFuzzy;
}

export function catalogPromptHint(limit = 30): string {
  return listActiveProducts(limit)
    .map((p) => {
      const price = effectiveCatalogPriceKzt(
        p.basePriceKzt,
        p.defaultMarkupPct || 0,
      );
      return `${p.title} (~${price} ₸/${p.unit})`;
    })
    .join("; ");
}

/** Строки каталога из SQLite для system-prompt LLM (price = effective с наценкой). */
export function catalogLinesForLlm(limit = 40): string {
  const products = listActiveProducts(limit);
  if (!products.length) return "";
  return products
    .map((p) => {
      const key = p.code ?? p.sku ?? String(p.id);
      const price = effectiveCatalogPriceKzt(
        p.basePriceKzt,
        p.defaultMarkupPct || 0,
      );
      const aliases =
        p.aliases.length > 0 ? `; aliases=${p.aliases.slice(0, 6).join("|")}` : "";
      const markup =
        p.defaultMarkupPct > 0 ? `; markup_pct=${p.defaultMarkupPct}` : "";
      return `- key=${key}; title="${p.title}"; unit=${p.unit}; price=${price} ₸${markup}${aliases}`;
    })
    .join("\n");
}

export type PriceRule = {
  id: number;
  name: string;
  ruleType: string;
  valueNum: number;
  appliesToCategory: string | null;
};

/** Активные правила наценки из price_rules (MVP: markup_pct по категории). */
export function listActivePriceRules(): PriceRule[] {
  const rows = getDb()
    .prepare(
      `SELECT id, name, rule_type, value_num, applies_to_category
       FROM price_rules WHERE is_active = 1`,
    )
    .all() as Array<{
    id: number;
    name: string;
    rule_type: string;
    value_num: number;
    applies_to_category: string | null;
  }>;

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    ruleType: r.rule_type,
    valueNum: r.value_num,
    appliesToCategory: r.applies_to_category,
  }));
}

export function extraMarkupPctForCategory(category: string | undefined): number {
  if (!category) return 0;
  let extra = 0;
  for (const rule of listActivePriceRules()) {
    if (rule.ruleType !== "markup_pct") continue;
    if (
      rule.appliesToCategory == null ||
      rule.appliesToCategory === "" ||
      rule.appliesToCategory === category
    ) {
      extra += rule.valueNum;
    }
  }
  return extra;
}

export function saveProposal(input: {
  calculated: CalculatedProposal;
  draftText: string;
  transcript: string;
  telegramUserId?: number;
}): { id: number; draftNumber: string } {
  const db = getDb();
  const draftNumber = `KP-${Date.now().toString(36).toUpperCase()}`;
  const result = db
    .prepare(
      `INSERT INTO proposals
        (draft_number, client_name, company, project_goal, summary, transcript,
         draft_text, calculated_json, total_kzt, currency, created_by_telegram_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      draftNumber,
      input.calculated.clientName ?? null,
      input.calculated.company ?? null,
      input.calculated.projectGoal ?? null,
      input.calculated.summary ?? null,
      input.transcript,
      input.draftText,
      JSON.stringify(input.calculated),
      input.calculated.totalKzt,
      input.calculated.currency,
      input.telegramUserId ?? null,
    );

  return { id: Number(result.lastInsertRowid), draftNumber };
}

export function getProposalById(id: number): {
  id: number;
  draftNumber: string;
  draftText: string | null;
  calculated: CalculatedProposal;
  transcript: string | null;
} | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, draft_number, draft_text, calculated_json, transcript
       FROM proposals WHERE id = ?`,
    )
    .get(id) as
    | {
        id: number;
        draft_number: string;
        draft_text: string | null;
        calculated_json: string;
        transcript: string | null;
      }
    | undefined;

  if (!row) return null;
  return {
    id: row.id,
    draftNumber: row.draft_number,
    draftText: row.draft_text,
    calculated: JSON.parse(row.calculated_json) as CalculatedProposal,
    transcript: row.transcript,
  };
}

export type ImportReport = CatalogImportReport;

export function importCatalogFromJson(items: unknown[]): CatalogImportReport {
  return importCatalogRows(items);
}
