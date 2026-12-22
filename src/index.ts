import { Bot } from "grammy";
import { env } from "./config/env.js";
import { closeDb } from "./db/db.js";
import { ensureCatalogSeeded } from "./db/seedCatalog.js";
import { registerCatalogHandler } from "./handlers/catalogHandler.js";
import { registerVoiceHandler } from "./handlers/voiceHandler.js";
import { accessControlMiddleware } from "./middleware/accessControl.js";

const bot = new Bot(env.BOT_TOKEN);

bot.use(accessControlMiddleware());

bot.command("start", async (ctx) => {
  await ctx.reply(
    [
      "КП-Голосом — черновик коммерческого предложения из заметки.",
      "",
      "Как пользоваться:",
      "1. Отправьте голосовое или текст: клиент, задача, позиции, цены/тарифы.",
      "2. Бот сопоставит с каталогом в БД и посчитает суммы в ₸ на сервере.",
      "3. Получите текст КП и PDF для клиента.",
      "",
      "После КП можно править голосом: «убери монтаж», «скидка 10%».",
      "Откат последней правки: /undo или кнопка «↩️ Откат».",
      "",
      "Каталог: /catalog · /price_set · /catalog_import · /catalog_seed",
      "Команды: /start · /help · /new · /undo",
    ].join("\n"),
  );
});

bot.command("help", async (ctx) => {
  await ctx.reply(
    [
      "Отправьте голосовое или текст с составом работ.",
      "Пример: «КП для ТОО Алатау: консультация 4 часа, монтаж 2 штуки, доставка один рейс».",
      "",
      "Правки к активному КП: «консультацию 6 часов», «убери доставку», «скидка 10% на всё».",
      "/undo — откатить последнюю правку и пересобрать PDF.",
      "/new — сбросить черновик и начать заново.",
      "",
      `/catalog — прайс в ${env.DEFAULT_CURRENCY}`,
      "/price_set код_или_название цена — обновить цену",
      "/catalog_import — импорт JSON/CSV файлом",
      "",
      `Лимит голоса: ${env.MAX_VOICE_SECONDS} сек. PDF_AUTO_SEND=${env.PDF_AUTO_SEND}`,
      `Лимит запросов: ${env.RATE_LIMIT_PER_MINUTE || "без лимита"}/мин`,
      env.ALLOWED_TELEGRAM_IDS.length
        ? `Whitelist: ${env.ALLOWED_TELEGRAM_IDS.length} id`
        : "Whitelist: выключен (доступен всем)",
    ].join("\n"),
  );
});

registerCatalogHandler(bot);
registerVoiceHandler(bot);

bot.catch((err) => {
  console.error("[bot.catch]", err.error);
});

async function main(): Promise<void> {
  const seed = ensureCatalogSeeded();
  if (seed) {
    console.log(
      `Каталог засеян: +${seed.added}, ошибок: ${seed.errors.length}`,
    );
  }

  if (env.ALLOWED_TELEGRAM_IDS.length === 0) {
    console.warn(
      "[access] ALLOWED_TELEGRAM_IDS пуст — бот доступен любому пользователю Telegram.",
    );
  } else {
    console.log(
      `[access] whitelist: ${env.ALLOWED_TELEGRAM_IDS.length} id; rate=${env.RATE_LIMIT_PER_MINUTE}/мин`,
    );
  }

  console.log("КП-Голосом: запуск long polling…");
  await bot.start({
    onStart: (info) => {
      console.log(`Бот @${info.username} онлайн`);
    },
  });
}

async function shutdown(signal: string): Promise<void> {
  console.log(`Остановка (${signal})…`);
  try {
    await bot.stop();
  } finally {
    closeDb();
    process.exit(0);
  }
}

process.once("SIGINT", () => {
  void shutdown("SIGINT");
});
process.once("SIGTERM", () => {
  void shutdown("SIGTERM");
});

main().catch((err) => {
  console.error("Не удалось запустить бота:", err);
  closeDb();
  process.exit(1);
});
