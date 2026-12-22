import { getDb } from "../db/db.js";
import type { ProposalDraft } from "../types/patch.js";

export type ActiveProposalSession = {
  telegramUserId: number;
  draft: ProposalDraft;
  /** Стабильный id линии версий (не меняется при правках). */
  historyId: string;
  /** Следующее сообщение точно трактуем как правку (после кнопки «Пересчитать»). */
  forcePatch: boolean;
};

const SESSION_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS user_active_sessions (
  telegram_user_id INTEGER PRIMARY KEY,
  history_id TEXT NOT NULL,
  draft_json TEXT NOT NULL,
  force_patch INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

let ensured = false;

function ensureSessionTable(): void {
  if (ensured) return;
  getDb().exec(SESSION_TABLE_SQL);
  ensured = true;
}

function isProposalDraft(value: unknown): value is ProposalDraft {
  if (!value || typeof value !== "object") return false;
  const d = value as Record<string, unknown>;
  return (
    typeof d.id === "string" &&
    typeof d.version === "number" &&
    Array.isArray(d.items) &&
    typeof d.totalKzt === "number"
  );
}

/**
 * Активное КП пользователя в SQLite — переживает рестарт Docker/процесса.
 */
export function setActiveProposal(
  telegramUserId: number,
  draft: ProposalDraft,
  forcePatch = false,
): void {
  ensureSessionTable();
  const historyId = draft.id;
  getDb()
    .prepare(
      `INSERT INTO user_active_sessions
        (telegram_user_id, history_id, draft_json, force_patch, updated_at)
       VALUES (?, ?, ?, ?, datetime('now'))
       ON CONFLICT(telegram_user_id) DO UPDATE SET
         history_id = excluded.history_id,
         draft_json = excluded.draft_json,
         force_patch = excluded.force_patch,
         updated_at = datetime('now')`,
    )
    .run(
      telegramUserId,
      historyId,
      JSON.stringify(draft),
      forcePatch ? 1 : 0,
    );
}

export function getActiveProposal(
  telegramUserId: number,
): ActiveProposalSession | undefined {
  ensureSessionTable();
  const row = getDb()
    .prepare(
      `SELECT history_id, draft_json, force_patch
       FROM user_active_sessions
       WHERE telegram_user_id = ?`,
    )
    .get(telegramUserId) as
    | { history_id: string; draft_json: string; force_patch: number }
    | undefined;

  if (!row) return undefined;

  try {
    const draft = JSON.parse(row.draft_json) as unknown;
    if (!isProposalDraft(draft)) return undefined;
    return {
      telegramUserId,
      draft,
      historyId: row.history_id || draft.id,
      forcePatch: row.force_patch === 1,
    };
  } catch {
    return undefined;
  }
}

export function getActiveHistoryId(
  telegramUserId: number,
): string | undefined {
  return getActiveProposal(telegramUserId)?.historyId;
}

export function clearActiveProposal(telegramUserId: number): void {
  ensureSessionTable();
  getDb()
    .prepare(`DELETE FROM user_active_sessions WHERE telegram_user_id = ?`)
    .run(telegramUserId);
}

export function markForcePatch(telegramUserId: number): boolean {
  const session = getActiveProposal(telegramUserId);
  if (!session) return false;
  setActiveProposal(telegramUserId, session.draft, true);
  return true;
}
