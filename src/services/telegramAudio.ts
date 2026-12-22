import { createWriteStream } from "node:fs";
import { mkdir, unlink } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import type { Api } from "grammy";
import { env } from "../config/env.js";

export type DownloadedVoice = {
  localPath: string;
  filePath: string;
  extension: string;
};

/**
 * Скачивает голосовое сообщение через Telegram getFile во временную папку.
 * Вызывающий код обязан удалить файл в finally (или через cleanupVoiceFile).
 */
export async function downloadVoiceFile(
  api: Api,
  fileId: string,
  userId: number,
): Promise<DownloadedVoice> {
  const file = await api.getFile(fileId);
  if (!file.file_path) {
    throw new Error("Telegram не вернул file_path для голосового сообщения");
  }

  const extension = path.extname(file.file_path) || ".oga";
  const dir = env.TEMP_AUDIO_DIR;
  await mkdir(dir, { recursive: true });

  const filename = `${userId}_${Date.now()}${extension}`;
  const localPath = path.join(dir, filename);
  const url = `https://api.telegram.org/file/bot${env.BOT_TOKEN}/${file.file_path}`;

  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    env.TELEGRAM_DOWNLOAD_TIMEOUT_MS,
  );

  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok || !response.body) {
      throw new Error(
        `Не удалось скачать аудио: HTTP ${response.status} ${response.statusText}`,
      );
    }

    const nodeStream = Readable.fromWeb(
      response.body as import("node:stream/web").ReadableStream,
    );
    await pipeline(nodeStream, createWriteStream(localPath));
  } catch (err) {
    await cleanupVoiceFile(localPath);
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error("Таймаут скачивания голосового сообщения из Telegram");
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }

  return {
    localPath,
    filePath: file.file_path,
    extension,
  };
}

export async function cleanupVoiceFile(localPath: string | undefined): Promise<void> {
  if (!localPath) return;
  try {
    await unlink(localPath);
  } catch {
    // файл уже удалён или не создан — игнорируем
  }
}
