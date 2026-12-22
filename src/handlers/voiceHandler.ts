import { Bot, InlineKeyboard, InputFile, type Context } from "grammy";
import { env } from "../config/env.js";
import { getProposalById } from "../services/catalogService.js";
import {
  looksLikeNewProposalIntent,
  patchKpFromText,
} from "../services/patchPipeline.js";
import { buildKpFromText } from "../services/pipeline.js";
import { formatProposal } from "../services/formatter.js";
import {
  cleanupPdfFile,
  generateProposalPdf,
} from "../services/pdfGenerator.js";
import { toCalculatedProposal, toProposalDraft } from "../services/proposalAdapter.js";
import { undoLastPatch } from "../services/proposalHistory.js";
import {
  clearActiveProposal,
  getActiveHistoryId,
  getActiveProposal,
  markForcePatch,
  setActiveProposal,
} from "../services/proposalSession.js";
import { sqliteProposalStore } from "../services/proposalStore.js";
import { formatKzt } from "../services/pricingEngine.js";
import {
  cleanupVoiceFile,
  downloadVoiceFile,
} from "../services/telegramAudio.js";
import { transcribeAudio } from "../services/transcriber.js";
import { editOrReplyStatus, sendSafeText } from "../utils/telegramSend.js";
import type { ProposalDraft } from "../types/patch.js";

const CALLBACK_RECALC = "kp:recalc";
const CALLBACK_COPY_HINT = "kp:copy";
const CALLBACK_NEW = "kp:new";
const CALLBACK_UNDO = "kp:undo";
const CALLBACK_PDF_PREFIX = "kp:pdf:";

function draftKeyboard(proposalId: number): InlineKeyboard {
  return new InlineKeyboard()
    .text("🔄 Правка голосом", CALLBACK_RECALC)
    .text("↩️ Откат", CALLBACK_UNDO)
    .text("🆕 Новое КП", CALLBACK_NEW)
    .row()
    .text("📋 Копировать", CALLBACK_COPY_HINT)
    .text("📄 Скачать PDF", `${CALLBACK_PDF_PREFIX}${proposalId}`);
}

async function sendProposalPdf(
  ctx: Context,
  proposalDraft: ProposalDraft,
): Promise<void> {
  let pdfPath: string | undefined;
  try {
    const pdf = await generateProposalPdf({
      draft: proposalDraft,
      outputDir: env.TEMP_PDF_DIR,
      senderBrand: env.COMPANY_NAME,
      senderContacts: env.COMPANY_CONTACTS.trim() || "Расчёт в тенге (₸)",
    });
    pdfPath = pdf.filePath;
    await ctx.replyWithDocument(new InputFile(pdf.filePath, pdf.fileName), {
      caption: `📄 Черновик КП (v${proposalDraft.version}) в ₸ · итого ${proposalDraft.totalKzt} ₸`,
    });
  } finally {
    await cleanupPdfFile(pdfPath);
  }
}

async function deliverDraft(
  ctx: Context,
  draft: string,
  needsClarification: boolean,
  statusId: number | undefined,
  proposalId: number,
  draftNumber: string,
  proposalDraft: ProposalDraft,
  options?: {
    replyToMessageId?: number;
    changeSummary?: string;
  },
): Promise<void> {
  if (statusId != null && ctx.chat) {
    try {
      await ctx.api.deleteMessage(ctx.chat.id, statusId);
    } catch {
      // не критично
    }
  }

  if (options?.changeSummary) {
    await sendSafeText(ctx, options.changeSummary);
  }

  await sendSafeText(ctx, draft, {
    replyToMessageId: options?.replyToMessageId,
    replyMarkup: draftKeyboard(proposalId),
  });

  if (needsClarification) {
    await ctx.reply(
      "⚠️ Часть позиций без цены — помечены как «требует уточнения». " +
        "Уточните текстом или голосом (кнопка «Правка голосом»).",
    );
  }

  if (env.PDF_AUTO_SEND) {
    try {
      await sendProposalPdf(ctx, {
        ...proposalDraft,
        draftNumber: proposalDraft.draftNumber ?? draftNumber,
      });
    } catch (err) {
      console.error("[pdf auto]", err);
      await ctx.reply(
        "Текст КП готов, но PDF не собрался. Нажмите «📄 Скачать PDF».",
      );
    }
  }
}

