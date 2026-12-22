import OpenAI from "openai";
import { env } from "../config/env.js";
import { formatKzt } from "./pricingEngine.js";
import type { CalculatedProposal } from "../types/proposal.js";

const openai = new OpenAI({
  apiKey: env.OPENAI_API_KEY,
  timeout: env.OPENAI_TIMEOUT_MS,
  maxRetries: 2,
});

const SYSTEM_PROMPT = `Ты оформляешь черновик коммерческого предложения (КП) на русском языке.
ЖЁСТКИЕ ПРАВИЛА:
1. ЗАПРЕЩЕНО менять, пересчитывать или придумывать любые цены и итоги — используй ТОЛЬКО переданные сервером значения в ₸.
2. ЗАПРЕЩЕНО добавлять вводную болтовню («Вот ваш черновик…», «Конечно…») до или после текста — сразу готовый к копированию блок.
3. Формат деловой, удобный для WhatsApp / Telegram / почты:
   - Заголовок и кому адресовано
   - Задача клиента (1–3 предложения)
   - Состав работ / позиций: количество, цена за единицу, сумма в ₸
   - Итого к оплате в ₸ (точно по серверному totalKzt)
   - Сроки, условия и следующий шаг
4. Если needsClarification=true или у позиции priceSource=missing — явно пометь «требует уточнения» у этой строки, не выдумывай цену.
5. Валюта только ₸. Не используй Markdown-разметку Telegram (никаких * _ \` []), обычный текст.`;

function buildServerNumbersBlock(proposal: CalculatedProposal): string {
  const lines = proposal.items.map((item, idx) => {
    const clar = item.needsClarification ? " [ТРЕБУЕТ УТОЧНЕНИЯ]" : "";
    const discount =
      item.discountPct > 0 ? `, скидка ${item.discountPct}%` : "";
    return [
      `${idx + 1}. ${item.title}${clar}`,
      `   qty=${item.quantity} ${item.unit}`,
      `   unitPriceKzt=${item.unitPriceKzt}`,
      `   lineSubtotal=${item.lineSubtotal}`,
      `   lineTotal=${item.lineTotal}${discount}`,
      `   priceSource=${item.priceSource}`,
      item.notes ? `   notes=${item.notes}` : null,
    ]
      .filter(Boolean)
      .join("\n");
  });

  return [
    `clientName: ${proposal.clientName ?? "—"}`,
    `company: ${proposal.company ?? "—"}`,
    `projectGoal: ${proposal.projectGoal ?? "—"}`,
    `summary: ${proposal.summary ?? "—"}`,
    `currency: ${proposal.currency}`,
    `subtotalKzt: ${proposal.subtotalKzt} (= ${formatKzt(proposal.subtotalKzt, proposal.currency)})`,
    `totalDiscountKzt: ${proposal.totalDiscountKzt}`,
    `totalKzt: ${proposal.totalKzt} (= ${formatKzt(proposal.totalKzt, proposal.currency)}) — ИТОГО К ОПЛАТЕ, НЕ МЕНЯТЬ`,
    `needsClarification: ${proposal.needsClarification}`,
    `assumptions: ${JSON.stringify(proposal.assumptions)}`,
    `questions: ${JSON.stringify(proposal.questions)}`,
    "",
    "ПОЗИЦИИ (цифры от сервера):",
    lines.join("\n") || "(позиций нет)",
  ].join("\n");
}

/** Сжимает числовые фрагменты для сравнения (пробелы/nbsp между цифрами). */
function compactDigits(text: string): string {
  return text.replace(/[\s\u00a0]/g, "");
}

/**
 * Пост-проверка: блок «Итого…» должен содержать серверный totalKzt.
 * Дополнительно сверяем суммы строк (короткие КП).
 */
