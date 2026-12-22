/**
 * Базовый каталог услуг/позиций для B2B-КП.
 * Цены в тенге (KZT / ₸). При озвученной цене голос имеет приоритет.
 */
export type Tariff = {
  key: string;
  title: string;
  aliases: string[];
  unit: string;
  unitPriceKzt: number;
  notes?: string;
};

export const DEFAULT_CURRENCY = "₸";

/** Округление итогов до целых тенге. */
export const ROUND_TO_KZT = 1;

export const tariffs: Tariff[] = [
  {
    key: "consulting_hour",
    title: "Консультация / час",
    aliases: ["консультация", "консалтинг", "час консультации", "совет"],
    unit: "час",
    unitPriceKzt: 25_000,
  },
  {
    key: "project_management",
    title: "Проектное управление",
    aliases: ["управление проектом", "pm", "проект-менеджмент", "ведение проекта"],
    unit: "мес",
    unitPriceKzt: 350_000,
  },
  {
    key: "procurement",
    title: "Закупка / сопровождение закупки",
    aliases: ["закупка", "байер", "сопровождение закупки", "закуп"],
    unit: "лот",
    unitPriceKzt: 150_000,
  },
  {
    key: "commission_pct_base",
    title: "Комиссия за посредничество (фикс. база)",
    aliases: ["комиссия", "посредничество", "агентская комиссия"],
    unit: "шт",
    unitPriceKzt: 50_000,
    notes: "Если озвучен %, используйте notes; базовая ставка — ориентир",
  },
  {
    key: "delivery_local",
    title: "Доставка по городу",
    aliases: ["доставка", "логистика", "перевозка"],
    unit: "рейс",
    unitPriceKzt: 15_000,
  },
  {
    key: "installation",
    title: "Монтаж / установка",
    aliases: ["монтаж", "установка", "сборка", "инсталляция"],
    unit: "шт",
    unitPriceKzt: 40_000,
  },
  {
    key: "design",
    title: "Дизайн / макет",
    aliases: ["дизайн", "макет", "креатив", "брендинг"],
    unit: "шт",
    unitPriceKzt: 80_000,
  },
  {
    key: "development_day",
    title: "Разработка (человеко-день)",
    aliases: ["разработка", "программирование", "dev", "человеко-день", "челдень"],
    unit: "день",
    unitPriceKzt: 120_000,
  },
  {
    key: "audit",
    title: "Аудит / диагностика",
    aliases: ["аудит", "диагностика", "проверка", "анализ"],
    unit: "шт",
    unitPriceKzt: 200_000,
  },
  {
    key: "training",
    title: "Обучение / тренинг",
    aliases: ["обучение", "тренинг", "воркшоп", "семинар"],
    unit: "час",
    unitPriceKzt: 35_000,
  },
];

export function findTariffByTitle(title: string): Tariff | undefined {
  const normalized = title.toLowerCase().trim();
  return tariffs.find(
    (t) =>
      t.key === normalized ||
      t.title.toLowerCase() === normalized ||
      t.aliases.some((a) => normalized.includes(a) || a.includes(normalized)),
  );
}

export function findTariffByKey(key: string | null | undefined): Tariff | undefined {
  if (!key) return undefined;
  return tariffs.find((t) => t.key === key);
}

/** Краткое описание каталога для подсказки Whisper / LLM (статический fallback). */
export function tariffsPromptHint(): string {
  return tariffs
    .map((t) => `${t.title} (~${t.unitPriceKzt} ₸/${t.unit})`)
    .join("; ");
}