async function processUserContent(
  ctx: Context,
  content: string,
  statusId: number,
): Promise<void> {
  const userId = ctx.from?.id;
  if (!userId) {
    await editOrReplyStatus(ctx, statusId, "Не удалось определить пользователя.");
    return;
  }

  const session = getActiveProposal(userId);
  const forceNew = looksLikeNewProposalIntent(content);

  if (forceNew) {
    clearActiveProposal(userId);
  }

  const shouldPatch =
    !forceNew &&
    session != null &&
    (session.forcePatch || session.draft.items.length > 0);

  if (shouldPatch && session) {
    await editOrReplyStatus(ctx, statusId, "✏️ Применяю правки к текущему КП...");
    const result = await patchKpFromText(content, session.draft, {
      telegramUserId: userId,
    });

    if (!result.ok) {
      // Если правка не распознана и не forcePatch — попробуем собрать новое КП
      if (!session.forcePatch) {
        await editOrReplyStatus(ctx, statusId, "🔎 Собираю новое КП...");
        const created = await buildKpFromText(content, { telegramUserId: userId });
        if (!created.ok) {
          await editOrReplyStatus(
            ctx,
            statusId,
            `${result.userMessage}\n\n---\n${created.userMessage}`,
          );
          return;
        }
        await deliverDraft(
          ctx,
          created.draft,
          created.needsClarification,
          statusId,
          created.proposalId,
          created.draftNumber,
          created.proposalDraft,
          { replyToMessageId: ctx.message?.message_id },
        );
        return;
      }

      await editOrReplyStatus(ctx, statusId, result.userMessage);
      return;
    }

    await deliverDraft(
      ctx,
      result.draft,
      result.needsClarification,
      statusId,
      result.proposalId,
      result.draftNumber,
      result.proposalDraft,
      {
        replyToMessageId: ctx.message?.message_id,
        changeSummary: result.changeSummary,
      },
    );
    return;
  }

  await editOrReplyStatus(ctx, statusId, "🔎 Собираю КП по каталогу...");
  const result = await buildKpFromText(content, { telegramUserId: userId });
  if (!result.ok) {
    await editOrReplyStatus(ctx, statusId, result.userMessage);
    return;
  }

  await deliverDraft(
    ctx,
    result.draft,
    result.needsClarification,
    statusId,
    result.proposalId,
    result.draftNumber,
    result.proposalDraft,
    { replyToMessageId: ctx.message?.message_id },
  );
}

async function handleUndo(ctx: Context): Promise<void> {
  const userId = ctx.from?.id;
  if (!userId) return;

  const historyId = getActiveHistoryId(userId);
  if (!historyId) {
    await ctx.reply(
      "Нет активного черновика КП для отката. Отправьте голосовую заметку или нажмите «Новое КП».",
    );
    return;
  }

  try {
    const result = await undoLastPatch(historyId, sqliteProposalStore, {
      outputDir: env.TEMP_PDF_DIR,
      senderBrand: env.COMPANY_NAME,
      senderContacts: env.COMPANY_CONTACTS.trim() || "Расчёт в тенге (₸)",
    });

    if (!result.ok || !result.restoredDraft) {
      if (result.reason === "NO_PREVIOUS_VERSION") {
        await ctx.reply("Это исходная версия КП — откатывать нечего.");
      } else {
        await ctx.reply("Черновик КП не найден.");
      }
      return;
    }

    const restored = result.restoredDraft;
    // Сразу синхронизируем сессию с историей — даже если дальше упадёт отправка.
    setActiveProposal(userId, restored, false);

    const calculated = toCalculatedProposal(restored);
    const draftText = await formatProposal(calculated, "undo");

    const revertedText =
      result.revertedChanges && result.revertedChanges.length > 0
        ? result.revertedChanges.map((item) => `• ${item}`).join("\n")
        : "• Последняя правка";

    await sendSafeText(
      ctx,
      [
        `↩️ Откат выполнен — версия v${restored.version}`,
        `Итого к оплате: ${formatKzt(restored.totalKzt)}`,
        "",
        "Отменённые изменения:",
        revertedText,
      ].join("\n"),
    );

    await sendSafeText(ctx, draftText, {
      replyMarkup: draftKeyboard(restored.dbId ?? 0),
    });

    if (result.pdf) {
      try {
        await ctx.replyWithDocument(
          new InputFile(result.pdf.filePath, result.pdf.fileName),
          {
            caption: `📄 Обновлённый PDF КП (v${restored.version}) в ₸`,
          },
        );
      } finally {
        await cleanupPdfFile(result.pdf.filePath);
      }
    } else {
      await ctx.reply(
        "Текст КП восстановлен. PDF не собрался — нажмите «📄 Скачать PDF».",
      );
    }
  } catch (err) {
    console.error("[handleUndo]", err);
    const message = err instanceof Error ? err.message : String(err);
    await ctx.reply(`Не удалось откатить правку: ${message}`);
  }
}

