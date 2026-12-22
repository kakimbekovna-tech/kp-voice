import os from "node:os";
import path from "node:path";
import { config as loadDotenv } from "dotenv";
import { z } from "zod";

loadDotenv();

const defaultTempDir = path.join(os.tmpdir(), "kp-voice");
const defaultPdfDir = path.join(os.tmpdir(), "kp-pdf");
const defaultDbPath = path.join(process.cwd(), "data", "kp_voice.sqlite");
const defaultFontPath = path.join(
  process.cwd(),
  "assets",
  "fonts",
  "DejaVuSans.ttf",
);

const emptyTo = (fallback: string) =>
  z
    .string()
    .transform((v) => (v.trim() === "" ? fallback : v))
    .default(fallback);

const envSchema = z.object({
  BOT_TOKEN: z.string().min(1, "BOT_TOKEN обязателен"),
  OPENAI_API_KEY: z.string().min(1, "OPENAI_API_KEY обязателен"),
  LLM_MODEL: z.string().default("gpt-4o-mini"),
  WHISPER_MODEL: z.string().default("whisper-1"),
  DEFAULT_CURRENCY: z.string().default("₸"),
  TEMP_AUDIO_DIR: emptyTo(defaultTempDir),
  TEMP_PDF_DIR: emptyTo(defaultPdfDir),
  DB_PATH: emptyTo(defaultDbPath),
  PDF_FONT_PATH: emptyTo(defaultFontPath),
  PDF_AUTO_SEND: z
    .string()
    .default("true")
    .transform((v) => !["0", "false", "no", "off"].includes(v.toLowerCase())),
  COMPANY_NAME: z.string().default("КП-Голосом"),
  COMPANY_CONTACTS: z.string().default(""),
  MAX_VOICE_SECONDS: z.coerce.number().int().positive().default(180),
  OPENAI_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),
  TELEGRAM_DOWNLOAD_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
  /** Пусто = все пользователи. Список: "123,456" */
  ALLOWED_TELEGRAM_IDS: z
    .string()
    .default("")
    .transform((raw) =>
      raw
        .split(/[,;\s]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => Number(s))
        .filter((n) => Number.isFinite(n) && n > 0),
    ),
  /** 0 = без лимита. Сколько апдейтов от одного userId в минуту. */
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(0).default(30),
});

export type Env = z.infer<typeof envSchema>;

function parseEnv(): Env {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `  - ${i.path.join(".")}: ${i.message}`)
      .join("\n");
    throw new Error(`Невалидные переменные окружения:\n${details}`);
  }
  return parsed.data;
}

export const env = parseEnv();
