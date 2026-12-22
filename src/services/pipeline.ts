import { env } from "../config/env.js";
import { saveProposal } from "./catalogService.js";
import { extractProposal } from "./extractor.js";
import { formatProposal } from "./formatter.js";
import { calculateProposal } from "./pricingEngine.js";
import { toProposalDraft } from "./proposalAdapter.js";
import { pushProposalVersion } from "./proposalHistory.js";
import { setActiveProposal } from "./proposalSession.js";
import { sqliteProposalStore } from "./proposalStore.js";
import type { ProposalDraft } from "../types/patch.js";
import type { CalculatedProposal } from "../types/proposal.js";

export type PipelineResult =
  | {
      ok: true;
      draft: string;
      needsClarification: boolean;
      calculated: CalculatedProposal;
      proposalDraft: ProposalDraft;
      proposalId: number;
      draftNumber: string;
    }
  | { ok: false; userMessage: string };

/**
 * Текст → извлечение → каталог/расчёт → форматёр → сохранение черновика.
 */
export async function buildKpFromText(
  sourceText: string,
  options?: { telegramUserId?: number },
): Promise<PipelineResult> {
  const transcript = sourceText.replace(/\s+/g, " ").trim();
  if (!transcript) {
    return {
      ok: false,
      userMessage:
        "Пустой текст. Опишите клиента, позиции, количество и цены — или отправьте голосовое.",
    };
  }

  const extracted = await extractProposal(transcript);
  if (!extracted.items.length) {
    return {
      ok: false,
      userMessage:
        "Не нашёл позиций для КП.\n\n" +
        `Текст: «${transcript.slice(0, 500)}${transcript.length > 500 ? "…" : ""}»\n\n` +
        "Укажите позиции, количество и цены (или названия тарифов) ещё раз.",
    };
  }

  const calculated = calculateProposal(extracted, env.DEFAULT_CURRENCY);
  const draft = await formatProposal(calculated, transcript);
  const saved = saveProposal({
    calculated,
    draftText: draft,
    transcript,
    telegramUserId: options?.telegramUserId,
  });

  calculated.draftNumber = saved.draftNumber;

  const proposalDraft = toProposalDraft(calculated, {
    id: saved.draftNumber,
    version: 1,
    dbId: saved.id,
    draftNumber: saved.draftNumber,
  });

  await pushProposalVersion(
    proposalDraft.id,
    proposalDraft,
    ["Создан исходный черновик КП"],
    sqliteProposalStore,
  );

  if (options?.telegramUserId) {
    setActiveProposal(options.telegramUserId, proposalDraft, false);
  }

  return {
    ok: true,
    draft,
    needsClarification: calculated.needsClarification,
    calculated,
    proposalDraft,
    proposalId: saved.id,
    draftNumber: saved.draftNumber,
  };
}
