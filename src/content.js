/* global globalThis, STRAT_CONFIG, STRAT_EXT, STRAT_OPTIMIZER, STRAT_ARMY */
(function initStratTraderContent() {
  "use strict";

  if (document.getElementById("st-toggle-btn")) return;

  const CFG = globalThis.STRAT_CONFIG;
  const EXT = globalThis.STRAT_EXT;
  const OPT = globalThis.STRAT_OPTIMIZER;
  const ARMY = globalThis.STRAT_ARMY;

  function cloneDefaultArmyPlan() {
    return JSON.parse(JSON.stringify(CFG.DEFAULT_ARMY_PLAN));
  }

  const state = {
    open: false,
    tab: "routes", // routes | chains | local | army | inventory | settings
    advancedOpen: false,
    loading: false,
    error: "",
    notice: "",
    successMsg: "",
    isGuest: false,
    lastUpdated: null,
    cacheTs: 0,
    refCacheTs: 0,
    meleeDamageMap: null,
    settings: { ...CFG.DEFAULT_SETTINGS },
    armyPlan: cloneDefaultArmyPlan(),
    presetCustomName: "StratTrader Закупка",
    data: {
      reference: null,
      overview: null,
      inventory: [],
      speed: null,
      caravan: null,
      chartered: null,
      snapshot: null,
      relations: null,
      militaryMarket: null,
      soldierPrices: null,
      partyEquip: null,
      catalog: [],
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
      inventoryAdvice: [],
      readiness: null,
      armyOptimization: null,
      catalogRanking: []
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
    return `${n.toFixed(2).replace(/\.00$/, "")}g`;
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

  function parseSessionFromStorage() {
    try {
      let raw = window.localStorage.getItem(CFG.AUTH_STORAGE_KEY);
      if (!raw) {
        const dynKey = Object.keys(window.localStorage).find((k) => /^sb-.*-auth-token$/.test(k));
        if (dynKey) raw = window.localStorage.getItem(dynKey);
      }
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      const token =
        parsed?.access_token || parsed?.currentSession?.access_token || parsed?.session?.access_token || null;
      const userId =
        parsed?.user?.id || parsed?.currentSession?.user?.id || parsed?.session?.user?.id || null;
      return token ? { token, userId } : null;
    } catch {
      return null;
    }
  }

  function getAccessToken() {
    return parseSessionFromStorage()?.token || null;
  }

  function getUserId() {
    return state.data.snapshot?.viewer?.user_id || parseSessionFromStorage()?.userId || null;
  }

  async function callRpc(name, body = {}, allowAnonFallback = false) {
    const userToken = getAccessToken();
    const bearer = userToken || (allowAnonFallback ? CFG.SUPABASE_ANON_KEY : null);
    if (!bearer) throw new Error("AUTH_MISSING");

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

  async function fetchCraftedMeleeDamageMap() {
    if (state.meleeDamageMap) return state.meleeDamageMap;
    try {
      let dmgChunkUrl = null;
      const assetUrls = [
        ...[...document.querySelectorAll("script[src]")].map((s) => s.getAttribute("src") || ""),
        ...[...document.querySelectorAll("link[href]")].map((l) => l.getAttribute("href") || "")
      ];

      const findMatch = (txt, re) => {
        const m = txt.match(re);
        if (!m) return null;
        return m[0].startsWith("/") ? m[0] : `/_spa/assets/${m[0].replace(/^.*assets\//, "")}`;
      };

      const direct = assetUrls.find((u) => u.includes("military-market-damage-types-"));
      if (direct) {
        dmgChunkUrl = direct;
      } else {
        let eqUrl = assetUrls.find((u) => u.includes("EquipmentDrawer-"));
        if (!eqUrl) {
          const appUrl = assetUrls.find((u) => /\/_spa\/assets\/app-[A-Za-z0-9_-]+\.js/.test(u));
          if (appUrl) {
            const appTxt = await (await fetch(appUrl)).text();
            eqUrl = findMatch(appTxt, /EquipmentDrawer-[A-Za-z0-9_-]+\.js/);
          }
        }
        if (eqUrl) {
          const eqTxt = await (await fetch(eqUrl)).text();
          dmgChunkUrl = findMatch(eqTxt, /military-market-damage-types-[A-Za-z0-9_-]+\.js/);
        }
      }

      if (!dmgChunkUrl) return null;
      const txt = await (await fetch(dmgChunkUrl)).text();
      const start = txt.indexOf("{");
      const end = txt.lastIndexOf("};export");
      if (start < 0 || end <= start) return null;
      const rawObj = txt.slice(start, end + 1);
      const jsonStr = rawObj.replace(/([{,])([A-Za-z0-9_]+):/g, '$1"$2":');
      state.meleeDamageMap = JSON.parse(jsonStr);
      return state.meleeDamageMap;
    } catch {
      return null;
    }
  }

  async function fetchMilitaryMarket() {
    try {
      const snap = await callRpc("get_my_military_market_snapshot_v1", { p_revision: "" }, false);
      if (snap?.full && Array.isArray(snap.full.items)) return snap.full;
      if (Array.isArray(snap?.items)) return snap;
    } catch {
      // fallback to v273
    }
    try {
      const v273 = await callRpc("get_my_military_market_state_v273", {}, false);
      if (Array.isArray(v273?.items)) return v273;
    } catch {
      // ignore if guest
    }
    return null;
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
    EXT.storage.get(["stratTraderSettings", "stratTraderArmyPlan"], (res) => {
      if (res?.stratTraderSettings) {
        state.settings = { ...CFG.DEFAULT_SETTINGS, ...res.stratTraderSettings };
      }
      if (res?.stratTraderArmyPlan) {
        const saved = res.stratTraderArmyPlan;
        const base = cloneDefaultArmyPlan();
        state.armyPlan = {
          ...base,
          ...saved,
          weights: { ...base.weights, ...(saved.weights || {}) },
          support: { ...base.support, ...(saved.support || {}) },
          roles: { ...base.roles, ...(saved.roles || {}) },
          catalogFilter: { ...base.catalogFilter, ...(saved.catalogFilter || {}) }
        };
      }
      if (state.data.overview || state.data.catalog.length) recompute();
      render();
    });
  }

  function saveSettings() {
    EXT.storage.set({
      stratTraderSettings: state.settings,
      stratTraderArmyPlan: state.armyPlan
    });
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

  function getCurrentSoldiers() {
    const own = state.data.snapshot?.armies?.find((a) => a.id === state.data.snapshot?.viewer?.army_id);
    return Number(
      own?.troop_count ??
        state.data.partyEquip?.soldiers ??
        state.data.speed?.soldiers ??
        state.data.chartered?.main_party?.soldiers ??
        0
    );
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
    if (state.data.militaryMarket && Number.isFinite(Number(state.data.militaryMarket.carried_gold))) {
      return Number(state.data.militaryMarket.carried_gold);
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

  function recomputeArmy() {
    const catalog = state.data.catalog;
    if (!catalog || !catalog.length) {
      state.computed.readiness = null;
      state.computed.armyOptimization = null;
      state.computed.catalogRanking = [];
      return;
    }

    const curSoldiers = getCurrentSoldiers();
    state.computed.readiness = ARMY.analyzePartyReadiness(
      catalog,
      curSoldiers,
      state.data.partyEquip
    );

    state.computed.armyOptimization = ARMY.optimizeArmyPlan({
      catalog,
      plan: state.armyPlan,
      liveBudget: getLiveGold(),
      currentSoldiers: curSoldiers,
      soldierBuyPrice: state.data.soldierPrices?.buy_unit_price ?? 30,
      horseStock: state.data.militaryMarket?.horse_stock ?? null
    });

    state.computed.catalogRanking = ARMY.rankCatalogForBudget(
      catalog,
      state.armyPlan.catalogFilter,
      state.armyPlan.combatFocus,
      state.armyPlan.weights
    );
  }

  function recompute() {
    recomputeArmy();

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
    state.successMsg = "";
    render();

    try {
      const hasAuth = Boolean(getAccessToken());
      state.isGuest = !hasAuth;

      const [reference, meleeDamageMap, overview, caravan, chartered, snapshot, relations, militaryMarket, soldierPrices] =
        await Promise.all([
          fetchPublicReference(),
          fetchCraftedMeleeDamageMap(),
          callRpc("get_trade_market_overview", {}, true),
          hasAuth ? callRpc("get_my_caravan_state", {}).catch(() => null) : Promise.resolve(null),
          hasAuth ? callRpc("get_my_chartered_caravan_state_v173", {}).catch(() => null) : Promise.resolve(null),
          hasAuth ? callRpc("get_player_campaign_snapshot_v2", { p_node_hashes: [] }).catch(() => null) : Promise.resolve(null),
          hasAuth ? callRpc("get_clan_relations_v1", {}).catch(() => null) : Promise.resolve(null),
          hasAuth ? fetchMilitaryMarket() : Promise.resolve(null),
          hasAuth ? callRpc("get_my_soldier_prices_v1", {}).catch(() => null) : Promise.resolve(null)
        ]);

      const armyId =
        snapshot?.viewer?.army_id ||
        militaryMarket?.army_id ||
        chartered?.main_party?.id ||
        null;

      const [inventory, speed, partyEquip, townPricesById] = await Promise.all([
        hasAuth && armyId
          ? callRpc("get_army_inventory", { p_army_id: armyId }).catch(() => [])
          : Promise.resolve([]),
        hasAuth && armyId
          ? callRpc("get_army_speed_state", { p_army_id: armyId }).catch(() => null)
          : Promise.resolve(null),
        hasAuth && armyId
          ? callRpc("get_party_equipment_state", { p_army_id: armyId }).catch(() => null)
          : Promise.resolve(null),
        fetchTownPricesInBatches(overview?.towns || [], true)
      ]);

      const catalog = militaryMarket?.items
        ? ARMY.normalizeCatalog(militaryMarket.items, meleeDamageMap)
        : [];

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
        militaryMarket,
        soldierPrices,
        partyEquip,
        catalog,
        townPricesById
      };

      if (state.isGuest) {
        state.notice = "Гостевой режим: вход не выполнен, рынок рассчитан для 500g. Для анализа вооружения отряда войдите в аккаунт.";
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

  function saveToNativeGamePreset(presetName, lines) {
    const userId = getUserId();
    if (!userId) {
      state.error = "Не удалось определить userId сессии — войдите в аккаунт на stratlords.online.";
      render();
      return;
    }
    if (!Array.isArray(lines) || lines.length === 0) {
      state.notice = "Список закупки пуст (все выбранные вещи уже есть на складе или бюджет 0).";
      render();
      return;
    }

    const cleanName = String(presetName || "StratTrader Закупка").trim().slice(0, 48) || "StratTrader Закупка";
    const existingPresetKey =
      Object.keys(window.localStorage).find(
        (k) => k.startsWith("stratlords.equipment-presets.v1:") && k.endsWith(`:${userId}`)
      ) || `stratlords.equipment-presets.v1:${CFG.CAMPAIGN_ID}:${userId}`;

    let list = [];
    try {
      const parsed = JSON.parse(window.localStorage.getItem(existingPresetKey) || "[]");
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      list = [];
    }

    const filtered = list.filter((p) => p && p.name !== cleanName);
    const mergedLines = lines
      .filter(([k, q]) => typeof k === "string" && k.length > 0 && Number.isSafeInteger(q) && q > 0)
      .slice(0, 128);

    filtered.unshift({ name: cleanName, lines: mergedLines });
    const nextRaw = JSON.stringify(filtered);
    window.localStorage.setItem(existingPresetKey, nextRaw);

    try {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: existingPresetKey,
          newValue: nextRaw,
          storageArea: window.localStorage
        })
      );
    } catch {
      // ignore synthetic StorageEvent quirks
    }

    state.successMsg = `Пресет «${cleanName}» (${mergedLines.length} поз.) сохранён в игру! Откройте в городе Equipment Market → выберите пресет → нажмите Load preset.`;
    state.error = "";
    render();
  }

  function addSingleItemToNativePreset(itemKey, itemName, qty) {
    const userId = getUserId();
    if (!userId) {
      state.error = "Войдите в аккаунт, чтобы сохранять пресеты снаряжения.";
      render();
      return;
    }
    const cleanQty = Math.max(1, Math.floor(Number(qty) || 1));
    const presetName = "StratTrader Набор";
    const key =
      Object.keys(window.localStorage).find(
        (k) => k.startsWith("stratlords.equipment-presets.v1:") && k.endsWith(`:${userId}`)
      ) || `stratlords.equipment-presets.v1:${CFG.CAMPAIGN_ID}:${userId}`;

    let list = [];
    try {
      const parsed = JSON.parse(window.localStorage.getItem(key) || "[]");
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      list = [];
    }

    const existing = list.find((p) => p?.name === presetName);
    const lineMap = new Map(Array.isArray(existing?.lines) ? existing.lines : []);
    lineMap.set(itemKey, (lineMap.get(itemKey) || 0) + cleanQty);

    const updatedLines = [...lineMap.entries()].slice(0, 128);
    const rest = list.filter((p) => p?.name !== presetName);
    rest.unshift({ name: presetName, lines: updatedLines });
    const nextRaw = JSON.stringify(rest);
    window.localStorage.setItem(key, nextRaw);

    try {
      window.dispatchEvent(new StorageEvent("storage", { key, newValue: nextRaw, storageArea: window.localStorage }));
    } catch {
      // ignore
    }

    state.successMsg = `Добавлено «${itemName} ×${cleanQty}» в игровой пресет «${presetName}» (всего позиций: ${updatedLines.length}).`;
    render();
  }

  /**
   * 1-Click Ready Build for Casual Players ("⚡ Готовый билд по моим средствам"):
   * Uses exact live gold, actual soldier headcount, subtracts owned gear, enables auto-scaling so it NEVER overflows wallet!
   */
  function runOneClickReadyBuildForWallet() {
    const n = Math.max(1, getCurrentSoldiers() || 20);
    const r = state.computed.readiness;
    const cur = {
      infantryShield: 0,
      shock2H: 0,
      pikemen: 0,
      archers: 0,
      crossbowmen: 0,
      cavalry: 0
    };
    let assigned = 0;
    if (r && r.armedSoldiers > 0) {
      for (const c of r.byClass) {
        if (Object.prototype.hasOwnProperty.call(cur, c.id) && assigned + c.count <= n) {
          cur[c.id] = c.count;
          assigned += c.count;
        }
      }
    }
    const rem = Math.max(0, n - assigned);
    if (rem > 0) {
      const sh = Math.ceil(rem * 0.55);
      const ar = Math.floor(rem * 0.25);
      const pk = Math.max(0, rem - sh - ar);
      cur.infantryShield += sh;
      cur.archers += ar;
      cur.pikemen += pk;
    }

    for (const k of Object.keys(cur)) {
      state.armyPlan.roles[k].count = cur[k];
    }
    state.armyPlan.subMode = "squad";
    state.armyPlan.budget = ""; // live wallet!
    state.armyPlan.useOwnedGear = true;
    state.armyPlan.autoScaleToBudget = true;
    state.armyPlan.includeRecruits = false;
    state.armyPlan.weights = { dps: 100, speedReach: 100, accuracyAmmo: 100, armor: 100 };

    saveSettings();
    recomputeArmy();
    const opt = state.computed.armyOptimization;
    state.successMsg = opt?.scaledDownNote
      ? `Готово! ${opt.scaledDownNote} Нажмите «💾 В пресет (докупка)», чтобы загрузить корзину в игре.`
      : `Готовый билд собран под ваши ${fmtGold(getLiveGold())} и ${n} солдат! Нажмите «💾 В пресет (докупка)».`;
    render();
  }

  // ---- Co-Pilot DOM Helpers ----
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

  // ---- Render Helpers: Trade ----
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
        `<div class="st-card"><span class="st-muted">Деревень с нераспроданным сырьём (stock &gt; 0) сейчас не обнаружено.</span></div>`
      );
    }

    return parts.join("");
  }

  // ---- Render Helpers: Army Readiness, 1-Click Auto-Wallet & Flexible Calculator ----
  function renderReadinessCard() {
    const r = state.computed.readiness;
    if (!r) {
      return `<div class="st-card"><span class="st-muted">Войдите в аккаунт на stratlords.online, чтобы загрузить склад вооружения и состав отряда.</span></div>`;
    }

    const p = r.pools;
    const totalBody = p.bodyHeavy + p.bodyMedium + p.bodyLight;
    const totalWeap = p.one_handed + p.two_handed + p.polearm + p.bow + p.crossbow;

    const classPills = r.byClass
      .map(
        (c) => `
        <div class="st-class-pill ${c.count > 0 ? "st-has-units" : ""}">
          <span>${escapeHtml(c.label)}</span>
          <strong class="${c.count > 0 ? "st-profit" : "st-muted"}">${c.count}</strong>
        </div>
      `
      )
      .join("");

    const bottlenecksHtml = r.bottlenecks.length
      ? `<div class="st-muted" style="color:#fcd34d;">⚠ ${r.bottlenecks.slice(0, 3).map(escapeHtml).join(" · ")}</div>`
      : `<div class="st-muted" style="color:#86efac;">✓ Все бойцы полностью укомплектованы бронёй и оружием!</div>`;

    return `
      <div class="st-card ${r.armedSoldiers >= r.soldiers && r.soldiers > 0 ? "st-card-current" : ""}">
        <div class="st-row">
          <div class="st-route-title">⚔ Боеготовность отряда по классам</div>
          <span class="${r.readinessPct >= 100 ? "st-profit" : r.readinessPct >= 50 ? "st-good-name" : "st-loss"}">
            ${r.armedSoldiers} / ${r.soldiers} вооружены (${r.readinessPct}%)
          </span>
        </div>
        <div class="st-progress"><div class="st-progress-bar" style="width:${Math.min(100, r.readinessPct)}%"></div></div>
        <div class="st-class-grid">${classPills}</div>
        <div class="st-badges">
          ${r.partiallyArmedSoldiers > 0 ? `<span class="st-badge st-badge-warn">Частично одеты: ${r.partiallyArmedSoldiers}</span>` : ""}
          ${r.nakedSoldiers > 0 ? `<span class="st-badge st-badge-danger">Без снаряжения: ${r.nakedSoldiers}</span>` : ""}
          ${r.spareFullKits > 0 ? `<span class="st-badge st-badge-demand">Запасных компл.: +${r.spareFullKits}</span>` : ""}
          <span class="st-badge ${r.canAttack ? "st-badge-demand" : "st-badge-warn"}">
            ${r.canAttack ? "✓ Допуск к атаке" : `Атака: ≥20 солд. и ≥${r.minAttackGear} снар.`}
          </span>
        </div>
        <div class="st-muted">
          Склад: Шлемы <strong>${p.head}</strong> · Броня <strong>${totalBody}</strong> (${p.bodyHeavy}Т/${p.bodyMedium}С/${p.bodyLight}Л) · Щиты <strong>${p.shield}</strong> · Оружие <strong>${totalWeap}</strong> · Кони/Сбруя <strong>${r.rawWarMounts}/${r.rawHarnesses}</strong>${p.siege > 0 ? ` · Саппорт <strong>${p.siege}</strong>` : ""}${p.packDonkey > 0 ? ` (+${p.packDonkey} осл.)` : ""}
        </div>
        ${bottlenecksHtml}
        <button class="st-btn st-btn-primary" id="st-oneclick-wallet" style="width:100%;margin-top:3px;padding:7px 10px;">
          ⚡ Готовый билд по моим средствам (${r.soldiers || 20} солд. · ${fmtGold(getLiveGold())})
        </button>
      </div>
    `;
  }

  function renderAdvancedTuningDrawer(plan) {
    const w = plan.weights || { dps: 100, speedReach: 100, accuracyAmmo: 100, armor: 100 };
    const sup = plan.support || {};

    const supportRows = ARMY.SUPPORT_SPECS.map((sp) => {
      const catItem = state.data.catalog.find((i) => i.purchasable && sp.match(i));
      const priceStr = catItem ? fmtGold(catItem.price) : "—";
      const val = Math.max(0, Number(sup[sp.key]) || 0);
      return `
        <div class="st-support-row" title="${escapeHtml(sp.hint)}">
          <span>${escapeHtml(sp.label)} <span class="st-muted">(${priceStr})</span></span>
          <input type="number" min="0" max="50" step="1" data-support-key="${escapeHtml(sp.key)}" value="${val}" />
        </div>
      `;
    }).join("");

    return `
      <details class="st-details" id="st-adv-details" ${state.advancedOpen ? "open" : ""}>
        <summary>🎛 Гибкая настройка весов (ДПС/точность), боезапаса и саппорта</summary>
        <div class="st-details-body">
          <div class="st-row">
            <span class="st-section-label">Веса характеристик в формуле</span>
            <button type="button" class="st-btn st-btn-xs" id="st-reset-weights">Сброс 100%</button>
          </div>
          <div class="st-slider-row">
            <span>ДПС и разовый урон</span>
            <input type="range" min="50" max="200" step="10" data-weight-key="dps" value="${Number(w.dps) || 100}" />
            <strong class="st-good-name">${Number(w.dps) || 100}%</strong>
          </div>
          <div class="st-slider-row">
            <span>Скорость и длина оружия</span>
            <input type="range" min="50" max="200" step="10" data-weight-key="speedReach" value="${Number(w.speedReach) || 100}" />
            <strong class="st-good-name">${Number(w.speedReach) || 100}%</strong>
          </div>
          <div class="st-slider-row">
            <span>Точность и запас стрел/болтов</span>
            <input type="range" min="50" max="200" step="10" data-weight-key="accuracyAmmo" value="${Number(w.accuracyAmmo) || 100}" />
            <strong class="st-good-name">${Number(w.accuracyAmmo) || 100}%</strong>
          </div>
          <div class="st-slider-row">
            <span>Броня и живучесть</span>
            <input type="range" min="50" max="200" step="10" data-weight-key="armor" value="${Number(w.armor) || 100}" />
            <strong class="st-good-name">${Number(w.armor) || 100}%</strong>
          </div>

          <div class="st-section-label" style="margin-top:3px;">Боекомплект и поведение бюджета</div>
          <label class="st-checkbox">
            <input id="st-army-autoscale" type="checkbox" ${plan.autoScaleToBudget ? "checked" : ""} />
            <span>Авто-масштаб числа бойцов, если кошелька не хватает на всех</span>
          </label>
          <label class="st-checkbox">
            <input id="st-army-dblammo" type="checkbox" ${plan.doubleAmmo ? "checked" : ""} />
            <span>2 колчана стрел / болтов каждому стрелку</span>
          </label>
          <label class="st-checkbox">
            <input id="st-army-thrown" type="checkbox" ${plan.infantryThrown ? "checked" : ""} />
            <span>Добавить метательное оружие пехоте</span>
          </label>

          <div class="st-section-label" style="margin-top:3px;">Саппорт, инженерка и вьючные животные (шт.)</div>
          ${supportRows}
        </div>
      </details>
    `;
  }

  function renderSquadBuilderSubTab() {
    const plan = state.armyPlan;
    const opt = state.computed.armyOptimization;
    const taxNote =
      state.data.militaryMarket?.purchase_tax_percent != null
        ? `Налог: ${state.data.militaryMarket.purchase_tax_percent}% (${state.data.militaryMarket.market_node_name || "город"})`
        : "Базовые цены (вне города)";

    const tplBtns = ARMY.ARMY_TEMPLATES.map(
      (tpl) => `<button class="st-btn st-btn-xs" data-army-tpl="${escapeHtml(tpl.id)}">${escapeHtml(tpl.label)}</button>`
    ).join("");

    const roleRows = Object.entries(ARMY.ROLE_DEFS)
      .map(([roleId, def]) => {
        const cfg = plan.roles[roleId] || { count: 0, maxVigor: 4 };
        const vigOpts = [1, 2, 3, 4, 5, 6]
          .map((v) => `<option value="${v}" ${Number(cfg.maxVigor) === v ? "selected" : ""}>V${v}</option>`)
          .join("");
        return `
          <div class="st-role-row">
            <span>${escapeHtml(def.title)}</span>
            <input type="number" min="0" max="500" step="1" data-role-count="${escapeHtml(roleId)}" value="${Number(cfg.count) || 0}" title="Число бойцов" />
            <select data-role-vigor="${escapeHtml(roleId)}" title="Макс. Vigor брони (−10% скорости пешком за каждое недостающее очко Vigor)">
              ${vigOpts}
            </select>
          </div>
        `;
      })
      .join("");

    let resultHtml = "";
    if (opt?.empty) {
      resultHtml = `<div class="st-empty">${escapeHtml(opt.message)}</div>`;
    } else if (opt) {
      const scaleBanner = opt.scaledDownNote
        ? `<div class="st-info">${escapeHtml(opt.scaledDownNote)}</div>`
        : "";
      const warnHtml = opt.warnings.length
        ? `<div class="st-error">${opt.warnings.map(escapeHtml).join("<br/>")}</div>`
        : "";

      const roleCards = opt.roleResults
        .map((rr) => {
          const itemRows = rr.items
            .map(
              (sl) => `
              <tr>
                <td class="st-muted" style="width:78px;">${escapeHtml(sl.slotLabel)}</td>
                <td><strong>${escapeHtml(sl.item.name)}</strong> <span class="st-muted">(${escapeHtml(sl.summary)})</span></td>
                <td style="text-align:right;white-space:nowrap;">${fmtGold(sl.item.price * (sl.mult || 1))}</td>
              </tr>
            `
            )
            .join("");

          return `
            <div class="st-card">
              <div class="st-row">
                <div class="st-route-title">${escapeHtml(rr.roleTitle)} ×${rr.count}${rr.count < rr.requestedCount ? ` <span class="st-muted">(из ${rr.requestedCount})</span>` : ""}</div>
                <span class="st-good-name">${fmtGold(rr.kitUnitCost)}/боец <span class="st-muted">(Vig ${rr.actualVigor}/${rr.maxVigorCap})</span></span>
              </div>
              <table class="st-mini-table"><tbody>${itemRows}</tbody></table>
            </div>
          `;
        })
        .join("");

      const supportCard = opt.supportLines?.length
        ? `
          <div class="st-card">
            <div class="st-row">
              <div class="st-route-title">⛺ Саппорт и инженерное снаряжение</div>
              <span class="st-good-name">${fmtGold(opt.supportBuyCost)}</span>
            </div>
            <table class="st-mini-table">
              <tbody>
                ${opt.supportLines
                  .map(
                    (s) => `
                  <tr>
                    <td>${escapeHtml(s.label)} — <strong>${escapeHtml(s.item.name)}</strong></td>
                    <td style="text-align:right;">×${s.totalQty}${s.ownedUsed > 0 ? ` <span class="st-muted">(скл. ${s.ownedUsed})</span>` : ""}</td>
                    <td style="text-align:right;">${fmtGold(s.buyCost)}</td>
                  </tr>
                `
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        `
        : "";

      const toBuyLines = opt.shoppingList.filter((l) => l.buyQty > 0);
      const shopRows = toBuyLines
        .map(
          (l) => `
          <tr>
            <td>
              ${escapeHtml(l.name)}
              ${l.ownedUsed > 0 ? `<span class="st-muted">(склад: ${l.ownedUsed})</span>` : ""}
              ${l.stockWarning ? `<span class="st-badge st-badge-danger">${escapeHtml(l.stockWarning)}</span>` : ""}
            </td>
            <td style="text-align:right;white-space:nowrap;">×${l.buyQty}</td>
            <td style="text-align:right;white-space:nowrap;font-weight:700;">${fmtGold(l.buyCost)}</td>
          </tr>
        `
        )
        .join("");

      resultHtml = `
        ${scaleBanner}
        ${warnHtml}
        <div class="st-card ${!opt.overBudget ? "st-card-current" : "st-card-hostile"}">
          <div class="st-row">
            <strong>Итог закупки (${opt.totalFighters} бойцов)</strong>
            <span class="${opt.overBudget ? "st-loss" : "st-profit"}">К оплате: ${fmtGold(opt.totalSpend)}</span>
          </div>
          <div class="st-muted">
            Экипировка к докупке: <strong>${fmtGold(opt.gearBuyCost)}</strong>${opt.supportBuyCost > 0 ? ` · Саппорт: <strong>${fmtGold(opt.supportBuyCost)}</strong>` : ""} (полная ценность: ${fmtGold(opt.fullKitValue)})
            ${opt.recruitCount > 0 ? `<br/>Найм солдат: +${opt.recruitCount} × ${fmtGold(opt.recruitUnitPrice)} = <strong>${fmtGold(opt.recruitCost)}</strong>` : ""}
            <br/>Остаток от бюджета: <strong>${fmtGold(opt.remainingGold)}</strong> · Содержание: <strong>${opt.dailyUpkeepGold}g/день</strong> (до 50 солд. = 0g)
          </div>
          <div class="st-row" style="gap:5px;margin-top:3px;">
            <input id="st-preset-name" type="text" maxlength="48" value="${escapeHtml(state.presetCustomName)}" style="flex:1;padding:4px 7px;border-radius:5px;border:1px solid rgba(214,169,93,0.35);background:#150f0a;color:#f4e6c9;font-size:11px;" placeholder="Имя пресета" />
            <button id="st-save-preset-buy" class="st-btn st-btn-xs st-btn-primary" title="Сохранить недостающие вещи как пресет корзины в Equipment Market">💾 В пресет (докупка)</button>
            <button id="st-save-preset-full" class="st-btn st-btn-xs" title="Сохранить полный билд без вычета склада">Весь билд</button>
          </div>
        </div>
        ${roleCards}
        ${supportCard}
        <div class="st-card">
          <div class="st-row">
            <strong>Сводный список покупок (${toBuyLines.length} поз.)</strong>
            <button id="st-copy-shop" class="st-btn st-btn-xs">📋 Копировать</button>
          </div>
          ${
            shopRows
              ? `<table class="st-mini-table"><tbody>${shopRows}</tbody></table>`
              : `<div class="st-profit">Всё необходимое для этого состава уже лежит у вас на складе!</div>`
          }
        </div>
      `;
    }

    return `
      <div class="st-card">
        <div class="st-row">
          <span class="st-section-label">Быстрые пресеты состава</span>
          <span class="st-muted">${escapeHtml(taxNote)}</span>
        </div>
        <div class="st-badges">${tplBtns}</div>
        <div class="st-grid-2">
          <div class="st-field">
            <label for="st-army-budget">Бюджет (пусто = кошелёк ${fmtGold(getLiveGold())})</label>
            <input id="st-army-budget" type="number" min="0" step="50" placeholder="${Math.round(getLiveGold()) || 500}" value="${escapeHtml(plan.budget)}" />
          </div>
          <div class="st-field">
            <label for="st-army-focus">Доктрина боя</label>
            <select id="st-army-focus">
              <option value="balanced" ${plan.combatFocus === "balanced" ? "selected" : ""}>Баланс (ДПС + Защита)</option>
              <option value="antiArmor" ${plan.combatFocus === "antiArmor" ? "selected" : ""}>Анти-броня (Blunt/Pierce)</option>
              <option value="budgetMass" ${plan.combatFocus === "budgetMass" ? "selected" : ""}>Дешёвое ополчение</option>
              <option value="elite" ${plan.combatFocus === "elite" ? "selected" : ""}>Элита / Макс. статы</option>
            </select>
          </div>
        </div>
        <div class="st-row" style="font-size:10px;color:#9c8a70;padding:2px 2px 0;">
          <span>Класс бойца</span>
          <span>Кол-во / Макс.Vig</span>
        </div>
        <div class="st-role-grid">${roleRows}</div>
        <label class="st-checkbox">
          <input id="st-army-owned" type="checkbox" ${plan.useOwnedGear ? "checked" : ""} />
          <span>Вычитать уже купленные вещи на складе</span>
        </label>
        <label class="st-checkbox">
          <input id="st-army-recruits" type="checkbox" ${plan.includeRecruits ? "checked" : ""} />
          <span>Заложить в бюджет найм недостающих солдат (${state.data.soldierPrices?.buy_unit_price ?? 30}g/солд.)</span>
        </label>
        ${renderAdvancedTuningDrawer(plan)}
      </div>
      ${resultHtml}
    `;
  }

  function renderCatalogSubTab() {
    const cf = state.armyPlan.catalogFilter;
    const list = state.computed.catalogRanking;

    const cards = list.length
      ? list
          .map(
            (r) => `
          <div class="st-card ${r.isPareto ? "st-card-current" : ""}">
            <div class="st-row">
              <div class="st-route-title">${escapeHtml(r.item.name)}</div>
              <span class="st-good-name">${fmtGold(r.item.price)}</span>
            </div>
            <div class="st-muted">${escapeHtml(r.summary)}</div>
            <div class="st-row">
              <div class="st-badges">
                ${r.isPareto ? `<span class="st-badge st-badge-demand">★ ПАРЕТО-ОПТИМУМ</span>` : ""}
                <span class="st-badge">Оценка ${r.score.toFixed(1)}</span>
                <span class="st-badge">КПД/g ${r.valuePerGold.toFixed(1)}</span>
                ${r.item.ownedQty > 0 ? `<span class="st-badge st-badge-here">Склад: ${r.item.ownedQty}</span>` : ""}
              </div>
              <button class="st-btn st-btn-xs st-btn-primary" data-add-item-key="${escapeHtml(r.item.itemKey)}" data-add-item-name="${escapeHtml(r.item.name)}">
                + В пресет ×${Math.max(1, Number(cf.addQty) || 1)}
              </button>
            </div>
          </div>
        `
          )
          .join("")
      : `<div class="st-empty">Нет предметов под выбранный бюджет, тип урона и лимит Vigor.</div>`;

    return `
      <div class="st-card">
        <div class="st-grid-2">
          <div class="st-field">
            <label for="st-cat-slot">Категория снаряжения</label>
            <select id="st-cat-slot">
              <option value="one_handed" ${cf.category === "one_handed" ? "selected" : ""}>Одноручное (ДПС/длина)</option>
              <option value="two_handed" ${cf.category === "two_handed" ? "selected" : ""}>Двуручное (ДПС/длина)</option>
              <option value="polearm" ${cf.category === "polearm" ? "selected" : ""}>Пики и алебарды</option>
              <option value="bow" ${cf.category === "bow" ? "selected" : ""}>Луки (ДПС/точность)</option>
              <option value="arrows" ${cf.category === "arrows" ? "selected" : ""}>Стрелы (урон колчана/шт/g)</option>
              <option value="crossbow" ${cf.category === "crossbow" ? "selected" : ""}>Арбалеты (ДПС/точность)</option>
              <option value="bolts" ${cf.category === "bolts" ? "selected" : ""}>Болты (урон колчана/шт/g)</option>
              <option value="thrown" ${cf.category === "thrown" ? "selected" : ""}>Метательное оружие</option>
              <option value="shield" ${cf.category === "shield" ? "selected" : ""}>Щиты (HP/размер)</option>
              <option value="head" ${cf.category === "head" ? "selected" : ""}>Шлемы</option>
              <option value="body" ${cf.category === "body" ? "selected" : ""}>Нагрудная броня</option>
              <option value="armor_other" ${cf.category === "armor_other" ? "selected" : ""}>Перчатки / Обувь / Плечи</option>
              <option value="mounts" ${cf.category === "mounts" ? "selected" : ""}>Боевые кони и верблюды</option>
              <option value="horse_armour" ${cf.category === "horse_armour" ? "selected" : ""}>Сёдла и конская броня</option>
              <option value="support_all" ${cf.category === "support_all" ? "selected" : ""}>Саппорт, осада и ослы</option>
            </select>
          </div>
          <div class="st-field">
            <label for="st-cat-sort">Сортировка сравнения</label>
            <select id="st-cat-sort">
              <option value="pareto" ${cf.sortBy === "pareto" ? "selected" : ""}>★ Лучшие по Парето</option>
              <option value="rawPower" ${cf.sortBy === "rawPower" ? "selected" : ""}>Макс. ДПС / Мощь / Защита</option>
              <option value="valuePerGold" ${cf.sortBy === "valuePerGold" ? "selected" : ""}>Макс. выгода на 1g (КПД/g)</option>
              <option value="cheapest" ${cf.sortBy === "cheapest" ? "selected" : ""}>Самые дешёвые</option>
            </select>
          </div>
        </div>
        <div class="st-grid-2">
          <div class="st-field">
            <label for="st-cat-price">Макс. цена за 1 шт. (g)</label>
            <input id="st-cat-price" type="number" min="1" max="1000" step="2" value="${Number(cf.maxPrice) || 40}" />
          </div>
          <div class="st-field">
            <label for="st-cat-dmg">Фильтр типа урона</label>
            <select id="st-cat-dmg">
              <option value="all" ${cf.damageType === "all" ? "selected" : ""}>Любой урон</option>
              <option value="blunt" ${cf.damageType === "blunt" ? "selected" : ""}>Дробящий (Blunt — анти-латы)</option>
              <option value="pierce" ${cf.damageType === "pierce" ? "selected" : ""}>Колющий (Pierce)</option>
              <option value="cut" ${cf.damageType === "cut" ? "selected" : ""}>Рубящий (Cut)</option>
            </select>
          </div>
        </div>
        <div class="st-grid-2">
          <div class="st-field">
            <label for="st-cat-vig">Лимит Vigor (для брони)</label>
            <select id="st-cat-vig">
              ${[1, 2, 3, 4, 5, 6]
                .map((v) => `<option value="${v}" ${Number(cf.maxVigor) === v ? "selected" : ""}>Vigor ≤ ${v}</option>`)
                .join("")}
            </select>
          </div>
          <div class="st-field">
            <label for="st-cat-qty">Кол-во для кнопки «+ В пресет»</label>
            <input id="st-cat-qty" type="number" min="1" max="200" value="${Number(cf.addQty) || 5}" />
          </div>
        </div>
      </div>
      ${cards}
    `;
  }

  function renderArmyTab() {
    if (!state.data.catalog.length) {
      return (
        renderReadinessCard() +
        `<div class="st-empty">Каталог из 1 017 предметов арсенала загружается автоматически после входа в аккаунт. Нажмите «Обновить».</div>`
      );
    }

    const sub = state.armyPlan.subMode || "squad";
    return `
      ${renderReadinessCard()}
      <div class="st-subtabs">
        <button class="st-subtab ${sub === "squad" ? "st-active" : ""}" data-army-sub="squad">Конструктор отряда</button>
        <button class="st-subtab ${sub === "catalog" ? "st-active" : ""}" data-army-sub="catalog">Калькулятор предметов</button>
      </div>
      ${sub === "catalog" ? renderCatalogSubTab() : renderSquadBuilderSubTab()}
    `;
  }

  // ---- Inventory & Settings Tabs ----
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
      ? `У вас ${uncoveredGoods} ед. груза без лошадей: покупка ослов по 10g (1 осёл = 3 груза) ускорит отряд выгоднее найма караванщика (900g).`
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
      return advisor + `<div class="st-empty">Торговый трюм пуст. Закупите экспорт или сырьё во вкладках «Маршруты» / «Местные».</div>`;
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
          <label for="st-sort">Критерий сортировки торговли</label>
          <select id="st-sort">
            <option value="goldPerHour" ${s.sortBy === "goldPerHour" ? "selected" : ""}>Золото в час (gold/hour)</option>
            <option value="totalProfit" ${s.sortBy === "totalProfit" ? "selected" : ""}>Чистая прибыль за рейс</option>
            <option value="roiPct" ${s.sortBy === "roiPct" ? "selected" : ""}>Рентабельность (ROI %)</option>
          </select>
        </div>
        <div class="st-field">
          <label for="st-budget">Симуляция торгового бюджета (пусто = реальное золото)</label>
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
          <strong>StratTrader v${escapeHtml(CFG.VERSION)}:</strong> поддерживает Chromium (Opera GX, Chrome, Edge, Brave, Яндекс) и Firefox. Режим <em>read-only</em>; пресеты снаряжения записываются в штатный формат корзины игры. Горячая клавиша: <strong>Alt+T</strong>.
        </div>
      </div>
    `;
  }

  function renderActiveTabContent() {
    if (state.tab === "chains") return renderChainsTab();
    if (state.tab === "local") return renderLocalTab();
    if (state.tab === "army") return renderArmyTab();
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
      (state.successMsg ? `<div class="st-success">${escapeHtml(state.successMsg)}</div>` : "") +
      (state.notice ? `<div class="st-info">${escapeHtml(state.notice)}</div>` : "");

    if (state.loading && !state.data.overview) {
      return banners + `<div class="st-empty">Загрузка 22 городов, 234 дорог и 1 017 предметов арсенала…</div>`;
    }
    if (!state.data.overview) {
      return banners + `<div class="st-empty">Нажмите «Обновить», чтобы загрузить рынок и арсенал.</div>`;
    }
    return banners + renderActiveTabContent();
  }

  function render() {
    syncRouteVisibility();
    drawer.classList.toggle("st-hidden", !state.open || !isAppRoute());
    if (!state.open || !isAppRoute()) return;

    // Preserve scroll position of drawer body across re-renders
    const prevBody = drawer.querySelector(".st-body");
    const prevScroll = prevBody ? prevBody.scrollTop : 0;

    const liveGold = getLiveGold();
    const budget = getEffectiveBudget();
    const locLabel = getLocationLabel();
    const r = state.computed.readiness;
    const armedLabel = r ? `${r.armedSoldiers}/${r.soldiers}` : "—";
    const speedPct = Math.round(getSpeedMultiplier() * 100);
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
          <span class="st-stat-label">Золото</span>
          <span class="st-stat-val">${fmtGold(budget)}${budget !== liveGold ? "*" : ""}</span>
        </div>
        <div class="st-stat">
          <span class="st-stat-label">Скорость</span>
          <span class="st-stat-val">${speedPct}%</span>
        </div>
        <div class="st-stat">
          <span class="st-stat-label" title="Полностью вооружённые солдаты / всего в отряде">В строю ⚔</span>
          <span class="st-stat-val">${escapeHtml(armedLabel)}</span>
        </div>
      </div>
      <div class="st-tabs">
        <button class="st-tab ${state.tab === "routes" ? "st-active" : ""}" data-tab="routes">Маршруты</button>
        <button class="st-tab ${state.tab === "chains" ? "st-active" : ""}" data-tab="chains">Цепочки</button>
        <button class="st-tab ${state.tab === "local" ? "st-active" : ""}" data-tab="local">Местные</button>
        <button class="st-tab ${state.tab === "army" ? "st-active" : ""}" data-tab="army">⚔ Армия</button>
        <button class="st-tab ${state.tab === "inventory" ? "st-active" : ""}" data-tab="inventory">Трюм (${state.computed.inventoryAdvice.length})</button>
        <button class="st-tab ${state.tab === "settings" ? "st-active" : ""}" data-tab="settings">⚙</button>
      </div>
      <div class="st-body">${renderBody()}</div>
      <div class="st-footer">
        <span>${state.computed.routes.length} рейсов · ${state.data.catalog.length} предм. арсенала</span>
        <a class="st-link" href="/app/trade">Market</a>
      </div>
    `;

    const newBody = drawer.querySelector(".st-body");
    if (newBody && prevScroll > 0) newBody.scrollTop = prevScroll;

    drawer.querySelector("#st-refresh-btn")?.addEventListener("click", () => refreshMarket(true));
    drawer.querySelector("#st-close-btn")?.addEventListener("click", () => {
      state.open = false;
      render();
    });

    drawer.querySelectorAll(".st-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.tab = btn.dataset.tab;
        state.notice = "";
        state.successMsg = "";
        render();
      });
    });

    // Trade bindings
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

    // Army bindings
    drawer.querySelector("#st-oneclick-wallet")?.addEventListener("click", runOneClickReadyBuildForWallet);

    drawer.querySelector("#st-adv-details")?.addEventListener("toggle", (e) => {
      state.advancedOpen = e.currentTarget.open;
    });

    drawer.querySelector("#st-reset-weights")?.addEventListener("click", () => {
      state.armyPlan.weights = { dps: 100, speedReach: 100, accuracyAmmo: 100, armor: 100 };
      saveSettings();
      recomputeArmy();
      render();
    });

    drawer.querySelectorAll("[data-weight-key]").forEach((inp) => {
      inp.addEventListener("change", (e) => {
        const k = inp.dataset.weightKey;
        if (!state.armyPlan.weights) state.armyPlan.weights = { dps: 100, speedReach: 100, accuracyAmmo: 100, armor: 100 };
        state.armyPlan.weights[k] = Math.max(50, Math.min(200, Number(e.target.value) || 100));
        saveSettings();
        recomputeArmy();
        render();
      });
    });

    drawer.querySelectorAll("[data-support-key]").forEach((inp) => {
      inp.addEventListener("change", (e) => {
        const k = inp.dataset.supportKey;
        if (!state.armyPlan.support) state.armyPlan.support = {};
        state.armyPlan.support[k] = Math.max(0, Math.min(50, Math.floor(Number(e.target.value) || 0)));
        saveSettings();
        recomputeArmy();
        render();
      });
    });

    drawer.querySelectorAll("[data-army-sub]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.armyPlan.subMode = btn.dataset.armySub;
        state.successMsg = "";
        saveSettings();
        recomputeArmy();
        render();
      });
    });

    drawer.querySelectorAll("[data-army-tpl]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tpl = ARMY.ARMY_TEMPLATES.find((t) => t.id === btn.dataset.armyTpl);
        if (!tpl) return;
        for (const [rKey, cnt] of Object.entries(tpl.roles)) {
          if (state.armyPlan.roles[rKey]) state.armyPlan.roles[rKey].count = cnt;
        }
        if (tpl.focus) state.armyPlan.combatFocus = tpl.focus;
        if (tpl.support) {
          state.armyPlan.support = { ...state.armyPlan.support, ...tpl.support };
        }
        saveSettings();
        recomputeArmy();
        render();
      });
    });

    drawer.querySelectorAll("[data-role-count]").forEach((inp) => {
      inp.addEventListener("change", (e) => {
        const rKey = inp.dataset.roleCount;
        if (state.armyPlan.roles[rKey]) {
          state.armyPlan.roles[rKey].count = Math.max(0, Math.min(500, Math.floor(Number(e.target.value) || 0)));
          saveSettings();
          recomputeArmy();
          render();
        }
      });
    });

    drawer.querySelectorAll("[data-role-vigor]").forEach((sel) => {
      sel.addEventListener("change", (e) => {
        const rKey = sel.dataset.roleVigor;
        if (state.armyPlan.roles[rKey]) {
          state.armyPlan.roles[rKey].maxVigor = Math.max(1, Math.min(6, Number(e.target.value) || 4));
          saveSettings();
          recomputeArmy();
          render();
        }
      });
    });

    const bindArmyControl = (sel, fn) => {
      const el = drawer.querySelector(sel);
      if (el) {
        el.addEventListener("change", (e) => {
          fn(e.target);
          saveSettings();
          recomputeArmy();
          render();
        });
      }
    };

    bindArmyControl("#st-army-budget", (el) => {
      state.armyPlan.budget = el.value.trim();
    });
    bindArmyControl("#st-army-focus", (el) => {
      state.armyPlan.combatFocus = el.value;
    });
    bindArmyControl("#st-army-owned", (el) => {
      state.armyPlan.useOwnedGear = el.checked;
    });
    bindArmyControl("#st-army-recruits", (el) => {
      state.armyPlan.includeRecruits = el.checked;
    });
    bindArmyControl("#st-army-autoscale", (el) => {
      state.armyPlan.autoScaleToBudget = el.checked;
    });
    bindArmyControl("#st-army-dblammo", (el) => {
      state.armyPlan.doubleAmmo = el.checked;
    });
    bindArmyControl("#st-army-thrown", (el) => {
      state.armyPlan.infantryThrown = el.checked;
    });

    bindArmyControl("#st-cat-slot", (el) => {
      state.armyPlan.catalogFilter.category = el.value;
    });
    bindArmyControl("#st-cat-sort", (el) => {
      state.armyPlan.catalogFilter.sortBy = el.value;
    });
    bindArmyControl("#st-cat-price", (el) => {
      state.armyPlan.catalogFilter.maxPrice = Math.max(1, Number(el.value) || 40);
    });
    bindArmyControl("#st-cat-dmg", (el) => {
      state.armyPlan.catalogFilter.damageType = el.value;
    });
    bindArmyControl("#st-cat-vig", (el) => {
      state.armyPlan.catalogFilter.maxVigor = Math.max(1, Math.min(6, Number(el.value) || 6));
    });
    bindArmyControl("#st-cat-qty", (el) => {
      state.armyPlan.catalogFilter.addQty = Math.max(1, Math.min(200, Math.floor(Number(el.value) || 5)));
    });

    drawer.querySelector("#st-preset-name")?.addEventListener("input", (e) => {
      state.presetCustomName = e.target.value;
    });

    drawer.querySelector("#st-save-preset-buy")?.addEventListener("click", () => {
      saveToNativeGamePreset(state.presetCustomName, state.computed.armyOptimization?.presetLines || []);
    });

    drawer.querySelector("#st-save-preset-full")?.addEventListener("click", () => {
      saveToNativeGamePreset(`${state.presetCustomName} (Полный)`, state.computed.armyOptimization?.fullPresetLines || []);
    });

    drawer.querySelector("#st-copy-shop")?.addEventListener("click", () => {
      const lines = (state.computed.armyOptimization?.shoppingList || [])
        .filter((l) => l.buyQty > 0)
        .map((l) => `${l.name} x${l.buyQty} (${fmtGold(l.buyCost)})`);
      const text = lines.length
        ? `Закупка StratTrader (${fmtGold(state.computed.armyOptimization.totalSpend)}):\n` + lines.join("\n")
        : "Всё есть на складе";
      navigator.clipboard?.writeText(text).then(() => {
        state.successMsg = "Список закупки скопирован в буфер обмена!";
        render();
      });
    });

    drawer.querySelectorAll("[data-add-item-key]").forEach((btn) => {
      btn.addEventListener("click", () =>
        addSingleItemToNativePreset(
          btn.dataset.addItemKey,
          btn.dataset.addItemName,
          state.armyPlan.catalogFilter.addQty
        )
      );
    });

    // Settings bindings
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
