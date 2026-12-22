# Отчёт о реализации работающего MVP  
## Telegram-бот «КП-Голосом» (`@kp_voice_bot`)

**Дата:** 9 декабря 2026  
**Статус:** MVP готов к пилотной эксплуатации  
**Стек:** Node.js 22+, TypeScript (strict), grammY, OpenAI Whisper + LLM, SQLite (`node:sqlite`), pdf-lib + DejaVu Sans

---

## 1. Цель MVP

Дать B2B-менеджеру / байеру / подрядчику возможность за минуты получить **черновик коммерческого предложения в тенге (₸)** из голосовой или текстовой заметки:

1. Распознать речь.
2. Сопоставить позиции с каталогом.
3. Посчитать суммы **на сервере** (не доверяя арифметике LLM).
4. Отдать готовый текст КП + PDF.
5. Править голосом и откатывать последнюю правку (`/undo`).

---

## 2. Что реализовано

### 2.1. Основной конвейер

```
голос / текст
  → лимит длительности голоса
  → скачивание .oga/.ogg (getFile) + cleanup во finally
  → Whisper (ru + терминологический prompt)
  → LLM-извлечение структуры (JSON + zod + нормализация полей)
  → матчинг каталога SQLite
  → серверный расчёт в ₸ (pricingEngine)
  → форматирование текста КП (LLM + детерминированный fallback)
  → сохранение черновика + стек версий
  → текст в Telegram + PDF (авто или по кнопке)
  → правки голосом / /undo
```

### 2.2. Функциональные блоки

| Блок | Реализация | Назначение |
|------|------------|------------|
| Голос | `telegramAudio`, `transcriber`, `voiceHandler` | Скачивание, Whisper, лимит сек., очистка temp |
| Текст | `message:text` в `voiceHandler` | Тот же пайплайн без Whisper |
| Извлечение | `extractor` | Structured JSON, устойчивость к «кривым» полям LLM |
| Каталог | SQLite `products_tariffs`, `catalogService`, `catalogHandler` | Прайс, aliases, `/catalog`, `/price_set`, import/seed |
| Расчёт | `pricingEngine` | Единственный источник истины по суммам в ₸ |
| Правки | `patchParser`, `applyVoiceOperations`, `patchPipeline` | qty/price/add/remove/discount/meta без пересчёта в LLM |
| История | `proposalHistory` + `sqliteProposalStore` | Стек версий, `/undo`, пересборка PDF |
| PDF | `pdfGenerator` + `DejaVuSans.ttf` | Кириллица и символ ₸ |
| Доставка | `telegramSend` | HTML → fallback plain, split >4096 |
| 24/7 | `Dockerfile`, `docker-compose.yml`, `backup_sqlite.sh` | restart, volumes, log rotate, бэкап SQLite |

### 2.3. Команды и кнопки бота

**Команды:** `/start`, `/help`, `/new`, `/undo`, `/catalog`, `/price_get`, `/price_set`, `/catalog_import`, `/catalog_seed`

**Inline после КП:** Правка голосом · Откат · Новое КП · Копировать · Скачать PDF

---

## 3. Архитектура проекта

```text
src/
├── index.ts                 # запуск, seed, graceful shutdown
├── config/env.ts            # zod-валидация окружения
├── config/tariffs.ts        # статический fallback-каталог для промптов
├── db/                      # schema, SQLite, seed
├── handlers/                # voice + catalog
├── services/                # пайплайн, Whisper, LLM, pricing, PDF, history, patch
├── types/                   # proposal + patch
└── utils/telegramSend.ts    # безопасная отправка

assets/fonts/DejaVuSans.ttf
data/seed-catalog.json
scripts/                     # backup, smoke-*, audit-mvp
Dockerfile / docker-compose.yml
```

**Принцип надёжности цифр:** LLM только извлекает структуру и оформляет текст; `quantity × price`, скидки и `totalKzt` считает TypeScript.

---

## 4. Данные и персистентность

