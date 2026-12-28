# StratTrader — Расширение для Opera GX (StratLords Market Analyzer)

Лёгкое Manifest V3 расширение (режим **read-only Co-Pilot**) для анализа рынка [stratlords.online](https://stratlords.online/app/trade):

- **Топ маршруты** по всем 22 городам с сортировкой по **прибыли в час (`gold/hour`)**, общей прибыли или ROI %.
- **Из города** — лучшие экспортные сделки прямо из вашей текущей локации + кнопка **«Подставить ×N»** для быстрого заполнения поля `Export quantity to buy` (без авто-покупки).
- **Трюм** — куда выгоднее всего отвезти уже купленные товары (учёт `DEMAND`, остатка спроса и разницы к продаже на месте).
- **Учёт скорости и рисков** — масштаб времени пути от вашей `group_effective_speed`, фильтр осаждённых городов (`under_siege`), отображение налогов (`purchase_tax_percent`) и тестовый бюджет.

> **Важно:** расширение **не делает** мутирующих запросов (покупка, продажа, перемещение) и не хранит/не отправляет ваш токен никуда, кроме read-only RPC самого `stratlords.online` (Supabase).

## Установка в Opera GX

1. Откройте `opera://extensions` в Opera GX.
2. Включите **Режим разработчика** (Developer mode) в правом верхнем углу.
3. Нажмите **Загрузить распакованное расширение** (Load unpacked).
4. Выберите папку `d:\StratTrader`.
5. Перейдите на [stratlords.online/app/trade](https://stratlords.online/app/trade) и нажмите кнопку **StratTrader** в правом нижнем углу.

## Структура проекта

- `manifest.json` — Manifest V3 конфигурация.
- `src/config.js` — константы и настройки по умолчанию.
- `src/optimizer.js` — чистая математика расчёта цен, аппроксимации `Stock surcharge`, расстояний и маршрутов.
- `src/content.js` — перехват read-only сессии из `localStorage`, запросы к Supabase RPC в батчах, UI оверлея и Co-Pilot предзаполнение количества.
- `src/overlay.css` — стили панели в духе StratLords.
- `src/popup.html` / `src/popup.js` — мини-окно расширения.
