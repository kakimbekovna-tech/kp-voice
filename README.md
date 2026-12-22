# КП-Голосом (`@kp_voice_bot`)

Telegram-бот: голос/текст → Whisper → LLM → каталог SQLite → расчёт в **₸** → текст КП + PDF (кириллица и `₸`) → правки и `/undo`.

## Локальный запуск

```bash
cp .env.example .env
# заполните BOT_TOKEN и OPENAI_API_KEY

npm install
npm run dev
```

## Docker 24/7 (VPS)

```bash
mkdir -p data backups
cp .env.example .env   # заполните токены; пути Docker уже в примере

docker compose up -d --build
docker compose ps
docker compose logs -f --tail=100
```

- `restart: unless-stopped` — автоподъём после ребута/падения  
- том `./data` — SQLite (каталог, история версий, черновики)  
- том `./backups` — бэкапы  
- логи Docker: `max-size: 10m`, `max-file: 3`  
- шрифт PDF: `PDF_FONT_PATH=/app/assets/fonts/DejaVuSans.ttf`

### Бэкап SQLite

```bash
chmod +x scripts/backup_sqlite.sh
PROJECT_DIR=/opt/kp-voice-bot ./scripts/backup_sqlite.sh
```

Cron (ежедневно 03:30):

```bash
30 3 * * * PROJECT_DIR=/opt/kp-voice-bot /opt/kp-voice-bot/scripts/backup_sqlite.sh >> /opt/kp-voice-bot/logs/backup.log 2>&1
```

### Восстановление

```bash
docker compose stop kp-voice-bot
gunzip -c backups/kp_voice_YYYYMMDD_HHMMSS.sqlite.gz > data/kp_voice.sqlite
docker compose start kp-voice-bot
```

## Команды бота

| Команда | Действие |
|---------|----------|
| `/catalog` | Прайс в ₸ (база + эффективная с наценкой) |
| `/price_set` | Обновить базовую цену |
| `/catalog_import` | Инструкция + приём CSV/JSON |
| `/undo` | Откат последней правки |
| `/new` | Новое КП |

### Импорт прайса (CSV / JSON)

Пришлите файл с подписью `/catalog_import` (или ответом на инструкцию).

- **CSV** UTF-8: `key,title,base_price_kzt,markup_pct,unit,aliases,is_active`  
  `aliases` через `|`, разделитель `,` или `;`  
- **JSON**: `{ "mode": "upsert", "items": [ { "key", "title", "basePriceKzt", "markupPct", "unit", "aliases", "isActive" } ] }`  
- Upsert по `key` → колонка `code` в SQLite  
- Эффективная цена: `round(base * (1 + markup_pct/100))` ₸  
- Примеры: `data/examples/catalog_import.csv`, `data/examples/catalog_import.json`

## Доступ и надёжность

- `ALLOWED_TELEGRAM_IDS` — whitelist (пусто = открыт всем; на VPS задайте id)  
- `RATE_LIMIT_PER_MINUTE` — лимит запросов на пользователя (по умолчанию 30)  
- Активное КП хранится в SQLite (`user_active_sessions`) — переживает рестарт  
- Текст КП сверяется с серверным итогом; при расхождении — шаблон без LLM  

## Структура

- `src/db/` — SQLite + seed  
- `src/services/` — Whisper, LLM, pricing, PDF, history  
- `src/middleware/` — whitelist и rate limit  
- `assets/fonts/DejaVuSans.ttf` — кириллица и ₸ в PDF  
- `docs/MVP_REPORT.md` — отчёт о реализации MVP  
