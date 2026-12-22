import OpenAI from "openai";
import { env } from "../config/env.js";
import {
  type ProposalDraft,
  type VoicePatchResult,
  VoicePatchResultSchema,
} from "../types/patch.js";

export type PatchParserOptions = {
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
};

/**
 * Парсинг голосового/текстового транскрипта в операции правки КП.
 * LLM не считает итоги — только операции.
 */
export async function parseVoicePatch(
  transcript: string,
  currentProposal: ProposalDraft,
  options: PatchParserOptions = {},
): Promise<VoicePatchResult> {
  const client = new OpenAI({
    apiKey: options.apiKey ?? env.OPENAI_API_KEY,
    timeout: options.timeoutMs ?? env.OPENAI_TIMEOUT_MS,
    maxRetries: 2,
  });

  const compactItems = currentProposal.items.map((item) => ({
    lineId: item.lineId,
    title: item.title,
    quantity: item.quantity,
    unit: item.unit,
    unitPriceKzt: item.unitPriceKzt,
    discountPct: item.discountPct,
  }));

  const systemPrompt = [
    "Ты парсер голосовых правок для коммерческого предложения (валюта — тенге, ₸).",
    "Задача: превратить речь пользователя в массив операций (operations) над текущим КП.",
    "НЕ вычисляй итоговые суммы КП и НЕ придумывай цифры, которых нет в речи.",
    "Если пользователь называет номер позиции («вторую позицию», «позицию 3»), заполняй lineId; если название — targetQuery.",
    "Если пользователь говорит «убери скидку» или «без скидки», поставь discountPct: 0.",
    "Если фраза неоднозначна (например, две похожие позиции), добавь пояснение в ambiguities.",
    "Отвечай ТОЛЬКО валидным JSON: { \"operations\": [...], \"ambiguities\": [] }.",
    "Типы операций: set_quantity, set_unit_price, add_item, remove_item, set_discount, update_meta.",
  ].join("\n");

  const userPayload = JSON.stringify({
    transcript,
    currentProposal: {
      version: currentProposal.version,
      proposalDiscountPct: currentProposal.proposalDiscountPct,
      totalKzt: currentProposal.totalKzt,
      meta: currentProposal.meta,
      items: compactItems,
    },
  });

  const response = await client.chat.completions.create({
    model: options.model ?? env.LLM_MODEL,
    temperature: 0.1,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPayload },
    ],
  });

  const rawContent = response.choices[0]?.message?.content;
  if (!rawContent) {
    throw new Error("LLM вернула пустой ответ при парсинге голосовой правки");
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawContent);
  } catch {
    throw new Error(
      `Некорректный JSON от LLM при парсинге правки: ${rawContent.slice(0, 400)}`,
    );
  }

  const normalized =
    parsedJson && typeof parsedJson === "object"
      ? {
          operations: Array.isArray((parsedJson as { operations?: unknown }).operations)
            ? (parsedJson as { operations: unknown[] }).operations
            : [],
          ambiguities: Array.isArray(
            (parsedJson as { ambiguities?: unknown }).ambiguities,
          )
            ? (parsedJson as { ambiguities: string[] }).ambiguities
            : [],
        }
      : { operations: [], ambiguities: [] };

  return VoicePatchResultSchema.parse(normalized);
}
