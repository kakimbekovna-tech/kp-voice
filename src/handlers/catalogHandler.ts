import { Bot } from "grammy";
import { env } from "../config/env.js";
import { seedCatalogFromFile } from "../db/seedCatalog.js";
import {
  findProductByCodeOrTitle,
  listActiveProducts,
  setProductPrice,
} from "../services/catalogService.js";
import {
  effectiveCatalogPriceKzt,
  formatImportReportTelegram,
  importCatalogFromText,
} from "../services/catalogImport.js";
import { formatKzt } from "../services/pricingEngine.js";

export function registerCatalogHandler(bot: Bot): void {
  bot.command("catalog", async (ctx) => {
    const products = listActiveProducts(40);
    if (!products.length) {
      await ctx.reply(
        "Каталог пуст. Используйте /catalog_seed или пришлите CSV/JSON с подписью /catalog_import.",
      );
      return;
    }

    const lines = products.map((p, i) => {
      const effective = effectiveCatalogPriceKzt(
        p.basePriceKzt,
        p.defaultMarkupPct || 0,
      );
      const markup =
        p.defaultMarkupPct > 0
          ? ` (база ${formatKzt(p.basePriceKzt, env.DEFAULT_CURRENCY)}, +${p.defaultMarkupPct}%)`
          : "";
      return (
        `${i + 1}. ${p.code ? `[${p.code}] ` : ""}${p.title} — ` +
        `${formatKzt(effective, env.DEFAULT_CURRENCY)} / ${p.unit}${markup}`
      );
    });

    const header = `Активный прайс (${products.length} поз., ${env.DEFAULT_CURRENCY}):\n\n`;
    const text = header + lines.join("\n");
    if (text.length <= 4000) {
      await ctx.reply(text);
      return;
    }
    await ctx.reply(header + lines.slice(0, 25).join("\n") + "\n…");
  });

  bot.command("price_set", async (ctx) => {
    const raw = (ctx.message?.text ?? "")
      .replace(/^\/price_set(@\w+)?\s*/i, "")
      .trim();
    const match = raw.match(/^(.+)\s+(\d[\d\s]*)\s*$/);
    if (!match) {
      await ctx.reply(
        "Формат: /price_set <key или название> <цена_в_тенге>\nПример: /price_set consult_hr 27000",
      );
      return;
    }

    const key = match[1]!.trim();
    const price = Number(match[2]!.replace(/\s/g, ""));
    if (!Number.isFinite(price) || price < 0) {
      await ctx.reply("Цена должна быть числом в тенге.");
      return;
    }

    const updated = setProductPrice(key, price);
    if (!updated) {
      await ctx.reply(`Позиция «${key}» не найдена. Смотрите /catalog`);
      return;
    }

    const effective = effectiveCatalogPriceKzt(
      updated.basePriceKzt,
      updated.defaultMarkupPct || 0,
    );
    await ctx.reply(
      `Обновлено: [${updated.code ?? "—"}] ${updated.title}\n` +
        `База: ${formatKzt(updated.basePriceKzt, env.DEFAULT_CURRENCY)} / ${updated.unit}\n` +
        `В каталоге (с наценкой): ${formatKzt(effective, env.DEFAULT_CURRENCY)}`,
    );
  });

  bot.command("price_get", async (ctx) => {
    const key = (ctx.message?.text ?? "")
      .replace(/^\/price_get(@\w+)?\s*/i, "")
      .trim();
    if (!key) {
      await ctx.reply("Формат: /price_get <key или название>");
      return;
    }
    const product = findProductByCodeOrTitle(key);
    if (!product) {
      await ctx.reply("Не найдено");
      return;
    }
    const effective = effectiveCatalogPriceKzt(
      product.basePriceKzt,
      product.defaultMarkupPct || 0,
    );
    await ctx.reply(
      `${product.title}\n` +
        `База: ${formatKzt(product.basePriceKzt, env.DEFAULT_CURRENCY)} / ${product.unit}\n` +
        `Эффективная: ${formatKzt(effective, env.DEFAULT_CURRENCY)}` +
        (product.defaultMarkupPct
          ? ` (+${product.defaultMarkupPct}%)`
          : "") +
        (product.code ? `\nkey: ${product.code}` : ""),
    );
  });

  bot.command("catalog_import", async (ctx) => {
    await ctx.reply(
      [
        "Пришлите файл .csv / .json / .tsv с подписью /catalog_import",
        "(или ответом на это сообщение).",
        "",
        "CSV (UTF-8): key,title,base_price_kzt,markup_pct,unit,aliases,is_active",
        "aliases через | например: монтаж|установка",
        "",
        "JSON: { \"mode\": \"upsert\", \"items\": [ { \"key\", \"title\", \"basePriceKzt\", \"markupPct\", \"unit\", \"aliases\", \"isActive\" } ] }",
        "",
        "Цены в целых ₸. Upsert по key. Невалидные строки не ломают остальные.",
      ].join("\n"),
    );
  });

  bot.command("catalog_seed", async (ctx) => {
    const report = seedCatalogFromFile();
    await ctx.reply(formatImportReportTelegram(report, env.DEFAULT_CURRENCY));
  });

  bot.on("message:document", async (ctx) => {
    const doc = ctx.message.document;
    const caption = ctx.message.caption ?? "";
    const wantsImport =
      caption.includes("/catalog_import") ||
      Boolean(ctx.message.reply_to_message?.text?.includes("/catalog_import"));

    if (!wantsImport) return;

    const fileName = doc.file_name ?? "import.json";
    const ext = fileName.toLowerCase().split(".").pop();
    if (!ext || !["json", "csv", "tsv"].includes(ext)) {
      await ctx.reply("Нужен файл .json / .csv / .tsv");
      return;
    }

    try {
      const file = await ctx.getFile();
      if (!file.file_path) {
        await ctx.reply("Не удалось получить файл из Telegram");
        return;
      }
      const url = `https://api.telegram.org/file/bot${env.BOT_TOKEN}/${file.file_path}`;
      const res = await fetch(url);
      if (!res.ok) {
        await ctx.reply(`Ошибка скачивания файла: HTTP ${res.status}`);
        return;
      }
      const text = await res.text();
      const report = importCatalogFromText(
        text,
        ext as "json" | "csv" | "tsv",
      );

      await ctx.reply(
        formatImportReportTelegram(report, env.DEFAULT_CURRENCY),
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await ctx.reply(`Не удалось импортировать: ${message}`);
    }
  });
}
