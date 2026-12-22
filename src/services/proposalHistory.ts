import type { ProposalDraft } from "../types/patch.js";
import {
  generateProposalPdf,
  type GeneratedPdfResult,
  type GenerateProposalPdfOptions,
} from "./pdfGenerator.js";

export type ProposalVersionEntry = {
  draft: ProposalDraft;
  changeLog: string[];
};

export type ProposalStore = {
  getHistory(proposalId: string): Promise<ProposalVersionEntry[]>;
  saveHistory(
    proposalId: string,
    entries: ProposalVersionEntry[],
  ): Promise<void>;
};

export type UndoPatchResult = {
  ok: boolean;
  reason?: "NOT_FOUND" | "NO_PREVIOUS_VERSION";
  restoredDraft?: ProposalDraft;
  revertedChanges?: string[];
  pdf?: GeneratedPdfResult;
};

/**
 * Сохраняет новую версию черновика в историю.
 */
export async function pushProposalVersion(
  proposalId: string,
  draft: ProposalDraft,
  changeLog: string[],
  store: ProposalStore,
): Promise<ProposalVersionEntry[]> {
  const history = await store.getHistory(proposalId);
  const nextHistory = [...history, { draft, changeLog }];
  await store.saveHistory(proposalId, nextHistory);
  return nextHistory;
}

/**
 * Откатывает последнюю голосовую правку к предыдущей версии КП
 * и заново собирает PDF в тенге (₸).
 */
export async function undoLastPatch(
  proposalId: string,
  store: ProposalStore,
  pdfOptions: Omit<GenerateProposalPdfOptions, "draft">,
): Promise<UndoPatchResult> {
  const history = await store.getHistory(proposalId);

  if (history.length === 0) {
    return { ok: false, reason: "NOT_FOUND" };
  }

  if (history.length < 2) {
    return { ok: false, reason: "NO_PREVIOUS_VERSION" };
  }

  const removedEntry = history[history.length - 1]!;
  const previousEntry = history[history.length - 2]!;
  const remainingHistory = history.slice(0, -1);

  await store.saveHistory(proposalId, remainingHistory);

  // Откат истории уже зафиксирован — PDF не должен откатывать транзакцию назад.
  let pdf: GeneratedPdfResult | undefined;
  try {
    pdf = await generateProposalPdf({
      ...pdfOptions,
      draft: previousEntry.draft,
    });
  } catch (err) {
    console.error("[undoLastPatch] PDF rebuild failed:", err);
  }

  return {
    ok: true,
    restoredDraft: previousEntry.draft,
    revertedChanges: removedEntry.changeLog,
    pdf,
  };
}

export function canUndoHistory(entries: ProposalVersionEntry[]): boolean {
  return entries.length >= 2;
}
