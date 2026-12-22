import fs from "node:fs";
import OpenAI from "openai";
import { env } from "../config/env.js";
import { tariffsPromptHint } from "../config/tariffs.js";
import { catalogPromptHint } from "./catalogService.js";

const openai = new OpenAI({
  apiKey: env.OPENAI_API_KEY,
  timeout: env.OPENAI_TIMEOUT_MS,
  maxRetries: 2,
});

function buildWhisperPrompt(): string {
  let catalogHint = "";
  try {
    catalogHint = catalogPromptHint(20);
  } catch {
    catalogHint = tariffsPromptHint();
  }
  if (!catalogHint) catalogHint = tariffsPromptHint();

  return [
    "коммерческое предложение, смета, тариф, закупка, комиссия,",
    "тенге, ₸, позиций, штук, часов, клиент, предоплата, доставка,",
    catalogHint,
  ].join(" ");
}

/**
 * Распознаёт речь через OpenAI Whisper API.
 * Возвращает очищенный текст транскрипта.
 */
export async function transcribeAudio(localPath: string): Promise<string> {
  try {
    const transcription = await openai.audio.transcriptions.create({
      file: fs.createReadStream(localPath),
      model: env.WHISPER_MODEL,
      language: "ru",
      prompt: buildWhisperPrompt(),
      response_format: "text",
    });

    const text =
      typeof transcription === "string"
        ? transcription
        : String((transcription as { text?: string }).text ?? "");

    return text.replace(/\s+/g, " ").trim();
  } catch (err) {
    if (err instanceof OpenAI.APIConnectionTimeoutError) {
      throw new Error("Таймаут Whisper API. Попробуйте ещё раз чуть позже.");
    }
    if (err instanceof OpenAI.APIError) {
      throw new Error(`Ошибка распознавания речи (${err.status}): ${err.message}`);
    }
    throw err;
  }
}
