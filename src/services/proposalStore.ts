import { getDb } from "../db/db.js";
import type {
  ProposalStore,
  ProposalVersionEntry,
} from "./proposalHistory.js";

const HISTORY_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS proposal_version_history (
  proposal_id TEXT PRIMARY KEY,
  versions_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

let ensured = false;

function ensureHistoryTable(): void {
  if (ensured) return;
  getDb().exec(HISTORY_TABLE_SQL);
  ensured = true;
}

/** SQLite-хранилище стека версий КП. */
export const sqliteProposalStore: ProposalStore = {
  async getHistory(proposalId: string): Promise<ProposalVersionEntry[]> {
    ensureHistoryTable();
    const row = getDb()
      .prepare(
        `SELECT versions_json FROM proposal_version_history WHERE proposal_id = ?`,
      )
      .get(proposalId) as { versions_json: string } | undefined;

    if (!row?.versions_json) return [];
    try {
      const parsed = JSON.parse(row.versions_json) as unknown;
      if (!Array.isArray(parsed)) return [];
      return parsed as ProposalVersionEntry[];
    } catch {
      return [];
    }
  },

  async saveHistory(
    proposalId: string,
    entries: ProposalVersionEntry[],
  ): Promise<void> {
    ensureHistoryTable();
    getDb()
      .prepare(
        `INSERT INTO proposal_version_history (proposal_id, versions_json, updated_at)
         VALUES (?, ?, datetime('now'))
         ON CONFLICT(proposal_id) DO UPDATE SET
           versions_json = excluded.versions_json,
           updated_at = datetime('now')`,
      )
      .run(proposalId, JSON.stringify(entries));
  },
};
