import OpenAI from "openai";
import { z } from "zod";
import { env } from "../config/env.js";
import { tariffs } from "../config/tariffs.js";
import { catalogLinesForLlm } from "./catalogService.js";
import type { ExtractedProposal } from "../types/proposal.js";

const openai = new OpenAI({
  apiKey: env.OPENAI_API_KEY,
  timeout: env.OPENAI_TIMEOUT_MS,
  maxRetries: 2,
});

function asNumber(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const normalized = value.replace(/\s/g, "").replace(",", ".");
    const n = Number(normalized);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

function pickString(...candidates: unknown[]): string | undefined {
  for (const c of candidates) {
    if (typeof c === "string" && c.trim()) return c.trim();
    if (typeof c === "number" && Number.isFinite(c)) return String(c);
  }
  return undefined;
}

/** Нормализация «кривого» JSON от LLM к нашей схеме. */
function normalizeItem(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;

  const title = pickString(
    item.title,
    item.name,
    item.service,
    item.position,
    item.item,
    item.product,
    item.serviceName,
    item.positionName,
    item.description,
    item.label,
  );

  if (!title) return null;

  const quantity = asNumber(item.quantity ?? item.qty ?? item.count ?? item.amount, 1);
  const unit =
    pickString(item.unit, item.units, item.measure, item.uom) ?? "шт";
  const priceRaw = item.unitPriceKzt ?? item.unitPrice ?? item.price ?? item.priceKzt;
  let unitPriceKzt: number | null = null;
  if (priceRaw !== null && priceRaw !== undefined && priceRaw !== "") {
    const n = asNumber(priceRaw, NaN);
    unitPriceKzt = Number.isFinite(n) ? Math.max(0, n) : null;
  }

  const discountPct = Math.min(
    100,
    Math.max(0, asNumber(item.discountPct ?? item.discount ?? item.discountPercent, 0)),
  );

  return {
    title,
    quantity: quantity > 0 ? quantity : 1,
    unit,
    unitPriceKzt,
    discountPct,
    notes: pickString(item.notes, item.note, item.comment),
    tariffKey: pickString(item.tariffKey, item.tariff, item.key) ?? null,
  };
}

function normalizeProposal(raw: unknown): unknown {
  if (!raw || typeof raw !== "object") return raw;
  const obj = raw as Record<string, unknown>;

  const itemsSource = Array.isArray(obj.items)
    ? obj.items
    : Array.isArray(obj.positions)
      ? obj.positions
      : Array.isArray(obj.services)
        ? obj.services
        : Array.isArray(obj.lines)
          ? obj.lines
          : [];

  const items = itemsSource
    .map(normalizeItem)
    .filter((x): x is Record<string, unknown> => x != null);

  return {
    clientName: pickString(obj.clientName, obj.client, obj.contact) ?? null,
    company: pickString(obj.company, obj.organization, obj.org) ?? null,
    projectGoal: pickString(obj.projectGoal, obj.goal, obj.task) ?? null,
    summary: pickString(obj.summary, obj.description, obj.about) ?? null,
    items,
    assumptions: Array.isArray(obj.assumptions)
      ? obj.assumptions.filter((x): x is string => typeof x === "string")
      : [],
    questions: Array.isArray(obj.questions)
      ? obj.questions.filter((x): x is string => typeof x === "string")
      : [],
  };
}

const extractedItemSchema = z.object({
  title: z.string().min(1),
  quantity: z.number().positive().default(1),
  unit: z.string().default("шт"),
  unitPriceKzt: z.number().nonnegative().nullable().default(null),
  discountPct: z.number().min(0).max(100).default(0),
  notes: z.string().optional(),
  tariffKey: z.string().nullable().optional(),
});

const extractedProposalSchema = z.object({
  clientName: z.string().nullable().optional(),
  company: z.string().nullable().optional(),
  projectGoal: z.string().nullable().optional(),
  summary: z.string().nullable().optional(),
  items: z.array(extractedItemSchema).default([]),
  assumptions: z.array(z.string()).default([]),
  questions: z.array(z.string()).default([]),
});

function staticTariffCatalogForPrompt(): string {
  return tariffs
    .map(
      (t) =>
        `- key=${t.key}; title="${t.title}"; unit=${t.unit}; price=${t.unitPriceKzt} ₸`,
    )
    .join("\n");
}

function buildSystemPrompt(): string {
  const live = catalogLinesForLlm(40);
  const catalogBlock = live || staticTariffCatalogForPrompt();
  return `Ты извлекаешь структуру коммерческого предложения из русской заметки менеджера.
Верни ТОЛЬКО JSON. Не считай итоги. Не придумывай цены, если они не названы — ставь unitPriceKzt: null.
Если позиция похожа на каталог, укажи tariffKey (поле key из каталога).
Цены только в тенге (₸ / KZT).

ОБЯЗАТЕЛЬНЫЙ формат каждой позиции в items:
{
  "title": "название услуги или товара (строка, обязательно)",
  "quantity": 1,
  "unit": "шт",
  "unitPriceKzt": null,
  "discountPct": 0,
  "notes": "",
  "tariffKey": null
}

Поле называется именно title — не name, не service, не position.

Актуальный каталог тарифов (из базы):
${catalogBlock}`;
}

const EXAMPLE_JSON = `{
  "clientName": "Айгуль",
  "company": "ТОО Алатау",
  "projectGoal": "Поставка и монтаж",
  "summary": "Кратко по итогам встречи",
  "items": [
    { "title": "Консультация / час", "quantity": 4, "unit": "час", "unitPriceKzt": null, "discountPct": 0, "tariffKey": "consulting_hour" }
  ],
  "assumptions": [],
  "questions": []
}`;

/**
 * LLM-парсинг транскрипта в строгую JSON-схему позиций (без расчёта сумм).
 */
export async function extractProposal(transcript: string): Promise<ExtractedProposal> {
  try {
    const completion = await openai.chat.completions.create({
      model: env.LLM_MODEL,
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: buildSystemPrompt() },
        {
          role: "user",
          content: [
            `Заметка:\n"""${transcript}"""`,
            "",
            "Верни JSON строго с полями: clientName, company, projectGoal, summary, items, assumptions, questions.",
            "В каждом элементе items обязательно строковое поле title.",
            "",
            `Пример формы ответа:\n${EXAMPLE_JSON}`,
          ].join("\n"),
        },
      ],
    });

    const raw = completion.choices[0]?.message?.content;
    if (!raw) {
      throw new Error("LLM вернул пустой ответ при извлечении позиций");
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw);
    } catch {
      throw new Error("LLM вернул невалидный JSON при извлечении позиций");
    }

    const normalized = normalizeProposal(parsedJson);
    const validated = extractedProposalSchema.safeParse(normalized);
    if (!validated.success) {
      console.error("[extractor] raw:", raw);
      console.error("[extractor] zod:", validated.error.message);
      throw new Error(
        "Не удалось разобрать позиции из заметки. Сформулируйте короче: клиент, услуги, количество, цены.",
      );
    }

    return validated.data;
  } catch (err) {
    if (err instanceof OpenAI.APIConnectionTimeoutError) {
      throw new Error("Таймаут LLM при разборе транскрипта. Попробуйте ещё раз.");
    }
    if (err instanceof OpenAI.APIError) {
      throw new Error(`Ошибка LLM (${err.status}): ${err.message}`);
    }
    throw err;
  }
}
