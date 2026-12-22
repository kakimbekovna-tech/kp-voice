import type { Context, InlineKeyboard } from "grammy";

const TELEGRAM_MAX_MESSAGE = 4096;

/** Разбивает длинный текст на части по абзацам в пределах лимита Telegram. */
export function splitMessage(text: string, maxLen = TELEGRAM_MAX_MESSAGE): string[] {
  if (text.length <= maxLen) return [text];

  const parts: string[] = [];
  let remaining = text;

  while (remaining.length > maxLen) {
    let cut = remaining.lastIndexOf("\n\n", maxLen);
    if (cut < maxLen * 0.4) {
      cut = remaining.lastIndexOf("\n", maxLen);
    }
    if (cut < maxLen * 0.4) {
      cut = maxLen;
    }
    parts.push(remaining.slice(0, cut).trimEnd());
    remaining = remaining.slice(cut).trimStart();
  }

  if (remaining.length > 0) {
    parts.push(remaining);
  }
  return parts;
}

/**
 * Безопасная отправка: сначала HTML (экранированный plain), при ошибке — plain text.
 * Длинные сообщения режутся на части; клавиатура только у последней.
 */
export async function sendSafeText(
  ctx: Context,
  text: string,
  options?: {
    replyToMessageId?: number;
    replyMarkup?: InlineKeyboard;
  },
): Promise<void> {
  const chunks = splitMessage(text);
  const chatId = ctx.chat?.id;
  if (chatId == null) return;

  for (let i = 0; i < chunks.length; i++) {
    const isLast = i === chunks.length - 1;
    const markup = isLast ? options?.replyMarkup : undefined;
    const replyTo =
      i === 0 && options?.replyToMessageId != null
        ? options.replyToMessageId
        : undefined;

    try {
      await ctx.api.sendMessage(chatId, escapeHtml(chunks[i]!), {
        parse_mode: "HTML",
        reply_parameters: replyTo
          ? { message_id: replyTo }
          : undefined,
        reply_markup: markup,
      });
    } catch {
      await ctx.api.sendMessage(chatId, chunks[i]!, {
        reply_parameters: replyTo
          ? { message_id: replyTo }
          : undefined,
        reply_markup: markup,
      });
    }
  }
}

export async function editOrReplyStatus(
  ctx: Context,
  statusMessageId: number | undefined,
  text: string,
): Promise<void> {
  const chatId = ctx.chat?.id;
  if (chatId == null) return;

  if (statusMessageId != null) {
    try {
      await ctx.api.editMessageText(chatId, statusMessageId, text);
      return;
    } catch {
      // сообщение могли удалить — отправим новое
    }
  }
  await ctx.reply(text);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
