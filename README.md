# Центробежный насос — расчётник

Статический сайт для расчёта теоретических показателей центробежного насоса
(формула Эйлера, поправка Стодолы—Майзеля) и построения планов скоростей
на входе и выходе рабочего колеса.

**Ядро расчёта — Rust, скомпилированное в WebAssembly** (`pkg/pump_core.wasm`).
Фронтенд — чистые HTML/CSS/JS без фреймворков и шага сборки.

## Структура

```
index.html          страница
styles.css          стили
app.js              ввод, таблицы, SVG-чертежи треугольников
pkg/pump_core.wasm  скомпилированное ядро расчёта
pkg/wasm_b64.js     то же ядро (gzip+base64) — запасной вариант загрузки
core/               исходный код ядра (Rust, crate pump-core)
```

Загрузка ядра: сначала читается бинарный `pkg/pump_core.wasm`; если он
недоступен (например, страница открыта как `file://` или бинарный файл не
загружен в репозиторий), используется сжатая gzip+base64 копия из
`pkg/wasm_b64.js` (распаковка через `DecompressionStream`).

## Локальный запуск

WebAssembly не загружается с `file://`, нужен любой статический сервер:

```bash
python3 -m http.server 8000
# открыть http://localhost:8000
```

## Деплой на GitVerse Pages

1. Загрузите содержимое репозитория (файл `index.html` — в корне).
2. Включите Pages в настройках репозитория: автоматическая публикация
   из ветки `main` / корня.
3. Все пути в проекте относительные (`./...`) — требование GitVerse Pages
   соблюдено.

Сайт полностью статический, серверный код не требуется.

## Деплой на GitHub Pages

Settings → Pages → Source: «Deploy from a branch» → ветка `main`, папка
`/ (root)`. Сайт будет доступен по адресу
`https://<логин>.github.io/<репозиторий>/`.

## Пересборка ядра после изменения формул

```bash
rustup target add wasm32-unknown-unknown   # один раз
cd core
cargo test                                  # контрольный пример из методики
cargo build --release --target wasm32-unknown-unknown
cp target/wasm32-unknown-unknown/release/pump_core.wasm ../pkg/
# обновить gzip+base64 фолбэк (Linux; на macOS: base64 -i ... | tr -d '\n')
{ echo 'window.PUMP_WASM_B64 ='; gzip -9 -c ../pkg/pump_core.wasm | base64 -w 100 \
  | awk '{ l[NR]=$0 } END { for (i=1;i<=NR;i++) printf "\"%s\"%s\n", l[i], (i<NR?" +":";") }'; } \
  > ../pkg/wasm_b64.js
```

`cargo test` сверяет ядро с контрольным примером из методики
(D₁=88 мм, D₂=190 мм, n=3000 об/мин → Hт=54,10 м, Qк=63,78 м³/ч и т. д.).