export function registerVoiceHandler(bot: Bot): void {
  bot.command("new", async (ctx) => {
    const userId = ctx.from?.id;
    if (userId) clearActiveProposal(userId);
    await ctx.reply(
      "Активный черновик сброшен. Отправьте голос или текст — соберу новое КП.",
    );
  });

  bot.command("undo", async (ctx) => {
    await handleUndo(ctx);
  });

  bot.on("message:voice", async (ctx) => {
    const voice = ctx.message.voice;
    if (!voice) return;

    const duration = voice.duration ?? 0;
    if (duration > env.MAX_VOICE_SECONDS) {
      await ctx.reply(
        `Голосовое слишком длинное (${duration} сек). Лимит — ${env.MAX_VOICE_SECONDS} сек.\n` +
          `Разбейте заметку на два фрагмента и отправьте по очереди.`,
      );
      return;
    }

    const session = ctx.from?.id ? getActiveProposal(ctx.from.id) : undefined;
    const status = await ctx.reply(
      session
        ? "🎙 Распознаю правку к текущему КП..."
        : "🎙 Распознаю голос и собираю черновик КП...",
    );
    const statusId = status.message_id;
    let localPath: string | undefined;

    try {
      const userId = ctx.from?.id ?? 0;
      const downloaded = await downloadVoiceFile(ctx.api, voice.file_id, userId);
      localPath = downloaded.localPath;

      await editOrReplyStatus(ctx, statusId, "📝 Транскрибирую речь...");
      const transcript = await transcribeAudio(localPath);

      if (!transcript) {
        await editOrReplyStatus(
          ctx,
          statusId,
          "Не удалось распознать речь — запись пустая или слишком шумная.\n" +
            "Повторите голосовое сообщение чуть громче и чётче.",
        );
        return;
      }

      await processUserContent(ctx, transcript, statusId);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Неизвестная ошибка обработки";
      console.error("[voiceHandler]", err);
      await editOrReplyStatus(
        ctx,
        statusId,
        `Не удалось обработать: ${message}\nПопробуйте ещё раз чуть позже.`,
      );
    } finally {
      await cleanupVoiceFile(localPath);
    }
  });

  bot.on("message:text", async (ctx) => {
    const text = ctx.message.text?.trim();
    if (!text || text.startsWith("/")) return;

    const session = ctx.from?.id ? getActiveProposal(ctx.from.id) : undefined;
    const status = await ctx.reply(
      session ? "✏️ Разбираю правку..." : "🔎 Собираю черновик КП из текста...",
    );

    try {
      await processUserContent(ctx, text, status.message_id);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Неизвестная ошибка обработки";
      console.error("[textHandler]", err);
      await editOrReplyStatus(
        ctx,
        status.message_id,
        `Не удалось обработать: ${message}\nПопробуйте ещё раз чуть позже.`,
      );
    }
  });

  bot.callbackQuery(CALLBACK_RECALC, async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !markForcePatch(userId)) {
      await ctx.answerCallbackQuery({
        text: "Сначала соберите КП",
        show_alert: true,
      });
      return;
    }
    await ctx.answerCallbackQuery({ text: "Жду правку" });
    await ctx.reply(
      "Опишите правку голосом или текстом.\n" +
        "Примеры: «убери монтаж», «консультацию 6 часов», «скидка 10% на всё», «добавь доставку».\n" +
        "Новое КП с нуля: /new",
    );
  });

  bot.callbackQuery(CALLBACK_NEW, async (ctx) => {
    const userId = ctx.from?.id;
    if (userId) clearActiveProposal(userId);
    await ctx.answerCallbackQuery({ text: "Черновик сброшен" });
    await ctx.reply("Готово. Отправьте новое голосовое или текст для КП.");
  });

  bot.callbackQuery(CALLBACK_UNDO, async (ctx) => {
    await ctx.answerCallbackQuery({ text: "Откатываю правку…" });
    await handleUndo(ctx);
  });

  bot.callbackQuery(CALLBACK_COPY_HINT, async (ctx) => {
    await ctx.answerCallbackQuery({
      text: "Зажмите сообщение КП → Копировать",
      show_alert: true,
    });
  });

  bot.callbackQuery(new RegExp(`^${CALLBACK_PDF_PREFIX}(\\d+)$`), async (ctx) => {
    const id = Number(ctx.match?.[1]);
    await ctx.answerCallbackQuery({ text: "Готовлю PDF…" });

    const proposal = getProposalById(id);
    if (!proposal) {
      await ctx.reply("Черновик не найден. Соберите КП заново.");
      return;
    }

    try {
      const session = ctx.from?.id
        ? getActiveProposal(ctx.from.id)
        : undefined;
      const proposalDraft =
        session?.draft.dbId === id
          ? session.draft
          : toProposalDraft(proposal.calculated, {
              id: proposal.draftNumber,
              version: 1,
              dbId: proposal.id,
              draftNumber: proposal.draftNumber,
            });
      await sendProposalPdf(ctx, proposalDraft);
    } catch (err) {
      console.error("[pdf callback]", err);
      const message = err instanceof Error ? err.message : String(err);
      await ctx.reply(`Не удалось сформировать PDF: ${message}`);
    }
  });
}
