/* global globalThis, chrome, STRAT_CONFIG, STRAT_OPTIMIZER */
(function initStratTraderContent() {
  "use strict";

  if (document.getElementById("st-toggle-btn")) return;

  const CFG = globalThis.STRAT_CONFIG;
  const OPT = globalThis.STRAT_OPTIMIZER;

  const state = {
    open: false,
    tab: "routes", // routes | inventory | current | settings
    loading: false,
    error: "",
    lastUpdated: null,
    cacheTs: 0,
    settings: { ...CFG.DEFAULT_SETTINGS },
    data: {
      overview: null,
      inventory: [],
      speed: null,
      caravan: null,
      chartered: null,
      snapshot: null,
      townPricesById: new Map(),
      townMap: new Map()
    },
    computed: {
      routes: [],
      inventoryAdvice: [],
      currentRoutes: []
    }
  };

  function fmtGold(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return "0g";
    return `${n.toFixed(Math.abs(n) >= 100 ? 0 : 1)}g`;
  }

  function fmtHours(h) {
    if (!Number.isFinite(h) || h <= 0) return "—";
    if (h < 1) return `${Math.round(h * 60)}м`;
    return `${h.toFixed(1)}ч`;
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function getAccessToken() {
    const raw = window.localStorage.getItem(CFG.AUTH_STORAGE_KEY);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      return parsed?.access_token || parsed?.currentSession?.access_token || null;
    } catch {
      return null;
    }
  }

  async function callRpc(name, body = {}) {
    const token = getAccessToken();
    if (!token) {
      throw new Error("Не найден токен сессии Supabase. Убедитесь, что вы вошли в аккаунт на stratlords.online.");
    }
    const res = await fetch(`${CFG.SUPABASE_URL}/rest/v1/rpc/${name}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: CFG.SUPABASE_ANON_KEY,
        Authorization: `Bearer ${token}`,
        "content-profile": "public"
      },
      body: JSON.stringify(body)
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      throw new Error(`RPC ${name} вернул HTTP ${res.status}${txt ? `: ${txt.slice(0, 120)}` : ""}`);
    }
    return res.json();
  }

  async function fetchTownPricesInBatches(towns) {
    const map = new Map();
    for (let i = 0; i < towns.length; i += CFG.BATCH_SIZE) {
      const batch = towns.slice(i, i + CFG.BATCH_SIZE);
      const results = await Promise.all(
        batch.map((t) =>
          callRpc("get_trade_town_prices", { p_node_id: t.id })
            .then((rows) => ({ id: t.id, rows }))
            .catch(() => ({ id: t.id, rows: null }))
        )
      );
      for (const r of results) {
        if (Array.isArray(r.rows)) map.set(r.id, r.rows);
      }
    }
    return map;
  }

  function loadSettings() {
    if (!chrome?.storage?.local) return;
    chrome.storage.local.get(["stratTraderSettings"], (res) => {
      if (res && res.stratTraderSettings) {
        state.settings = { ...CFG.DEFAULT_SETTINGS, ...res.stratTraderSettings };
        if (state.data.overview) recompute();
        render();
      }
    });
  }

  function saveSettings() {
    if (!chrome?.storage?.local) return;
    chrome.storage.local.set({ stratTraderSettings: state.settings });
  }

  function getCurrentTownId() {
    return state.data.chartered?.main_party?.town_id || null;
  }

  function getCurrentTownName() {
    return state.data.chartered?.main_party?.town_name || "—";
  }

  function getEffectiveBudget() {
    const override = Number(state.settings.overrideBudget);
    if (state.settings.overrideBudget !== "" && Number.isFinite(override) && override > 0) {
      return override;
    }
    return Number(state.data.caravan?.carried_gold ?? state.data.chartered?.carried_gold ?? 0);
  }

  function getSpeedMultiplier() {
    return Number(state.data.speed?.group_effective_speed ?? 1);
  }

  function recompute() {
    const { overview, inventory, snapshot, townPricesById } = state.data;
    if (!overview) return;

    const townMap = OPT.buildTownMap(overview.towns, snapshot?.nodes || []);
    state.data.townMap = townMap;

    const currentTownId = getCurrentTownId();
    const budget = getEffectiveBudget();
    const speedMultiplier = getSpeedMultiplier();

    state.computed.routes = OPT.computeRoutes({
      townMap,
      townPricesById,
      budget,
      speedMultiplier,
      currentTownId,
      settings: { ...state.settings, onlyFromCurrentTown: false }
    });

    state.computed.currentRoutes = currentTownId
      ? OPT.computeRoutes({
          townMap,
          townPricesById,
          budget,
          speedMultiplier,
          currentTownId,
          settings: { ...state.settings, onlyFromCurrentTown: true }
        })
      : [];

    state.computed.inventoryAdvice = OPT.analyzeInventory(
      inventory,
      townMap,
      townPricesById,
      currentTownId,
      speedMultiplier
    );
  }

  async function refreshMarket(force = false) {
    if (state.loading) return;
    if (!force && state.data.overview && Date.now() - state.cacheTs < CFG.CACHE_TTL_MS) {
      recompute();
      render();
      return;
    }

    state.loading = true;
    state.error = "";
    render();

    try {
      const [overview, caravan, chartered, snapshot] = await Promise.all([
        callRpc("get_trade_market_overview", {}),
        callRpc("get_my_caravan_state", {}),
        callRpc("get_my_chartered_caravan_state_v173", {}),
        callRpc("get_player_campaign_snapshot_v2", { p_node_hashes: [] }).catch(() => null)
      ]);

      const armyId = chartered?.main_party?.id || null;
      const [inventory, speed, townPricesById] = await Promise.all([
        armyId
          ? callRpc("get_army_inventory", { p_army_id: armyId }).catch(() => [])
          : Promise.resolve([]),
        armyId
          ? callRpc("get_army_speed_state", { p_army_id: armyId }).catch(() => null)
          : Promise.resolve(null),
        fetchTownPricesInBatches(overview?.towns || [])
      ]);

      state.data = {
        overview,
        inventory: Array.isArray(inventory) ? inventory : [],
        speed,
        caravan,
        chartered,
        snapshot,
        townPricesById,
        townMap: new Map()
      };
      state.cacheTs = Date.now();
      state.lastUpdated = new Date();
      recompute();
    } catch (err) {
      state.error = err?.message || String(err);
    } finally {
      state.loading = false;
      render();
    }
  }

  /**
   * Co-Pilot helper: pre-fills the "Export quantity to buy" spinbutton on /app/trade
   * without ever clicking Buy.
   */
  function prefillBuyQuantity(qty) {
    const input =
      document.querySelector('input[aria-label="Export quantity to buy"]') ||
      document.querySelector('input[type="number"]');
    if (!input) {
      state.error = "Поле 'Export quantity to buy' не найдено. Откройте вкладку Market (/app/trade) и выберите экспортный товар.";
      render();
      return;
    }
    const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
    if (nativeSetter) {
      nativeSetter.call(input, String(qty));
    } else {
      input.value = String(qty);
    }
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    input.focus();
  }

  // ---- UI Creation ----
  const toggleBtn = document.createElement("button");
  toggleBtn.id = "st-toggle-btn";
  toggleBtn.type = "button";
  toggleBtn.innerHTML = `<span class="st-dot"></span><span>StratTrader</span>`;
  toggleBtn.addEventListener("click", () => {
    state.open = !state.open;
    if (state.open && !state.data.overview) {
      refreshMarket(false);
    }
    render();
  });

  const drawer = document.createElement("aside");
  drawer.id = "st-drawer";
  drawer.className = "st-hidden";

  document.body.appendChild(toggleBtn);
  document.body.appendChild(drawer);

  function renderRouteCard(r, allowPrefill) {
    const badges = [];
    if (r.isFromCurrent) badges.push(`<span class="st-badge st-badge-here">ИЗ ТЕКУЩЕГО</span>`);
    if (r.demandedHere) badges.push(`<span class="st-badge st-badge-demand">DEMAND</span>`);
    if (r.surchargePct >= 8) {
      badges.push(`<span class="st-badge st-badge-warn">Stock ≈ +${r.surchargePct.toFixed(0)}%</span>`);
    }
    if (r.toDemandPct < 30) {
      badges.push(`<span class="st-badge st-badge-danger">Спрос ${r.toDemandPct}%</span>`);
    } else {
      badges.push(`<span class="st-badge">Спрос ${r.toDemandPct}%</span>`);
    }
    if (r.fromTax > 4 || r.toTax > 4) {
      badges.push(`<span class="st-badge st-badge-warn">Налог ${r.fromTax}%/${r.toTax}%</span>`);
    }

    const prefillBtn =
      allowPrefill && r.isFromCurrent
        ? `<button class="st-btn st-btn-xs" data-prefill="${r.qty}">Подставить ×${r.qty}</button>`
        : "";

    return `
      <div class="st-card ${r.isFromCurrent ? "st-card-current" : ""}">
        <div class="st-row">
          <div class="st-route-title">${escapeHtml(r.fromName)} → ${escapeHtml(r.toName)}</div>
          <div class="st-profit">${fmtGold(r.goldPerHour)}/ч</div>
        </div>
        <div class="st-row">
          <span class="st-good-name">${escapeHtml(r.goodName)} ×${r.qty}</span>
          <span class="st-profit">+${fmtGold(r.totalProfit)} <span class="st-muted">(${r.roiPct.toFixed(1)}%)</span></span>
        </div>
        <div class="st-muted">
          Покупка ≈ ${fmtGold(r.buyUnitEst)} (база ${fmtGold(r.baseExportPrice)}) · Продажа ${fmtGold(r.sellUnit)} · Путь ~${fmtHours(r.travelHours)}
        </div>
        <div class="st-badges">${badges.join("")}</div>
        <div class="st-row">
          <span class="st-muted">Закупка: ${fmtGold(r.totalCost)} · В наличии: ${r.stock}</span>
          <div style="display:flex;gap:4px;">
            ${prefillBtn}
            <a class="st-btn st-btn-xs st-link" href="/app/play?selectedNode=${encodeURIComponent(r.toId)}">Карта ↗</a>
          </div>
        </div>
      </div>
    `;
  }

  function renderInventoryTab() {
    if (!state.computed.inventoryAdvice.length) {
      return `<div class="st-empty">Инвентарь пуст или данные ещё не загружены.</div>`;
    }
    return state.computed.inventoryAdvice
      .map((item) => {
        const rows = item.topDestinations
          .map((d) => {
            const delta = d.vsHereTotal;
            const deltaCls = delta >= 0 ? "st-profit" : "st-loss";
            const demandBadge = d.demandedHere
              ? ` <span class="st-badge st-badge-demand">DEMAND</span>`
              : "";
            const siegeBadge = d.underSiege
              ? ` <span class="st-badge st-badge-danger">ОСАДА</span>`
              : "";
            return `
              <tr>
                <td>
                  <a class="st-link" href="/app/play?selectedNode=${encodeURIComponent(d.townId)}">${escapeHtml(d.townName)}</a>${d.isCurrent ? " (здесь)" : ""}${demandBadge}${siegeBadge}
                </td>
                <td style="text-align:right;font-weight:700;">${fmtGold(d.sellUnit)}</td>
                <td style="text-align:right;" class="${deltaCls}">${d.isCurrent ? "—" : (delta >= 0 ? "+" : "") + fmtGold(delta)}</td>
                <td style="text-align:right;" class="st-muted">${d.demandPct}%</td>
              </tr>
            `;
          })
          .join("");

        return `
          <div class="st-card">
            <div class="st-row">
              <div class="st-route-title">${escapeHtml(item.goodName)} ×${item.quantity}</div>
              <span class="st-muted">${item.isLocalExport ? "Местный экспорт (здесь не купят)" : `Здесь: ${fmtGold(item.sellHereUnit)}`}</span>
            </div>
            <table class="st-mini-table">
              <tbody>${rows || `<tr><td class="st-muted">Нет подходящих городов со спросом.</td></tr>`}</tbody>
            </table>
          </div>
        `;
      })
      .join("");
  }

  function renderSettingsTab() {
    const s = state.settings;
    return `
      <div class="st-card">
        <div class="st-field">
          <label for="st-sort">Сортировка маршрутов</label>
          <select id="st-sort">
            <option value="goldPerHour" ${s.sortBy === "goldPerHour" ? "selected" : ""}>Прибыль в час (gold/hour)</option>
            <option value="totalProfit" ${s.sortBy === "totalProfit" ? "selected" : ""}>Максимальная прибыль за рейс</option>
            <option value="roiPct" ${s.sortBy === "roiPct" ? "selected" : ""}>ROI %</option>
          </select>
        </div>
        <div class="st-field">
          <label for="st-budget">Тестовый бюджет (пусто = текущее золото)</label>
          <input id="st-budget" type="number" min="0" step="50" placeholder="${Math.round(Number(state.data.caravan?.carried_gold ?? 0))}" value="${escapeHtml(s.overrideBudget)}" />
        </div>
        <div class="st-field">
          <label for="st-min-demand">Мин. спрос города назначения (%)</label>
          <input id="st-min-demand" type="number" min="0" max="100" step="5" value="${Math.round(Number(s.minDemandRatio) * 100)}" />
        </div>
        <label class="st-checkbox">
          <input id="st-hide-sieged" type="checkbox" ${s.hideSieged ? "checked" : ""} />
          <span>Скрывать осаждённые города</span>
        </label>
        <label class="st-checkbox">
          <input id="st-use-speed" type="checkbox" ${s.useOwnSpeed ? "checked" : ""} />
          <span>Учитывать скорость моего отряда (${Math.round(getSpeedMultiplier() * 100)}%)</span>
        </label>
      </div>
      <div class="st-card">
        <div class="st-muted">
          <strong>Примечание по безопасности:</strong> StratTrader работает строго в режиме <em>read-only</em> (никаких авто-покупок/авто-перемещений). Stock surcharge при покупке рассчитывается консервативной аппроксимацией — перед сделкой всегда сверяйте точную цену в панели <em>Market</em>.
        </div>
      </div>
    `;
  }

  function renderBody() {
    if (state.error) {
      return `<div class="st-error">${escapeHtml(state.error)}</div>` + (state.data.overview ? renderActiveTabContent() : "");
    }
    if (state.loading && !state.data.overview) {
      return `<div class="st-empty">Сканирование 22 городов и цен рынка…</div>`;
    }
    if (!state.data.overview) {
      return `<div class="st-empty">Нажмите «Обновить», чтобы загрузить цены всех 22 городов и рассчитать маршруты.</div>`;
    }
    return renderActiveTabContent();
  }

  function renderActiveTabContent() {
    if (state.tab === "inventory") return renderInventoryTab();
    if (state.tab === "settings") return renderSettingsTab();

    const list = state.tab === "current" ? state.computed.currentRoutes : state.computed.routes;
    if (!list.length) {
      return state.tab === "current"
        ? `<div class="st-empty">Из города <strong>${escapeHtml(getCurrentTownName())}</strong> нет прибыльных экспортных сделок под текущий бюджет.</div>`
        : `<div class="st-empty">Под текущие фильтры и бюджет прибыльных маршрутов не найдено.</div>`;
    }
    return list.slice(0, 15).map((r) => renderRouteCard(r, true)).join("");
  }

  function render() {
    drawer.classList.toggle("st-hidden", !state.open);
    if (!state.open) return;

    const gold = Number(state.data.caravan?.carried_gold ?? state.data.chartered?.carried_gold ?? 0);
    const budget = getEffectiveBudget();
    const speedPct = Math.round(getSpeedMultiplier() * 100);
    const townName = getCurrentTownName();
    const updatedStr = state.lastUpdated
      ? state.lastUpdated.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })
      : "—";

    drawer.innerHTML = `
      <div class="st-header">
        <div class="st-title-wrap">
          <div class="st-title">StratTrader Co-Pilot</div>
          <div class="st-subtitle">Read-only · Обновлено: ${updatedStr}</div>
        </div>
        <div class="st-header-actions">
          <button id="st-refresh-btn" class="st-btn st-btn-primary" ${state.loading ? "disabled" : ""}>
            ${state.loading ? "…" : "Обновить"}
          </button>
          <button id="st-close-btn" class="st-btn">✕</button>
        </div>
      </div>
      <div class="st-stats-bar">
        <div class="st-stat">
          <span class="st-stat-label">Город</span>
          <span class="st-stat-val">${escapeHtml(townName)}</span>
        </div>
        <div class="st-stat">
          <span class="st-stat-label">Бюджет / Золото</span>
          <span class="st-stat-val">${fmtGold(budget)}${budget !== gold ? "*" : ""}</span>
        </div>
        <div class="st-stat">
          <span class="st-stat-label">Скорость</span>
          <span class="st-stat-val">${speedPct}%</span>
        </div>
      </div>
      <div class="st-tabs">
        <button class="st-tab ${state.tab === "routes" ? "st-active" : ""}" data-tab="routes">Топ маршруты</button>
        <button class="st-tab ${state.tab === "current" ? "st-active" : ""}" data-tab="current">Из города</button>
        <button class="st-tab ${state.tab === "inventory" ? "st-active" : ""}" data-tab="inventory">Трюм (${state.computed.inventoryAdvice.length})</button>
        <button class="st-tab ${state.tab === "settings" ? "st-active" : ""}" data-tab="settings">⚙</button>
      </div>
      <div class="st-body">${renderBody()}</div>
      <div class="st-footer">
        <span>22 города · ${state.computed.routes.length} сделок</span>
        <a class="st-link" href="/app/trade">Открыть Market</a>
      </div>
    `;

    drawer.querySelector("#st-refresh-btn")?.addEventListener("click", () => refreshMarket(true));
    drawer.querySelector("#st-close-btn")?.addEventListener("click", () => {
      state.open = false;
      render();
    });

    drawer.querySelectorAll(".st-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.tab = btn.dataset.tab;
        render();
      });
    });

    drawer.querySelectorAll("[data-prefill]").forEach((btn) => {
      btn.addEventListener("click", () => prefillBuyQuantity(btn.dataset.prefill));
    });

    const sortEl = drawer.querySelector("#st-sort");
    if (sortEl) {
      sortEl.addEventListener("change", (e) => {
        state.settings.sortBy = e.target.value;
        saveSettings();
        recompute();
        render();
      });
    }

    const budgetEl = drawer.querySelector("#st-budget");
    if (budgetEl) {
      budgetEl.addEventListener("change", (e) => {
        state.settings.overrideBudget = e.target.value.trim();
        saveSettings();
        recompute();
        render();
      });
    }

    const demandEl = drawer.querySelector("#st-min-demand");
    if (demandEl) {
      demandEl.addEventListener("change", (e) => {
        const pct = Math.max(0, Math.min(100, Number(e.target.value) || 0));
        state.settings.minDemandRatio = pct / 100;
        saveSettings();
        recompute();
        render();
      });
    }

    const siegeEl = drawer.querySelector("#st-hide-sieged");
    if (siegeEl) {
      siegeEl.addEventListener("change", (e) => {
        state.settings.hideSieged = e.target.checked;
        saveSettings();
        recompute();
        render();
      });
    }

    const speedEl = drawer.querySelector("#st-use-speed");
    if (speedEl) {
      speedEl.addEventListener("change", (e) => {
        state.settings.useOwnSpeed = e.target.checked;
        saveSettings();
        recompute();
        render();
      });
    }
  }

  loadSettings();
})();
