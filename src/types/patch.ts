import { z } from "zod";

export type CurrencyCode = "KZT";

export type ProposalItem = {
  lineId: number;
  catalogItemId?: string;
  title: string;
  quantity: number;
  unit: string;
  unitPriceKzt: number;
  discountPct: number;
  lineTotalKzt: number;
  priceMissing?: boolean;
};

export type ProposalMeta = {
  clientName?: string;
  companyName?: string;
  projectSummary?: string;
  leadTime?: string;
  prepaymentPct?: number;
  notes?: string;
};

export type ProposalDraft = {
  id: string;
  version: number;
  meta: ProposalMeta;
  items: ProposalItem[];
  proposalDiscountPct: number;
  subtotalKzt: number;
  proposalDiscountAmountKzt: number;
  totalKzt: number;
  updatedAt: string;
  /** Связь с записью в SQLite proposals.id */
  dbId?: number;
  draftNumber?: string;
};

export const PatchOperationSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("set_quantity"),
    lineId: z.number().int().positive().optional(),
    targetQuery: z.string().min(1).optional(),
    quantity: z.number().finite().min(0),
  }),
  z.object({
    type: z.literal("set_unit_price"),
    lineId: z.number().int().positive().optional(),
    targetQuery: z.string().min(1).optional(),
    unitPriceKzt: z.number().finite().min(0),
  }),
  z.object({
    type: z.literal("add_item"),
    title: z.string().min(1),
    quantity: z.number().finite().positive().default(1),
    unit: z.string().min(1).default("шт."),
    unitPriceKzt: z.number().finite().min(0).optional(),
  }),
  z.object({
    type: z.literal("remove_item"),
    lineId: z.number().int().positive().optional(),
    targetQuery: z.string().min(1).optional(),
  }),
  z.object({
    type: z.literal("set_discount"),
    scope: z.enum(["proposal", "item"]).default("proposal"),
    lineId: z.number().int().positive().optional(),
    targetQuery: z.string().min(1).optional(),
    discountPct: z.number().finite().min(0).max(100),
  }),
  z.object({
    type: z.literal("update_meta"),
    clientName: z.string().min(1).optional(),
    companyName: z.string().min(1).optional(),
    projectSummary: z.string().min(1).optional(),
    leadTime: z.string().min(1).optional(),
    prepaymentPct: z.number().finite().min(0).max(100).optional(),
    notes: z.string().min(1).optional(),
  }),
]);

export const VoicePatchResultSchema = z.object({
  operations: z.array(PatchOperationSchema).max(20),
  ambiguities: z.array(z.string()).default([]),
});

export type PatchOperation = z.infer<typeof PatchOperationSchema>;
export type VoicePatchResult = z.infer<typeof VoicePatchResultSchema>;
