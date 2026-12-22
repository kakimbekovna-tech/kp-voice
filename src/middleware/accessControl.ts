import type { Context, MiddlewareFn } from "grammy";
import { env } from "../config/env.js";

const hitTimestamps = new Map<number, number[]>();

function pruneHits(userId: number, now: number, windowMs: number): number[] {
  const kept = (hitTimestamps.get(userId) ?? []).filter(
    (ts) => now - ts < windowMs,
  );
  hitTimestamps.set(userId, kept);
  return kept;
}

export function isUserAllowed(telegramUserId: number): boolean {
  if (env.ALLOWED_TELEGRAM_IDS.length === 0) return true;
  return env.ALLOWED_TELEGRAM_IDS.includes(telegramUserId);
}

export function checkRateLimit(telegramUserId: number): boolean {
  const limit = env.RATE_LIMIT_PER_MINUTE;
  if (limit <= 0) return true;

  const now = Date.now();
  const windowMs = 60_000;
  const hits = pruneHits(telegramUserId, now, windowMs);
  if (hits.length >= limit) return false;

  hits.push(now);
  hitTimestamps.set(telegramUserId, hits);
  return true;
}

/**
 * Whitelist (если задан) + простой лимит запросов в минуту на пользователя.
 */
export function accessControlMiddleware(): MiddlewareFn<Context> {
  return async (ctx, next) => {
    const userId = ctx.from?.id;
    if (userId == null) return;

    if (!isUserAllowed(userId)) {
      const msg =
        "Доступ к боту ограничен. Напишите администратору, чтобы добавить ваш Telegram ID.";
      try {
        if (ctx.callbackQuery) {
          await ctx.answerCallbackQuery({ text: "Нет доступа", show_alert: true });
        } else {
          await ctx.reply(msg);
        }
      } catch {
        // ignore delivery errors
      }
      return;
    }

    if (!checkRateLimit(userId)) {
      const msg = `Слишком много запросов. Лимит: ${env.RATE_LIMIT_PER_MINUTE} в минуту. Подождите немного.`;
      try {
        if (ctx.callbackQuery) {
          await ctx.answerCallbackQuery({ text: "Лимит запросов", show_alert: true });
        } else {
          await ctx.reply(msg);
        }
      } catch {
        // ignore
      }
      return;
    }

    await next();
  };
}