export function draftMatchesServerTotals(
  text: string,
  proposal: CalculatedProposal,
): boolean {
  const totalDigits = String(Math.round(proposal.totalKzt));
  const itogoMatch = text.match(/итого[^\n]{0,120}/i);
  if (itogoMatch) {
    if (!compactDigits(itogoMatch[0]!).includes(totalDigits)) return false;
  } else {
    // Нет явного «Итого» — требуем полную серверную строку суммы где-то в тексте
    const expected = compactDigits(
      formatKzt(proposal.totalKzt, proposal.currency),
    );
    if (!compactDigits(text).includes(expected)) return false;
  }

  const compact = compactDigits(text);
  if (proposal.items.length > 0 && proposal.items.length <= 12) {
    for (const item of proposal.items) {
      if (item.needsClarification || item.lineTotal <= 0) continue;
      const lineDigits = String(Math.round(item.lineTotal));
      if (!compact.includes(lineDigits)) return false;
    }
  }

  return true;
}

/**
 * LLM-форматирование КП по строгому шаблону с уже посчитанными сервером суммами.
 * При сбое LLM или расхождении цифр — детерминированный fallback.
 */
export async function formatProposal(
  proposal: CalculatedProposal,
  transcript: string,
): Promise<string> {
  try {
    const completion = await openai.chat.completions.create({
      model: env.LLM_MODEL,
      temperature: 0.2,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        {
          role: "user",
          content: [
            "Серверные цифры (единственный источник истины):",
            buildServerNumbersBlock(proposal),
            "",
            "Исходный транскрипт (только для формулировок задачи/условий, не для цен):",
            transcript,
          ].join("\n"),
        },
      ],
    });

    const text = completion.choices[0]?.message?.content?.trim();
    if (!text) {
      return formatProposalFallback(proposal);
    }

    const cleaned = stripPreamble(text);
    if (!draftMatchesServerTotals(cleaned, proposal)) {
      console.warn(
        "[formatter] LLM text failed total check — using deterministic fallback",
      );
      return formatProposalFallback(proposal);
    }
    return cleaned;
  } catch {
    return formatProposalFallback(proposal);
  }
}

function stripPreamble(text: string): string {
  return text
    .replace(/^(вот\s+(ваш|готовый)\s+черновик[^\n]*\n+)/i, "")
    .replace(/^(конечно[^\n]*\n+)/i, "")
    .trim();
}

/** Детерминированный шаблон без LLM — цифры всегда из сервера. */
export function formatProposalFallback(proposal: CalculatedProposal): string {
  const who =
    [proposal.company, proposal.clientName].filter(Boolean).join(", ") ||
    "клиенту";

  const goal =
    proposal.projectGoal ||
    proposal.summary ||
    "По итогам встречи подготовлен черновик коммерческого предложения.";

  const itemLines = proposal.items.map((item, idx) => {
    const clar = item.needsClarification ? " — требует уточнения" : "";
    const discount =
      item.discountPct > 0 ? ` (скидка ${item.discountPct}%)` : "";
    return [
      `${idx + 1}. ${item.title}${clar}`,
      `   ${item.quantity} ${item.unit} × ${formatKzt(item.unitPriceKzt, proposal.currency)} = ${formatKzt(item.lineTotal, proposal.currency)}${discount}`,
    ].join("\n");
  });

  const assumptions =
    proposal.assumptions.length > 0
      ? `\nУсловия / допущения:\n${proposal.assumptions.map((a) => `• ${a}`).join("\n")}`
      : "";

  const questions =
    proposal.questions.length > 0
      ? `\nУточнения:\n${proposal.questions.map((q) => `• ${q}`).join("\n")}`
      : "";

  return [
    `Коммерческое предложение для ${who}`,
    "",
    `Задача: ${goal}`,
    "",
    "Состав работ:",
    itemLines.length > 0 ? itemLines.join("\n") : "• Позиции не распознаны — уточните голосом",
    "",
    `Итого к оплате: ${formatKzt(proposal.totalKzt, proposal.currency)}`,
    assumptions,
    questions,
    "",
    "Следующий шаг: подтвердите позиции и сроки — отправим финальное КП клиенту.",
  ]
    .filter((line) => line !== undefined)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
