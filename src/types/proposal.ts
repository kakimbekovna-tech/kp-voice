/** Сырая позиция из LLM-экстрактора (до серверного расчёта). */
export type ExtractedItem = {
  title: string;
  quantity: number;
  unit: string;
  /** Цена за единицу в тенге, если озвучена; иначе null → подтянуть из тарифов. */
  unitPriceKzt: number | null;
  discountPct: number;
  notes?: string;
  /** Ключ тарифа из каталога, если модель уверенно сопоставила. */
  tariffKey?: string | null;
};

/** Результат извлечения сущностей из транскрипта. */
export type ExtractedProposal = {
  clientName?: string | null;
  company?: string | null;
  projectGoal?: string | null;
  summary?: string | null;
  items: ExtractedItem[];
  assumptions: string[];
  questions: string[];
};

/** Позиция после сопоставления с тарифами и серверного расчёта. */
export type CalculatedItem = {
  title: string;
  quantity: number;
  unit: string;
  unitPriceKzt: number;
  discountPct: number;
  markupPct: number;
  lineSubtotal: number;
  lineTotal: number;
  notes?: string;
  needsClarification: boolean;
  priceSource: "voice" | "catalog" | "missing";
  catalogPriceKzt?: number;
  priceDiffersFromCatalog?: boolean;
  catalogCode?: string;
};

/** Полный серверный расчёт КП — единственный источник истины по цифрам. */
export type CalculatedProposal = {
  clientName?: string;
  company?: string;
  projectGoal?: string;
  summary?: string;
  items: CalculatedItem[];
  assumptions: string[];
  questions: string[];
  subtotalKzt: number;
  totalDiscountKzt: number;
  totalKzt: number;
  currency: string;
  needsClarification: boolean;
  draftNumber?: string;
};
