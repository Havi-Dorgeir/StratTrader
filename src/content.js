/* global globalThis, chrome, STRAT_CONFIG, STRAT_OPTIMIZER */
(function initStratTraderContent() {
  "use strict";

  if (document.getElementById("st-toggle-btn")) return;

  const CFG = globalThis.STRAT_CONFIG;
  const OPT = globalThis.STRAT_OPTIMIZER;

  const state = {
    open: false,
    tab: "routes", // routes | chains | local | inventory | settings
    loading: false,
    error: "",
    notice: "",
    isGuest: false,
    lastUpdated: null,
    cacheTs: 0,
    refCacheTs: 0,
    settings: { ...CFG.DEFAULT_SETTINGS },
    data: {
      reference: null,
      overview: null,
      inventory: [],
      speed: null,
      caravan: null,
      chartered: null,
      snapshot: null,
      relations: null,
      townPricesById: new Map(),
      townMap: new Map(),
      goodById: new Map(),
      stanceByFaction: new Map(),
      dangerByNode: new Map(),
      distEngine: null
    },
    computed: {
      routes: [],
      chains: [],
      currentRoutes: [],
      villageRoutes: [],
      inventoryAdvice: []
    }
  };

  function isAppRoute() {
    return window.location.pathname.startsWith("/app");
  }

  function fmtGold(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return "0g";
    const abs = Math.abs(n);
    if (abs >= 1000) return `${Math.round(n).toLocaleString("ru-RU")}g`;
    if (abs >= 100) return `${n.toFixed(1)}g`;
    return `${n.toFixed(2)}g`;
  }

  function fmtHours(h) {
    if (!Number.isFinite(h) || h <= 0) return "0м";
    if (h < 1) return `${Math.max(1, Math.round(h * 60))}м`;
    const hrs = Math.floor(h);
    const mins = Math.round((h - hrs) * 60);
    return mins > 0 ? `${hrs}ч ${mins}м` : `${hrs}ч`;
  }

  function fmtCountdown(isoStr) {
    if (!isoStr) return "—";
    const ms = Date.parse(isoStr) - Date.now();
    if (!Number.isFinite(ms) || ms <= 0) return "обновление…";
    const totalMin = Math.floor(ms / 60000);
    const d = Math.floor(totalMin / 1440);
    const h = Math.floor((totalMin % 1440) / 60);
    const m = totalMin % 60;
    return d > 0 ? `${d}д ${h}ч` : `${h}ч ${m}м`;
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /**
   * Locate Supabase session JWT in localStorage (supports exact key + fallback `sb-*-auth-token`).
   */
  function getAccessToken() {
    try {
      let raw = window.localStorage.getItem(CFG.AUTH_STORAGE_KEY);
      if (!raw) {
        const dynKey = Object.keys(window.localStorage).find((k) => /^sb-.*-auth-token$/.test(k));
        if (dynKey) raw = window.localStorage.getItem(dynKey);
      }
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed?.access_token || parsed?.currentSession?.access_token || parsed?.session?.access_token || null;
    } catch {
      return null;
    }
  }

  async function callRpc(name, body = {}, allowAnonFallback = false) {
    const userToken = getAccessToken();
    const bearer = userToken || (allowAnonFallback ? CFG.SUPABASE_ANON_KEY : null);
    if (!bearer) {
      throw new Error("AUTH_MISSING");
    }
    const res = await fetch(`${CFG.SUPABASE_URL}/rest/v1/rpc/${name}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: CFG.SUPABASE_ANON_KEY,
        Authorization: `Bearer ${bearer}`,
        "content-profile": "public"
      },
      body: JSON.stringify(body)
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      throw new Error(`RPC ${name} HTTP ${res.status}${txt ? `: ${txt.slice(0, 120)}` : ""}`);
    }
    return res.json();
  }

  async function fetchPublicReference() {
    if (state.data.reference && Date.now() - state.refCacheTs < CFG.REF_CACHE_TTL_MS) {
      return state.data.reference;
    }
    try {
      const res = await fetch("/api/public-reference", { credentials: "same-origin" });
      if (!res.ok) return state.data.reference;
      const json = await res.json();
      state.refCacheTs = Date.now();
      return json;
    } catch {
      return state.data.reference;
    }
  }

  async function fetchTownPricesInBatches(towns, allowAnon) {
    const map = new Map();
    for (let i = 0; i < towns.length; i += CFG.BATCH_SIZE) {
      const batch = towns.slice(i, i + CFG.BATCH_SIZE);
      const results = await Promise.all(
        batch.map((t) =>
          callRpc("get_trade_town_prices", { p_node_id: t.id }, allowAnon)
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

  function getMyArmy() {
    const snap = state.data.snapshot;
    if (!snap?.viewer?.army_id || !Array.isArray(snap.armies)) return null;
    const own = snap.armies.find((a) => a.id === snap.viewer.army_id) || null;
    if (own?.attached_to_army_id) {
      return snap.armies.find((a) => a.id === own.attached_to_army_id) || own;
    }
    return own;
  }

  function getCurrentNodeId() {
    const army = getMyArmy();
    if (army?.current_node_id) return army.current_node_id;
    return state.data.chartered?.main_party?.town_id || null;
  }

  function getLocationLabel() {
    if (state.isGuest) return "Гость";
    const army = getMyArmy();
    const nodes = state.data.snapshot?.nodes || [];
    if (army?.current_node_id) {
      const node = nodes.find((n) => n.id === army.current_node_id);
      if (node) return node.name;
    }
    if (army?.current_road_id || army?.status === "moving") {
      const destId = army.route_destination_id || army.to_node_id;
      const dest = nodes.find((n) => n.id === destId);
      return dest ? `→ ${dest.name}` : "В пути";
    }
    return state.data.chartered?.main_party?.town_name || "—";
  }

  function getLiveGold() {
    const viewer = state.data.snapshot?.viewer;
    if (viewer && Number.isFinite(Number(viewer.carried_gold))) {
      return Number(viewer.carried_gold);
    }
    return Number(state.data.caravan?.carried_gold ?? state.data.chartered?.carried_gold ?? 0);
  }

  function getEffectiveBudget() {
    const override = Number(state.settings.overrideBudget);
    if (state.settings.overrideBudget !== "" && Number.isFinite(override) && override > 0) {
      return override;
    }
    const live = getLiveGold();
    if (state.isGuest && live <= 0) return 500;
    return live;
  }

  function getSpeedMultiplier() {
    return Number(
      state.data.speed?.group_effective_speed ??
        state.data.speed?.individual_effective_speed ??
        1
    );
  }

  function recompute() {
    const { overview, inventory, snapshot, reference, relations, townPricesById } = state.data;
    if (!overview) return;

    const myFactionId = snapshot?.viewer?.faction_id || relations?.my_faction_id || null;
    const myUserId = snapshot?.viewer?.user_id || null;
    const stanceByFaction = OPT.resolveClanStances(relations, myFactionId);
    const dangerByNode = OPT.buildDangerByNode(snapshot, stanceByFaction, myUserId);

    const nodesForGraph = snapshot?.nodes?.length
      ? snapshot.nodes
      : (overview.towns || []).map((t) => ({ id: t.id, name: t.name, node_type: "town" }));

    const townMap = OPT.buildTownMap(overview.towns, snapshot?.nodes || [], stanceByFaction, dangerByNode);
    const goodById = new Map((overview.goods || []).map((g) => [g.id, g]));
    const myArmy = getMyArmy();
    const distEngine = OPT.buildDistanceEngine(nodesForGraph, reference?.roads || [], myArmy);

    state.data.townMap = townMap;
    state.data.goodById = goodById;
    state.data.stanceByFaction = stanceByFaction;
    state.data.dangerByNode = dangerByNode;
    state.data.distEngine = distEngine;

    const currentNodeId = getCurrentNodeId();
    const budget = getEffectiveBudget();
    const refSettings = reference?.settings || [];
    const dishonourPct = OPT.getDishonourSurchargePct(snapshot?.viewer?.honour ?? 0, refSettings);
    const goldPrecision2 = snapshot?.viewer ? snapshot.viewer.gold_precision === 2 : true;
    const townPricingActive =
      overview.town_price_version === 1 ||
      refSettings.some((s) => s.key === "town_price_version" && s.numeric_value === 1);

    const commonArgs = {
      townMap,
      goodById,
      townPricesById,
      distEngine,
      budget,
      speedState: state.data.speed,
      refSettings,
      dishonourPct,
      goldPrecision2,
      currentNodeId,
      townPricingActive
    };

    state.computed.routes = OPT.computeRoutes({
      ...commonArgs,
      settings: { ...state.settings, onlyFromCurrentTown: false }
    });

    state.computed.currentRoutes =
      currentNodeId && townMap.has(currentNodeId)
        ? OPT.computeRoutes({
            ...commonArgs,
            settings: { ...state.settings, onlyFromCurrentTown: true, includeApproachTime: false }
          })
        : [];

    state.computed.chains = OPT.computeChains({
      ...commonArgs,
      routes: state.computed.routes,
      settings: state.settings
    });

    state.computed.villageRoutes = OPT.computeVillageRawRoutes({
      snapshotNodes: snapshot?.nodes || [],
      goodById,
      townMap,
      townPricesById,
      distEngine,
      budget,
      speedState: state.data.speed,
      refSettings,
      dishonourPct,
      stanceByFaction,
      dangerByNode,
      currentNodeId,
      settings: state.settings
    });

    state.computed.inventoryAdvice = OPT.analyzeInventory({
      inventory,
      goodById,
      townMap,
      townPricesById,
      distEngine,
      currentNodeId,
      speedState: state.data.speed,
      goldPrecision2,
      townPricingActive
    });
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
    state.notice = "";
    render();

    try {
      const hasAuth = Boolean(getAccessToken());
      state.isGuest = !hasAuth;

      const [reference, overview, caravan, chartered, snapshot, relations] = await Promise.all([
        fetchPublicReference(),
        callRpc("get_trade_market_overview", {}, true),
        hasAuth ? callRpc("get_my_caravan_state", {}).catch(() => null) : Promise.resolve(null),
        hasAuth ? callRpc("get_my_chartered_caravan_state_v173", {}).catch(() => null) : Promise.resolve(null),
        hasAuth ? callRpc("get_player_campaign_snapshot_v2", { p_node_hashes: [] }).catch(() => null) : Promise.resolve(null),
        hasAuth ? callRpc("get_clan_relations_v1", {}).catch(() => null) : Promise.resolve(null)
      ]);

      const armyId = snapshot?.viewer?.army_id || chartered?.main_party?.id || null;
      const [inventory, speed, townPricesById] = await Promise.all([
        hasAuth && armyId
          ? callRpc("get_army_inventory", { p_army_id: armyId }).catch(() => [])
          : Promise.resolve([]),
        hasAuth && armyId
          ? callRpc("get_army_speed_state", { p_army_id: armyId }).catch(() => null)
          : Promise.resolve(null),
        fetchTownPricesInBatches(overview?.towns || [], true)
      ]);

      state.data = {
        ...state.data,
        reference,
        overview,
        inventory: Array.isArray(inventory) ? inventory : [],
        speed,
        caravan,
        chartered,
        snapshot,
        relations,
        townPricesById
      };

      if (state.isGuest) {
        state.notice = "Гостевой режим: вход не выполнен, расчёт показан для тестового бюджета 500g (можно изменить в ⚙).";
      }

      state.cacheTs = Date.now();
      state.lastUpdated = new Date();
      recompute();
    } catch (err) {
      state.error =
        err?.message === "AUTH_MISSING"
          ? "Войдите в аккаунт на stratlords.online, чтобы загрузить данные отряда и рынка."
          : err?.message || String(err);
    } finally {
      state.loading = false;
      render();
    }
  }

  // ---- Co-Pilot DOM Helpers (Safe Read/Prefill Only, Never Submits) ----
  function setReactInputValue(el, valStr) {
    const proto =
      el instanceof HTMLSelectElement
        ? window.HTMLSelectElement.prototype
        : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(el, valStr);
    else el.value = valStr;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function findPageInputs(selector) {
    return [...document.querySelectorAll(selector)].filter((el) => !el.closest("#st-drawer"));
  }

  function selectTownInTable(townName, townId) {
    if (!window.location.pathname.startsWith("/app/trade")) {
      window.location.href = `/app/trade?town=${encodeURIComponent(townId)}`;
      return;
    }
    // Language-independent match by exact option UUID value (or townName fallback)
    const selects = findPageInputs("select");
    for (const sel of selects) {
      const opt = [...sel.options].find(
        (o) =>
          o.value === townId ||
          (townName && o.textContent.trim().toLowerCase() === townName.toLowerCase())
      );
      if (opt) {
        setReactInputValue(sel, opt.value);
        return;
      }
    }
    window.location.href = `/app/trade?town=${encodeURIComponent(townId)}`;
  }

  function prefillBuyQuantity(qty, townName, townId) {
    if (window.location.pathname.startsWith("/app/trade") && townId) {
      selectTownInTable(townName, townId);
    }
    setTimeout(() => {
      const input =
        document.querySelector('.trade-local-order input[type="number"]') ||
        findPageInputs('input[type="number"]').find((el) =>
          [...(el.labels || [])].some((l) => /buy|куп/i.test(l.textContent))
        );
      if (!input) {
        state.notice = "Откройте вкладку Market (/app/trade) → По городам (By Town) на вашем текущем городе, чтобы подставить закупку.";
        render();
        return;
      }
      setReactInputValue(input, String(qty));
      input.scrollIntoView({ behavior: "smooth", block: "center" });
      input.focus();
    }, 80);
  }

  function prefillSellQuantity(goodName, qty, sellIdx = 0) {
    const saleRows = findPageInputs(".trade-sale");
    let input = null;
    const needle = String(goodName || "").toLowerCase();

    for (const row of saleRows) {
      const cand = row.querySelector('input[type="number"]');
      if (!cand) continue;
      const rowText = (row.textContent || "").toLowerCase();
      const labelText = [...(cand.labels || [])].map((l) => l.textContent.toLowerCase()).join(" ");
      if (needle && (rowText.includes(needle) || labelText.includes(needle))) {
        input = cand;
        break;
      }
    }

    // Language-independent fallback by sellable card order if UI language translated the good name
    if (!input) {
      const allSaleInputs = saleRows
        .map((r) => r.querySelector('input[type="number"]'))
        .filter(Boolean);
      if (allSaleInputs[sellIdx]) input = allSaleInputs[sellIdx];
    }

    if (!input) {
      state.notice = `Поле продажи для «${goodName}» доступно только на странице Market (/app/trade) в вашем текущем городе.`;
      render();
      return;
    }
    setReactInputValue(input, String(qty));
    input.scrollIntoView({ behavior: "smooth", block: "center" });
    input.focus();
  }

  // ---- UI Shell ----
  const toggleBtn = document.createElement("button");
  toggleBtn.id = "st-toggle-btn";
  toggleBtn.type = "button";
  toggleBtn.title = "Открыть StratTrader (Alt+T)";
  toggleBtn.innerHTML = `<span class="st-dot"></span><span>StratTrader</span><span class="st-kbd">Alt+T</span>`;
  toggleBtn.addEventListener("click", () => {
    state.open = !state.open;
    if (state.open && !state.data.overview) refreshMarket(false);
    render();
  });

  const drawer = document.createElement("aside");
  drawer.id = "st-drawer";
  drawer.className = "st-hidden";

  document.body.appendChild(toggleBtn);
  document.body.appendChild(drawer);

  window.addEventListener("keydown", (e) => {
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === "KeyT" && isAppRoute()) {
      e.preventDefault();
      state.open = !state.open;
      if (state.open && !state.data.overview) refreshMarket(false);
      render();
    }
  });

  // Watch SPA route transitions (from `/` landing page to `/app/*`)
  let lastPath = window.location.pathname;
  function syncRouteVisibility() {
    const onApp = isAppRoute();
    toggleBtn.classList.toggle("st-hidden", !onApp);
    if (!onApp && state.open) {
      state.open = false;
      drawer.classList.add("st-hidden");
    }
  }
  syncRouteVisibility();
  window.addEventListener("popstate", syncRouteVisibility);
  window.setInterval(() => {
    if (window.location.pathname !== lastPath) {
      lastPath = window.location.pathname;
      syncRouteVisibility();
    }
  }, 900);

  // ---- Render Helpers ----
  function buildRouteBadges(r) {
    const b = [];
    if (r.isFromCurrent) b.push(`<span class="st-badge st-badge-here">СТАРТ ЗДЕСЬ</span>`);
    if (r.demandedHere) b.push(`<span class="st-badge st-badge-demand">DEMAND</span>`);
    if (r.cappedByMargin) b.push(`<span class="st-badge st-badge-here" title="Ограничено точкой макс. маржинальной прибыли">Опт. объём</span>`);
    if (r.surchargePct > 0.5) b.push(`<span class="st-badge st-badge-warn">Наценка +${r.surchargePct.toFixed(1)}%</span>`);
    if (r.toDiscountPct > 0.5) {
      const cls = r.toDiscountPct >= 10 ? "st-badge-danger" : "st-badge-warn";
      b.push(`<span class="st-badge ${cls}">Дисконт −${r.toDiscountPct.toFixed(1)}% (спрос ${r.toDemandPct}%)</span>`);
    } else {
      b.push(`<span class="st-badge">Спрос ${r.toDemandPct}%</span>`);
    }
    if (r.fromTax > 4 || r.toTax > 4) {
      b.push(`<span class="st-badge st-badge-warn">Налог ${r.fromTax}%</span>`);
    }
    if (r.fromHostile || r.toHostile) {
      b.push(`<span class="st-badge st-badge-danger">⚔ Вражд. клан</span>`);
    }
    const enemyTroops = (r.fromDanger?.hostileTroops || 0) + (r.toDanger?.hostileTroops || 0);
    const bandits = (r.fromDanger?.bandits || 0) + (r.toDanger?.bandits || 0);
    if (enemyTroops > 0) b.push(`<span class="st-badge st-badge-danger">☠ Враги: ~${enemyTroops}</span>`);
    else if (bandits > 0) b.push(`<span class="st-badge st-badge-warn">Бандиты: ${bandits}</span>`);
    return b.join("");
  }

  function renderRouteCard(r) {
    const timeNote =
      state.settings.includeApproachTime && r.approachHours > 0.05
        ? `подход ${fmtHours(r.approachHours)} + рейс ${fmtHours(r.tradeHours)}`
        : `рейс ${fmtHours(r.tradeHours)}`;
    const speedNote =
      state.settings.useOwnSpeed && state.data.speed
        ? ` · Скор. с грузом ${r.loadedSpeedPct}%${r.extraHorsesNeeded > 0 ? ` (−${r.extraHorsesNeeded} лош.)` : ""}`
        : "";
    const prefillBtn = r.isFromCurrent
      ? `<button class="st-btn st-btn-xs st-btn-primary" data-prefill-buy="${r.qty}" data-town-name="${escapeHtml(r.fromName)}" data-town-id="${escapeHtml(r.fromId)}">Купить ×${r.qty}</button>`
      : `<button class="st-btn st-btn-xs" data-select-town="${escapeHtml(r.fromId)}" data-town-name="${escapeHtml(r.fromName)}">Город ↗</button>`;

    return `
      <div class="st-card ${r.isFromCurrent ? "st-card-current" : ""} ${r.fromHostile || r.toHostile ? "st-card-hostile" : ""}">
        <div class="st-row">
          <div class="st-route-title">${escapeHtml(r.fromName)} → ${escapeHtml(r.toName)}</div>
          <div class="st-profit">${fmtGold(r.goldPerHour)}/ч</div>
        </div>
        <div class="st-row">
          <span class="st-good-name">${escapeHtml(r.goodName)} ×${r.qty}</span>
          <span class="st-profit">+${fmtGold(r.totalProfit)} <span class="st-muted">(${r.roiPct.toFixed(1)}%)</span></span>
        </div>
        <div class="st-muted">
          Ср. покупка <strong>${fmtGold(r.buyUnitAvg)}</strong> · Ср. продажа <strong>${fmtGold(r.sellUnitAvg)}</strong><br/>
          Путь: ${timeNote}${speedNote}
        </div>
        <div class="st-badges">${buildRouteBadges(r)}</div>
        <div class="st-row">
          <span class="st-muted">Затраты: ${fmtGold(r.totalCost)} → Выручка: ${fmtGold(r.totalRevenue)}</span>
          <div style="display:flex;gap:4px;">
            ${prefillBtn}
            <a class="st-btn st-btn-xs" href="/app/play?selectedNode=${encodeURIComponent(r.toId)}">Карта</a>
          </div>
        </div>
      </div>
    `;
  }

  function renderChainsTab() {
    if (!state.computed.chains.length) {
      return `<div class="st-empty">Нет выгодных двухшаговых цепочек под текущие фильтры и бюджет.</div>`;
    }
    return state.computed.chains
      .map((c) => {
        const l1 = c.leg1;
        const l2 = c.leg2;
        return `
          <div class="st-card ${c.isFromCurrent ? "st-card-current" : ""}">
            <div class="st-row">
              <div class="st-route-title">${escapeHtml(l1.fromName)} → ${escapeHtml(l1.toName)} → ${escapeHtml(l2.toName)}</div>
              <div class="st-profit">${fmtGold(c.goldPerHour)}/ч</div>
            </div>
            <div class="st-badges">
              ${c.isFromCurrent ? `<span class="st-badge st-badge-here">СТАРТ ЗДЕСЬ</span>` : ""}
              ${c.isRoundTrip ? `<span class="st-badge st-badge-demand">🔄 КРУГОВОЙ</span>` : ""}
              <span class="st-badge">Общее время ~${fmtHours(c.totalHours)}</span>
            </div>
            <div class="st-chain-step">
              <div class="st-row">
                <span><strong>1.</strong> ${escapeHtml(l1.goodName)} ×${l1.qty} (${escapeHtml(l1.fromName)} → ${escapeHtml(l1.toName)})</span>
                <span class="st-profit">+${fmtGold(l1.totalProfit)}</span>
              </div>
              <span class="st-muted">${fmtGold(l1.buyUnitAvg)} → ${fmtGold(l1.sellUnitAvg)} · Капитал станет ${fmtGold(c.midBudget)}</span>
            </div>
            <div class="st-chain-step">
              <div class="st-row">
                <span><strong>2.</strong> ${escapeHtml(l2.goodName)} ×${l2.qty} (${escapeHtml(l2.fromName)} → ${escapeHtml(l2.toName)})</span>
                <span class="st-profit">+${fmtGold(l2.profit)}</span>
              </div>
              <span class="st-muted">${fmtGold(l2.buyAvg)} → ${fmtGold(l2.sellAvg)}${l2.demandedHere ? " · DEMAND" : ""} · Итог ${fmtGold(c.endGold)}</span>
            </div>
            <div class="st-row">
              <span class="st-profit">Суммарно: +${fmtGold(c.totalProfit)} (${c.roiPct.toFixed(0)}% ROI)</span>
              <div style="display:flex;gap:4px;">
                ${
                  c.isFromCurrent
                    ? `<button class="st-btn st-btn-xs st-btn-primary" data-prefill-buy="${l1.qty}" data-town-name="${escapeHtml(l1.fromName)}" data-town-id="${escapeHtml(l1.fromId)}">Шаг 1 ×${l1.qty}</button>`
                    : `<a class="st-btn st-btn-xs" href="/app/play?selectedNode=${encodeURIComponent(l1.fromId)}">Старт ↗</a>`
                }
                <a class="st-btn st-btn-xs" href="/app/play?selectedNode=${encodeURIComponent(l1.toId)}">Точка B</a>
              </div>
            </div>
          </div>
        `;
      })
      .join("");
  }

  function renderLocalTab() {
    const parts = [];
    const loc = getLocationLabel();

    parts.push(`<div class="st-section-label">Экспорт из текущего города (${escapeHtml(loc)})</div>`);
    if (state.computed.currentRoutes.length) {
      parts.push(state.computed.currentRoutes.slice(0, 8).map(renderRouteCard).join(""));
    } else {
      parts.push(
        `<div class="st-card"><span class="st-muted">Вы сейчас вне города или для местного экспорта нет прибыльных точек сбыта под ваш бюджет.</span></div>`
      );
    }

    parts.push(`<div class="st-section-label">Сырьё деревень в наличии (без наценки/дисконта)</div>`);
    if (state.computed.villageRoutes.length) {
      parts.push(
        state.computed.villageRoutes
          .slice(0, 10)
          .map(
            (v) => `
          <div class="st-card ${v.isHere ? "st-card-current" : ""} ${v.isHostile ? "st-card-hostile" : ""}">
            <div class="st-row">
              <div class="st-route-title">🏘 ${escapeHtml(v.villageName)} → ${escapeHtml(v.toName)}</div>
              <div class="st-profit">${fmtGold(v.goldPerHour)}/ч</div>
            </div>
            <div class="st-row">
              <span class="st-good-name">${escapeHtml(v.goodName)} ×${v.qty} <span class="st-muted">(остаток ${v.stock})</span></span>
              <span class="st-profit">+${fmtGold(v.totalProfit)} <span class="st-muted">(${v.roiPct.toFixed(0)}%)</span></span>
            </div>
            <div class="st-muted">
              Покупка ~${fmtGold(v.buyUnit)} (налог ${v.villageTax}%) · Продажа ${fmtGold(v.sellUnit)} · Путь ~${fmtHours(v.effectiveHours)}
            </div>
            <div class="st-row">
              <div class="st-badges">
                ${v.demandedHere ? `<span class="st-badge st-badge-demand">DEMAND</span>` : ""}
                ${v.isHostile ? `<span class="st-badge st-badge-danger">⚔ Вражд.</span>` : ""}
              </div>
              <a class="st-btn st-btn-xs" href="/app/play?selectedNode=${encodeURIComponent(v.villageId)}">Деревня ↗</a>
            </div>
          </div>
        `
          )
          .join("")
      );
    } else {
      parts.push(
        `<div class="st-card"><span class="st-muted">Деревень с нераспроданным сырьём (stock &gt; 0) сейчас не обнаружено (или войдите в аккаунт для чтения карты).</span></div>`
      );
    }

    return parts.join("");
  }

  function renderCaravanAdvisorCard() {
    const gold = getLiveGold();
    const charterCost = Number(state.data.chartered?.creation_cost ?? 1400);
    const hasCharter = Boolean(state.data.chartered?.active);
    const pct = Math.min(100, Math.round((gold / Math.max(1, charterCost)) * 100));
    const rem = Math.max(0, charterCost - gold);
    const cycleLeft = fmtCountdown(state.data.overview?.next_refresh_at);

    const cmActive = Boolean(state.data.caravan?.caravan_master_active);
    const uncoveredGoods = Number(state.data.speed?.uncovered_goods ?? 0);
    const cmNote = cmActive
      ? "Караванщик активен (−15% штрафа груза)."
      : uncoveredGoods >= 60
      ? `У вас ${uncoveredGoods} ед. груза без лошадей: покупка вьючных лошадей (1 лош. = 3 груза) ускорит отряд выгоднее найма караванщика (900g).`
      : "Штраф груза невелик — копить на Chartered Caravan (1 400g) выгоднее найма персонала.";

    return `
      <div class="st-card">
        <div class="st-row">
          <strong>Сводка цикла и каравана</strong>
          <span class="st-muted">Смена цен через: <strong>${escapeHtml(cycleLeft)}</strong></span>
        </div>
        ${
          hasCharter
            ? `<div class="st-profit">✓ Автономный Chartered Caravan уже работает</div>`
            : `
          <div class="st-muted">До Chartered Caravan (${charterCost}g): осталось <strong>${fmtGold(rem)}</strong> (${pct}%)</div>
          <div class="st-progress"><div class="st-progress-bar" style="width:${pct}%"></div></div>
        `
        }
        <div class="st-muted">${escapeHtml(cmNote)}</div>
      </div>
    `;
  }

  function renderInventoryTab() {
    const advisor = renderCaravanAdvisorCard();
    if (!state.computed.inventoryAdvice.length) {
      return advisor + `<div class="st-empty">Трюм пуст. Закупите экспорт или сырьё во вкладках «Маршруты» / «Местные».</div>`;
    }

    let sellableIdx = 0;
    const cards = state.computed.inventoryAdvice
      .map((item) => {
        const mySellIdx = !item.isLocalExport && item.sellHereQty > 0 ? sellableIdx++ : -1;
        const rows = item.topDestinations
          .map((d) => {
            const delta = d.vsHereTotal;
            const deltaCls = delta >= 0 ? "st-profit" : "st-loss";
            const badges =
              (d.demandedHere ? ` <span class="st-badge st-badge-demand">DEMAND</span>` : "") +
              (d.underSiege ? ` <span class="st-badge st-badge-danger">ОСАДА</span>` : "") +
              (d.isHostile ? ` <span class="st-badge st-badge-danger">⚔</span>` : "");
            return `
              <tr>
                <td>
                  <a class="st-link" href="/app/play?selectedNode=${encodeURIComponent(d.townId)}">${escapeHtml(d.townName)}</a>${d.isCurrent ? " (здесь)" : ""}${badges}
                </td>
                <td style="text-align:right;font-weight:700;" title="Ср. цена ${fmtGold(d.sellAvg)}">${fmtGold(d.totalSale)}</td>
                <td style="text-align:right;" class="${deltaCls}">${d.isCurrent || item.sellHereQty === 0 ? "—" : (delta >= 0 ? "+" : "") + fmtGold(delta)}</td>
                <td style="text-align:right;" class="st-muted">${d.isCurrent ? "0м" : fmtHours(d.travelHours)}</td>
              </tr>
            `;
          })
          .join("");

        const sellHereBtn =
          !item.isLocalExport && item.sellHereQty > 0
            ? `<button class="st-btn st-btn-xs" data-prefill-sell="${escapeHtml(item.goodName)}" data-sell-qty="${item.sellHereQty}" data-sell-idx="${mySellIdx}">Продать здесь ×${item.sellHereQty} (${fmtGold(item.sellHereTotal)})</button>`
            : "";

        return `
          <div class="st-card">
            <div class="st-row">
              <div class="st-route-title">${escapeHtml(item.goodName)} ×${item.quantity}</div>
              <span class="st-muted">${
                item.isLocalExport
                  ? "Местный экспорт (здесь не купят)"
                  : item.sellHereQty > 0
                  ? `Здесь: ${fmtGold(item.sellHereTotal)} (ср. ${fmtGold(item.sellHereAvg)})`
                  : "Вне города сбыта"
              }</span>
            </div>
            <table class="st-mini-table">
              <tbody>${rows || `<tr><td class="st-muted">Нет городов со свободным спросом.</td></tr>`}</tbody>
            </table>
            ${sellHereBtn ? `<div class="st-row" style="justify-content:flex-end;">${sellHereBtn}</div>` : ""}
          </div>
        `;
      })
      .join("");

    return advisor + cards;
  }

  function renderSettingsTab() {
    const s = state.settings;
    return `
      <div class="st-card">
        <div class="st-field">
          <label for="st-sort">Критерий сортировки</label>
          <select id="st-sort">
            <option value="goldPerHour" ${s.sortBy === "goldPerHour" ? "selected" : ""}>Золото в час (gold/hour)</option>
            <option value="totalProfit" ${s.sortBy === "totalProfit" ? "selected" : ""}>Чистая прибыль за рейс</option>
            <option value="roiPct" ${s.sortBy === "roiPct" ? "selected" : ""}>Рентабельность (ROI %)</option>
          </select>
        </div>
        <div class="st-field">
          <label for="st-budget">Симуляция бюджета (пусто = реальное золото)</label>
          <input id="st-budget" type="number" min="0" step="50" placeholder="${Math.round(getLiveGold()) || 500}" value="${escapeHtml(s.overrideBudget)}" />
        </div>
        <div class="st-field">
          <label for="st-min-demand">Мин. остаток спроса города назначения (%)</label>
          <input id="st-min-demand" type="number" min="0" max="100" step="5" value="${Math.round(Number(s.minDemandRatio) * 100)}" />
        </div>
        <label class="st-checkbox">
          <input id="st-approach" type="checkbox" ${s.includeApproachTime ? "checked" : ""} />
          <span>Учитывать время подхода от моей позиции до старта</span>
        </label>
        <label class="st-checkbox">
          <input id="st-use-speed" type="checkbox" ${s.useOwnSpeed ? "checked" : ""} />
          <span>Точный расчёт скорости с весом покупаемого груза</span>
        </label>
        <label class="st-checkbox">
          <input id="st-hide-sieged" type="checkbox" ${s.hideSieged ? "checked" : ""} />
          <span>Скрывать осаждённые поселения</span>
        </label>
        <label class="st-checkbox">
          <input id="st-hide-hostile" type="checkbox" ${s.hideHostile ? "checked" : ""} />
          <span>Скрывать владения враждебных кланов</span>
        </label>
      </div>
      <div class="st-card">
        <div class="st-muted">
          <strong>StratTrader v${escapeHtml(CFG.VERSION)} · 100% точная математика:</strong> использует оригинальный квадратичный интеграл <em>Stock surcharge / Demand discount</em>, граф из 234 дорог Кальрадии и динамическую формулу веса груза. Режим строго <em>read-only</em> (никаких авто-покупок и риска бана). Горячая клавиша: <strong>Alt+T</strong>.
        </div>
      </div>
    `;
  }

  function renderActiveTabContent() {
    if (state.tab === "chains") return renderChainsTab();
    if (state.tab === "local") return renderLocalTab();
    if (state.tab === "inventory") return renderInventoryTab();
    if (state.tab === "settings") return renderSettingsTab();

    if (!state.computed.routes.length) {
      return `<div class="st-empty">Под текущие фильтры и бюджет прибыльных маршрутов не найдено. Попробуйте снизить порог спроса или задать тестовый бюджет в ⚙.</div>`;
    }
    return state.computed.routes.slice(0, 18).map(renderRouteCard).join("");
  }

  function renderBody() {
    const banners =
      (state.error ? `<div class="st-error">${escapeHtml(state.error)}</div>` : "") +
      (state.notice ? `<div class="st-info">${escapeHtml(state.notice)}</div>` : "");

    if (state.loading && !state.data.overview) {
      return banners + `<div class="st-empty">Расчёт цен 22 городов, 234 дорог и кривых спроса…</div>`;
    }
    if (!state.data.overview) {
      return banners + `<div class="st-empty">Нажмите «Обновить», чтобы загрузить рынок.</div>`;
    }
    return banners + renderActiveTabContent();
  }

  function render() {
    syncRouteVisibility();
    drawer.classList.toggle("st-hidden", !state.open || !isAppRoute());
    if (!state.open || !isAppRoute()) return;

    const liveGold = getLiveGold();
    const budget = getEffectiveBudget();
    const speedPct = Math.round(getSpeedMultiplier() * 100);
    const locLabel = getLocationLabel();
    const cycleStr = fmtCountdown(state.data.overview?.next_refresh_at);
    const updatedStr = state.lastUpdated
      ? state.lastUpdated.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })
      : "—";

    drawer.innerHTML = `
      <div class="st-header">
        <div class="st-title-wrap">
          <div class="st-title">StratTrader Co-Pilot <span class="st-muted">v${escapeHtml(CFG.VERSION)}</span></div>
          <div class="st-subtitle">Read-only · Обновлено: ${updatedStr}</div>
        </div>
        <div class="st-header-actions">
          <button id="st-refresh-btn" class="st-btn st-btn-primary" ${state.loading ? "disabled" : ""}>
            ${state.loading ? "…" : "Обновить"}
          </button>
          <button id="st-close-btn" class="st-btn" title="Закрыть (Alt+T)">✕</button>
        </div>
      </div>
      <div class="st-stats-bar">
        <div class="st-stat">
          <span class="st-stat-label">Локация</span>
          <span class="st-stat-val" title="${escapeHtml(locLabel)}">${escapeHtml(locLabel)}</span>
        </div>
        <div class="st-stat">
          <span class="st-stat-label">Бюджет</span>
          <span class="st-stat-val">${fmtGold(budget)}${budget !== liveGold ? "*" : ""}</span>
        </div>
        <div class="st-stat">
          <span class="st-stat-label">Скорость</span>
          <span class="st-stat-val">${speedPct}%</span>
        </div>
        <div class="st-stat">
          <span class="st-stat-label">Цикл 72ч</span>
          <span class="st-stat-val">${escapeHtml(cycleStr)}</span>
        </div>
      </div>
      <div class="st-tabs">
        <button class="st-tab ${state.tab === "routes" ? "st-active" : ""}" data-tab="routes">Маршруты</button>
        <button class="st-tab ${state.tab === "chains" ? "st-active" : ""}" data-tab="chains">Цепочки</button>
        <button class="st-tab ${state.tab === "local" ? "st-active" : ""}" data-tab="local">Местные</button>
        <button class="st-tab ${state.tab === "inventory" ? "st-active" : ""}" data-tab="inventory">Трюм (${state.computed.inventoryAdvice.length})</button>
        <button class="st-tab ${state.tab === "settings" ? "st-active" : ""}" data-tab="settings">⚙</button>
      </div>
      <div class="st-body">${renderBody()}</div>
      <div class="st-footer">
        <span>${state.computed.routes.length} рейсов · ${state.computed.chains.length} цепочек</span>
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
        state.notice = "";
        render();
      });
    });

    drawer.querySelectorAll("[data-prefill-buy]").forEach((btn) => {
      btn.addEventListener("click", () =>
        prefillBuyQuantity(btn.dataset.prefillBuy, btn.dataset.townName, btn.dataset.townId)
      );
    });

    drawer.querySelectorAll("[data-select-town]").forEach((btn) => {
      btn.addEventListener("click", () =>
        selectTownInTable(btn.dataset.townName, btn.dataset.selectTown)
      );
    });

    drawer.querySelectorAll("[data-prefill-sell]").forEach((btn) => {
      btn.addEventListener("click", () =>
        prefillSellQuantity(btn.dataset.prefillSell, btn.dataset.sellQty, Number(btn.dataset.sellIdx) || 0)
      );
    });

    const bindSetting = (sel, handler) => {
      const el = drawer.querySelector(sel);
      if (el) {
        el.addEventListener("change", (e) => {
          handler(e.target);
          saveSettings();
          recompute();
          render();
        });
      }
    };

    bindSetting("#st-sort", (el) => {
      state.settings.sortBy = el.value;
    });
    bindSetting("#st-budget", (el) => {
      state.settings.overrideBudget = el.value.trim();
    });
    bindSetting("#st-min-demand", (el) => {
      state.settings.minDemandRatio = Math.max(0, Math.min(100, Number(el.value) || 0)) / 100;
    });
    bindSetting("#st-approach", (el) => {
      state.settings.includeApproachTime = el.checked;
    });
    bindSetting("#st-use-speed", (el) => {
      state.settings.useOwnSpeed = el.checked;
    });
    bindSetting("#st-hide-sieged", (el) => {
      state.settings.hideSieged = el.checked;
    });
    bindSetting("#st-hide-hostile", (el) => {
      state.settings.hideHostile = el.checked;
    });
  }

  loadSettings();
})();
