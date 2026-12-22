import { saveProposal } from "./catalogService.js";
import { formatProposal } from "./formatter.js";
import { parseVoicePatch } from "./patchParser.js";
import {
  applyVoiceOperations,
  defaultCatalogMatcher,
  formatKzt,
} from "./pricingEngine.js";
import { toCalculatedProposal } from "./proposalAdapter.js";
import { pushProposalVersion } from "./proposalHistory.js";
import { setActiveProposal } from "./proposalSession.js";
import { sqliteProposalStore } from "./proposalStore.js";
import type { ProposalDraft } from "../types/patch.js";
import type { CalculatedProposal } from "../types/proposal.js";

export type PatchPipelineResult =
  | {
      ok: true;
      draft: string;
      changeSummary: string;
      needsClarification: boolean;
      calculated: CalculatedProposal;
      proposalDraft: ProposalDraft;
      proposalId: number;
      draftNumber: string;
      previousTotalKzt: number;
      newTotalKzt: number;
    }
  | { ok: false; userMessage: string };

/**
 * Правка активного КП: parse → apply → format → save → session.
 */
export async function patchKpFromText(
  sourceText: string,
  current: ProposalDraft,
  options?: { telegramUserId?: number },
): Promise<PatchPipelineResult> {
  const transcript = sourceText.replace(/\s+/g, " ").trim();
  if (!transcript) {
    return {
      ok: false,
      userMessage: "Пустая правка. Скажите, что изменить: количество, цену, скидку, позицию.",
    };
  }

  const parsed = await parseVoicePatch(transcript, current);
  if (!parsed.operations.length) {
    const hints = parsed.ambiguities.length
      ? `\n\nУточнения:\n${parsed.ambiguities.map((a) => `• ${a}`).join("\n")}`
      : "";
    return {
      ok: false,
      userMessage:
        "Не распознал операции правки по этой фразе." +
        hints +
        "\n\nПримеры: «убери монтаж», «консультацию сделай 6 часов», «скидка на всё 10%», «добавь доставку».\n" +
        "Для нового КП с нуля: /new",
    };
  }

  const outcome = applyVoiceOperations(current, parsed.operations, {
    roundTo: 1,
    catalogMatcher: defaultCatalogMatcher,
  });

  const calculated = toCalculatedProposal(outcome.updatedDraft);
  const draftText = await formatProposal(calculated, transcript);

  const changeLines = [
    `Изменения (v${current.version} → v${outcome.updatedDraft.version}):`,
    ...outcome.changeLog.map((l) => `• ${l}`),
    `Итого: ${formatKzt(outcome.previousTotalKzt)} → ${formatKzt(outcome.newTotalKzt)}`,
  ];
  if (parsed.ambiguities.length) {
    changeLines.push("", "Неоднозначности:");
    for (const a of parsed.ambiguities) changeLines.push(`• ${a}`);
  }
  if (outcome.warnings.length) {
    changeLines.push("", "Предупреждения:");
    for (const w of outcome.warnings) changeLines.push(`• ${w}`);
  }

  const saved = saveProposal({
    calculated,
    draftText,
    transcript: `[patch] ${transcript}`,
    telegramUserId: options?.telegramUserId,
  });

  // Стабильный id линии версий — не меняем при правках.
  outcome.updatedDraft.id = current.id;
  outcome.updatedDraft.dbId = saved.id;
  outcome.updatedDraft.draftNumber = current.draftNumber ?? saved.draftNumber;
  calculated.draftNumber = outcome.updatedDraft.draftNumber;

  await pushProposalVersion(
    outcome.updatedDraft.id,
    outcome.updatedDraft,
    outcome.changeLog,
    sqliteProposalStore,
  );

  if (options?.telegramUserId) {
    setActiveProposal(options.telegramUserId, outcome.updatedDraft, false);
  }

  return {
    ok: true,
    draft: draftText,
    changeSummary: changeLines.join("\n"),
    needsClarification: calculated.needsClarification,
    calculated,
    proposalDraft: outcome.updatedDraft,
    proposalId: saved.id,
    draftNumber: outcome.updatedDraft.draftNumber ?? saved.draftNumber,
    previousTotalKzt: outcome.previousTotalKzt,
    newTotalKzt: outcome.newTotalKzt,
  };
}

export function looksLikeNewProposalIntent(text: string): boolean {
  const t = text.toLowerCase().replace(/ё/g, "е");
  return (
    /\/new\b/.test(t) ||
    /\bновое\s+кп\b/.test(t) ||
    /\bс\s+нуля\b/.test(t) ||
    /\bновый\s+черновик\b/.test(t) ||
    /\bсоздай\s+(новое\s+)?кп\b/.test(t)
  );
}