| Хранилище | Содержимое |
|-----------|------------|
| `products_tariffs` | Товары/тарифы, цены в ₸, aliases, наценка |
| `price_rules` | Заготовка под правила (в MVP runtime не читается) |
| `proposals` | Сохранённые черновики КП |
| `proposal_version_history` | Стек версий для `/undo` |
| In-memory `Map` | Активная сессия пользователя (текущее КП для правок) |

WAL-режим SQLite, том `./data` в Docker, бэкап через `scripts/backup_sqlite.sh`.

---

## 5. Переменные окружения (MVP)

Обязательные: `BOT_TOKEN`, `OPENAI_API_KEY`

Основные: `LLM_MODEL`, `WHISPER_MODEL`, `DEFAULT_CURRENCY=₸`, `DB_PATH`, `PDF_FONT_PATH`, `PDF_AUTO_SEND`, `MAX_VOICE_SECONDS`, таймауты OpenAI/Telegram.

Шаблон: `.env.example`.

---

## 6. Проверки готовности (факт)

Выполнено 9.12.2026 на рабочей копии проекта:

| Проверка | Результат |
|----------|-----------|
| `npm run typecheck` | OK |
| `npm run build` | OK (`dist/` собран) |
| Smoke каталог + PDF | OK: итого 175 000 ₸, PDF ~13 KB |
| Smoke голосовых правок | OK: 180 000 → 135 000 ₸ |
| Smoke `/undo` | OK: откат v2→v1; повторный undo → `NO_PREVIOUS_VERSION` |
| Аудит `scripts/audit-mvp.ts` | 16 checks, **0 hard fails** |
| `docker compose config` | OK |
| Шрифт DejaVu Sans | OK (~757 KB) |

Пример серверного расчёта из аудита:

- монтаж 2 × 40 000 (каталог) = 80 000 ₸  
- консультация 4 × 25 000, скидка 5% (голос) = 95 000 ₸  
- **итого = 175 000 ₸**

---

## 7. Как запустить

### Локально

```bash
cp .env.example .env   # заполнить BOT_TOKEN и OPENAI_API_KEY
npm install
npm run dev
```

### Docker (VPS 24/7)

```bash
mkdir -p data backups
cp .env.example .env   # токены + пути контейнера из примера
docker compose up -d --build
docker compose logs -f --tail=100
```

Подробности бэкапа/восстановления — в `README.md`.

---

## 8. Сценарий пилота (для менеджера)

1. `/start` → отправить голос или текст: клиент, задача, позиции.  
2. Получить текст КП + PDF в ₸.  
3. При необходимости: «убери монтаж», «консультацию 6 часов», «скидка 10%».  
4. `/undo` — откат последней правки.  
5. `/new` — новое КП с нуля.  
6. `/catalog` / `/price_set` — прайс.

---

## 9. Закрытые риски (после hardening)

1. **Сессия в SQLite** (`user_active_sessions`) — правки и `/undo` переживают рестарт Docker.  
2. **Whitelist + rate limit** — `ALLOWED_TELEGRAM_IDS`, `RATE_LIMIT_PER_MINUTE` (по умолчанию 30/мин).  
3. **Промпты Whisper/extractor** читают актуальный каталог из SQLite (fallback — `tariffs.ts`).  
4. **Пост-проверка текста КП** — если LLM исказил итог/строки, отдаётся детерминированный шаблон.  
5. **`price_rules`** — активные `markup_pct` по категории учитываются в серверном расчёте.

Оставшееся на следующий этап (не блокер): live E2E-мониторинг, UI админки прайса, PostgreSQL при росте нагрузки.

---

## 10. Итог

MVP **«КП-Голосом»** реализован end-to-end, усилен для 24/7 и подтверждён сборкой / smoke / аудитом:

- голос/текст → распознавание → каталог → **серверный расчёт в ₸** → текст + PDF;  
- правки голосом и `/undo` с персистентной сессией;  
- доступ по whitelist и лимит запросов;  
- управление прайсом;  
- упаковка под 24/7 (Docker + бэкап SQLite).

**Рекомендация:** на VPS задать `ALLOWED_TELEGRAM_IDS` и запустить пилот с 1–3 менеджерами.
