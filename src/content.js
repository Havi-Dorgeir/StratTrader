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
    tab: "trade", // trade | army | settings  (3 simple tabs!)
    tradeView: "auto", // auto -> resolves to 'here' if in town with routes, else 'all' | 'chains' | 'hold'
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
    presetCustomName: "StratTrader Авто",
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
    if (abs >= 100) return `${Math.round(n).toLocaleString("ru-RU")}g`;
    return `${n.toFixed(1).replace(/\.0$/, "")}g`;
  }

  function fmtGoldExact(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return "0g";
    return `${n.toFixed(2).replace(/\.00$/, "")}g`;
  }

  function fmtHours(h) {
    if (!Number.isFinite(h) || h <= 0) return "на месте";
    if (h < 1) return `${Math.max(1, Math.round(h * 60))} мин`;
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
        // Migrate legacy `squad` subMode smoothly to `quick`
        const subMode = ["quick", "catalog", "pro"].includes(saved.subMode) ? saved.subMode : "quick";
        state.armyPlan = {
          ...base,
          ...saved,
          subMode,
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

  function applyQuickPresetRoles(presetId, readiness, curSoldiers) {
    const n = Math.max(1, curSoldiers || 20);
    if (presetId === "myParty") {
      const cur = {
        infantryShield: 0,
        shock2H: 0,
        pikemen: 0,
        archers: 0,
        crossbowmen: 0,
        cavalry: 0
      };
      let assigned = 0;
      if (readiness && readiness.armedSoldiers > 0) {
        for (const c of readiness.byClass) {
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
      return;
    }

    const tpl = ARMY.ARMY_TEMPLATES.find((t) => t.id === presetId);
    if (!tpl) return;
    for (const [rKey, cnt] of Object.entries(tpl.roles)) {
      if (state.armyPlan.roles[rKey]) state.armyPlan.roles[rKey].count = cnt;
    }
    if (tpl.focus) state.armyPlan.combatFocus = tpl.focus;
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

    if (state.armyPlan.subMode === "quick" && state.armyPlan.quickPreset === "myParty") {
      applyQuickPresetRoles("myParty", state.computed.readiness, curSoldiers);
    }

    // In Quick mode, keep neutral weights & zero extra clutter so results are 100% predictable
    const planForOpt =
      state.armyPlan.subMode === "quick"
        ? {
            ...state.armyPlan,
            useOwnedGear: true,
            autoScaleToBudget: true,
            weights: { dps: 100, speedReach: 100, accuracyAmmo: 100, armor: 100 },
            support: { tent: 0, cart: 0, barricade: 0, stakes: 0, ladder6: 0, ladder12: 0, donkey: 0 }
          }
        : state.armyPlan;

    state.computed.armyOptimization = ARMY.optimizeArmyPlan({
      catalog,
      plan: planForOpt,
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

    // Smart initial sub-view inside Trade tab
    if (state.tradeView === "auto") {
      state.tradeView = state.computed.currentRoutes.length > 0 ? "here" : "all";
    }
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
        state.notice = "Вы не вошли в аккаунт: торговля рассчитана для примера на 500g. Войдите через Steam, чтобы видеть свой отряд.";
      }

      state.cacheTs = Date.now();
      state.lastUpdated = new Date();
      recompute();
    } catch (err) {
      state.error =
        err?.message === "AUTH_MISSING"
          ? "Войдите в аккаунт на stratlords.online, чтобы загрузить данные."
          : err?.message || String(err);
    } finally {
      state.loading = false;
      render();
    }
  }

  function saveToNativeGamePreset(presetName, lines) {
    const userId = getUserId();
    if (!userId) {
      state.error = "Сначала войдите в свой аккаунт на stratlords.online.";
      render();
      return;
    }
    if (!Array.isArray(lines) || lines.length === 0) {
      state.notice = "Покупать ничего не нужно — все вещи из этого набора уже есть у вас на складе!";
      render();
      return;
    }

    const cleanName = String(presetName || "StratTrader Авто").trim().slice(0, 48) || "StratTrader Авто";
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
      // ignore
    }

    state.successMsg = `✓ Готово! Список «${cleanName}» (${mergedLines.length} поз.) отправлен в игру. Теперь в городе откройте Снаряжение (Equipment Market) → выберите пресет «${cleanName}» → нажмите Load preset и Buy.`;
    state.error = "";
    render();
  }

  function addSingleItemToNativePreset(itemKey, itemName, qty) {
    const userId = getUserId();
    if (!userId) {
      state.error = "Войдите в аккаунт на сайте, чтобы добавлять предметы в пресет.";
      render();
      return;
    }
    const cleanQty = Math.max(1, Math.floor(Number(qty) || 1));
    const presetName = "StratTrader Выбранное";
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

    state.successMsg = `✓ Добавлено «${itemName} ×${cleanQty}» в пресет магазина «${presetName}».`;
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
        state.notice = "Откройте страницу Market (/app/trade) на вашем городе, чтобы число автоматически вставилось в поле покупки.";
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
      state.notice = `Чтобы вставить количество на продажу, откройте вкладку Market (/app/trade) в текущем городе.`;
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
  toggleBtn.title = "Открыть помощник StratTrader (Alt+T)";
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

  // =========================================================================
  // TAB 1: 💰 ТОРГОВЛЯ (Clean, Step-by-Step, Beginner-Friendly)
  // =========================================================================

  function renderTradeHeroAdvice() {
    const inv = state.computed.inventoryAdvice;
    const hereRoutes = state.computed.currentRoutes;
    const topRoutes = state.computed.routes;

    // Case 1: Player has goods in hold! Tell them clearly where to sell first.
    if (inv.length > 0 && state.tradeView !== "hold") {
      const first = inv[0];
      const bestDest = first.topDestinations[0];
      if (bestDest) {
        return `
          <div class="st-hero">
            <div class="st-row">
              <span class="st-hero-kicker">📦 У вас в трюме есть товар (${inv.length} вид.)</span>
              <button class="st-btn st-btn-xs" data-trade-view="hold">Куда сдать →</button>
            </div>
            <div class="st-hero-text">
              <strong>${escapeHtml(first.goodName)} ×${first.quantity}</strong> лучше всего продать в <strong>${escapeHtml(bestDest.townName)}</strong> за <strong class="st-profit">${fmtGold(bestDest.totalSale)}</strong> (${fmtHours(bestDest.travelHours)} пути).
            </div>
          </div>
        `;
      }
    }

    // Case 2: Best export right from current town
    if (hereRoutes.length > 0) {
      const best = hereRoutes[0];
      return `
        <div class="st-hero">
          <div class="st-hero-kicker">🎯 Лучшая сделка прямо из вашего города</div>
          <div class="st-hero-text">
            Купите здесь <strong>${escapeHtml(best.goodName)} ×${best.qty}</strong> (за ${fmtGold(best.totalCost)}) и отвезите в <strong>${escapeHtml(best.toName)}</strong> → чистая прибыль <strong class="st-profit">+${fmtGold(best.totalProfit)}</strong> (~${fmtHours(best.tradeHours)}).
          </div>
          <div class="st-row" style="justify-content:flex-end;">
            <button class="st-btn st-btn-xs st-btn-primary" data-prefill-buy="${best.qty}" data-town-name="${escapeHtml(best.fromName)}" data-town-id="${escapeHtml(best.fromId)}">Вставить ×${best.qty} в покупку</button>
            <a class="st-btn st-btn-xs" href="/app/play?selectedNode=${encodeURIComponent(best.toId)}">${escapeHtml(best.toName)} на карте ↗</a>
          </div>
        </div>
      `;
    }

    // Case 3: Best route overall when outside a town
    if (topRoutes.length > 0) {
      const best = topRoutes[0];
      return `
        <div class="st-hero">
          <div class="st-hero-kicker">🎯 Самый выгодный маршрут рядом</div>
          <div class="st-hero-text">
            Идите в <strong>${escapeHtml(best.fromName)}</strong>, купите <strong>${escapeHtml(best.goodName)} ×${best.qty}</strong> и продайте в <strong>${escapeHtml(best.toName)}</strong> → чистая прибыль <strong class="st-profit">+${fmtGold(best.totalProfit)}</strong> (${fmtGold(best.goldPerHour)}/час).
          </div>
        </div>
      `;
    }

    return "";
  }

  function buildSimpleRouteBadges(r) {
    const b = [];
    if (r.isFromCurrent) b.push(`<span class="st-badge st-badge-here">Вы здесь</span>`);
    if (r.demandedHere) b.push(`<span class="st-badge st-badge-demand">🔥 Повышенный спрос</span>`);
    if (r.fromHostile || r.toHostile) b.push(`<span class="st-badge st-badge-danger">⚔ Враждебный клан</span>`);
    const enemyTroops = (r.fromDanger?.hostileTroops || 0) + (r.toDanger?.hostileTroops || 0);
    const bandits = (r.fromDanger?.bandits || 0) + (r.toDanger?.bandits || 0);
    if (enemyTroops > 0) b.push(`<span class="st-badge st-badge-danger">☠ Враги у города (~${enemyTroops})</span>`);
    else if (bandits > 0) b.push(`<span class="st-badge st-badge-warn">Бандиты рядом (${bandits})</span>`);
    if (r.toDemandPct < 25) b.push(`<span class="st-badge st-badge-warn">Мало спроса (${r.toDemandPct}%)</span>`);
    return b.join("");
  }

  function renderCleanRouteCard(r) {
    const badgesHtml = buildSimpleRouteBadges(r);
    const totalTimeLabel =
      state.settings.includeApproachTime && r.approachHours > 0.05
        ? `${fmtHours(r.effectiveHours)} (из них ${fmtHours(r.approachHours)} идти до ${escapeHtml(r.fromName)})`
        : fmtHours(r.tradeHours);

    const actionBtn = r.isFromCurrent
      ? `<button class="st-btn st-btn-xs st-btn-primary" data-prefill-buy="${r.qty}" data-town-name="${escapeHtml(r.fromName)}" data-town-id="${escapeHtml(r.fromId)}">Вставить ×${r.qty}</button>`
      : `<button class="st-btn st-btn-xs" data-select-town="${escapeHtml(r.fromId)}" data-town-name="${escapeHtml(r.fromName)}">Открыть в Market</button>`;

    return `
      <div class="st-card ${r.isFromCurrent ? "st-card-current" : ""} ${r.fromHostile || r.toHostile ? "st-card-hostile" : ""}">
        <div class="st-row">
          <div class="st-route-title">${escapeHtml(r.fromName)} → ${escapeHtml(r.toName)}</div>
          <div class="st-profit-big">+${fmtGold(r.totalProfit)} <span class="st-muted" style="font-weight:600;">(${fmtGold(r.goldPerHour)}/ч)</span></div>
        </div>
        <div class="st-action-line">
          Купи <span class="st-good-name">${escapeHtml(r.goodName)} ×${r.qty}</span> за <strong>${fmtGold(r.totalCost)}</strong> → продай за <strong>${fmtGold(r.totalRevenue)}</strong>
        </div>
        <div class="st-muted">⏱ Время в пути: ${totalTimeLabel}</div>
        ${badgesHtml ? `<div class="st-badges">${badgesHtml}</div>` : ""}
        <details class="st-more">
          <summary>Подробности расчёта</summary>
          <div class="st-more-body">
            Ср. цена покупки: <strong>${fmtGoldExact(r.buyUnitAvg)}</strong>${r.surchargePct > 0.5 ? ` (наценка малого склада +${r.surchargePct.toFixed(1)}%)` : ""} · Налог: ${r.fromTax}%<br/>
            Ср. цена продажи: <strong>${fmtGoldExact(r.sellUnitAvg)}</strong>${r.toDiscountPct > 0.5 ? ` (скидка низкого спроса −${r.toDiscountPct.toFixed(1)}%)` : ""} · Спрос в городе: ${r.toDemandPct}%<br/>
            Рентабельность: <strong>+${r.roiPct.toFixed(0)}%</strong>${state.data.speed ? ` · Скорость с этим грузом: ${r.loadedSpeedPct}%${r.extraHorsesNeeded > 0 ? ` (для макс. скорости не хватает ${r.extraHorsesNeeded} лош./ослов)` : ""}` : ""}
          </div>
        </details>
        <div class="st-row" style="justify-content:flex-end;gap:5px;">
          ${actionBtn}
          <a class="st-btn st-btn-xs" href="/app/play?selectedNode=${encodeURIComponent(r.toId)}">На карте ↗</a>
        </div>
      </div>
    `;
  }

  function renderVillagesSection() {
    if (!state.computed.villageRoutes.length) {
      return `<div class="st-card"><span class="st-muted">Сейчас на карте нет деревень с нераспроданным сырьём в наличии.</span></div>`;
    }
    return state.computed.villageRoutes
      .slice(0, 8)
      .map(
        (v) => `
        <div class="st-card ${v.isHere ? "st-card-current" : ""}">
          <div class="st-row">
            <div class="st-route-title">🏘 ${escapeHtml(v.villageName)} → ${escapeHtml(v.toName)}</div>
            <div class="st-profit-big">+${fmtGold(v.totalProfit)} <span class="st-muted">(${fmtGold(v.goldPerHour)}/ч)</span></div>
          </div>
          <div class="st-action-line">
            Сырьё: <span class="st-good-name">${escapeHtml(v.goodName)} ×${v.qty}</span> (по ~${fmtGoldExact(v.buyUnit)}) → продажа по <strong>${fmtGoldExact(v.sellUnit)}</strong>
          </div>
          <div class="st-row">
            <span class="st-muted">⏱ Путь: ${fmtHours(v.effectiveHours)} · В деревне: ${v.stock} шт.</span>
            <a class="st-btn st-btn-xs" href="/app/play?selectedNode=${encodeURIComponent(v.villageId)}">К деревне ↗</a>
          </div>
        </div>
      `
      )
      .join("");
  }

  function renderChainsView() {
    if (!state.computed.chains.length) {
      return `<div class="st-empty">Под ваш текущий бюджет выгодных двойных маршрутов пока нет.</div>`;
    }
    return state.computed.chains
      .slice(0, 12)
      .map((c) => {
        const l1 = c.leg1;
        const l2 = c.leg2;
        return `
          <div class="st-card ${c.isFromCurrent ? "st-card-current" : ""}">
            <div class="st-row">
              <div class="st-route-title">${escapeHtml(l1.fromName)} → ${escapeHtml(l1.toName)} → ${escapeHtml(l2.toName)}</div>
              <div class="st-profit-big">+${fmtGold(c.totalProfit)} <span class="st-muted">(${fmtGold(c.goldPerHour)}/ч)</span></div>
            </div>
            <div class="st-badges">
              ${c.isFromCurrent ? `<span class="st-badge st-badge-here">Старт из вашего города</span>` : ""}
              ${c.isRoundTrip ? `<span class="st-badge st-badge-demand">🔄 Возврат обратно</span>` : ""}
              <span class="st-badge">Весь круг: ~${fmtHours(c.totalHours)}</span>
            </div>
            <div class="st-chain-step">
              <div><strong>Шаг 1:</strong> В ${escapeHtml(l1.fromName)} купи <span class="st-good-name">${escapeHtml(l1.goodName)} ×${l1.qty}</span> → продай в ${escapeHtml(l1.toName)} (<span class="st-profit">+${fmtGold(l1.totalProfit)}</span>)</div>
            </div>
            <div class="st-chain-step">
              <div><strong>Шаг 2:</strong> Сразу в ${escapeHtml(l2.fromName)} купи <span class="st-good-name">${escapeHtml(l2.goodName)} ×${l2.qty}</span> → продай в ${escapeHtml(l2.toName)} (<span class="st-profit">+${fmtGold(l2.profit)}</span>)</div>
            </div>
            <div class="st-row">
              <span class="st-muted">У вас станет: <strong>${fmtGold(c.endGold)}</strong></span>
              <div style="display:flex;gap:5px;">
                ${
                  c.isFromCurrent
                    ? `<button class="st-btn st-btn-xs st-btn-primary" data-prefill-buy="${l1.qty}" data-town-name="${escapeHtml(l1.fromName)}" data-town-id="${escapeHtml(l1.fromId)}">Вставить шаг 1 (×${l1.qty})</button>`
                    : `<a class="st-btn st-btn-xs" href="/app/play?selectedNode=${encodeURIComponent(l1.fromId)}">Старт на карте ↗</a>`
                }
              </div>
            </div>
          </div>
        `;
      })
      .join("");
  }

  function renderHoldView() {
    const gold = getLiveGold();
    const charterCost = Number(state.data.chartered?.creation_cost ?? 1400);
    const hasCharter = Boolean(state.data.chartered?.active);
    const pct = Math.min(100, Math.round((gold / Math.max(1, charterCost)) * 100));
    const rem = Math.max(0, charterCost - gold);
    const cycleLeft = fmtCountdown(state.data.overview?.next_refresh_at);

    const caravanCard = `
      <div class="st-card">
        <div class="st-row">
          <strong>Авто-караван и обновление рынка</strong>
          <span class="st-muted">Новые цены через: <strong>${escapeHtml(cycleLeft)}</strong></span>
        </div>
        ${
          hasCharter
            ? `<div class="st-profit">✓ Ваш автономный караван (Chartered Caravan) активно торгует</div>`
            : `
          <div class="st-muted">До покупки автономного каравана (${charterCost}g) осталось накопить: <strong>${fmtGold(rem)}</strong></div>
          <div class="st-progress"><div class="st-progress-bar" style="width:${pct}%"></div></div>
        `
        }
      </div>
    `;

    if (!state.computed.inventoryAdvice.length) {
      return caravanCard + `<div class="st-empty">В трюме сейчас нет торговых товаров. Выберите вкладку «Отсюда» или «Вся карта», чтобы найти выгодную закупку.</div>`;
    }

    let sellableIdx = 0;
    const cards = state.computed.inventoryAdvice
      .map((item) => {
        const mySellIdx = !item.isLocalExport && item.sellHereQty > 0 ? sellableIdx++ : -1;
        const rows = item.topDestinations
          .map((d) => {
            const delta = d.vsHereTotal;
            const deltaCls = delta >= 0 ? "st-profit" : "st-loss";
            return `
              <tr>
                <td>
                  <a class="st-link" href="/app/play?selectedNode=${encodeURIComponent(d.townId)}">${escapeHtml(d.townName)}</a>${d.isCurrent ? " (здесь)" : ""}
                  ${d.demandedHere ? ` <span class="st-badge st-badge-demand">🔥 Спрос</span>` : ""}
                </td>
                <td style="text-align:right;font-weight:700;">${fmtGold(d.totalSale)}</td>
                <td style="text-align:right;" class="${deltaCls}">${d.isCurrent || item.sellHereQty === 0 ? "—" : (delta >= 0 ? "+" : "") + fmtGold(delta)}</td>
                <td style="text-align:right;" class="st-muted">${d.isCurrent ? "здесь" : fmtHours(d.travelHours)}</td>
              </tr>
            `;
          })
          .join("");

        const sellHereBtn =
          !item.isLocalExport && item.sellHereQty > 0
            ? `<button class="st-btn st-btn-xs" data-prefill-sell="${escapeHtml(item.goodName)}" data-sell-qty="${item.sellHereQty}" data-sell-idx="${mySellIdx}">Продать здесь ×${item.sellHereQty} за ${fmtGold(item.sellHereTotal)}</button>`
            : "";

        return `
          <div class="st-card">
            <div class="st-row">
              <div class="st-route-title">📦 ${escapeHtml(item.goodName)} ×${item.quantity}</div>
              <span class="st-muted">${item.isLocalExport ? "Производится здесь (везите в другой город)" : item.sellHereQty > 0 ? `Здесь дадут: ${fmtGold(item.sellHereTotal)}` : ""}</span>
            </div>
            <div class="st-muted">Куда выгоднее всего отвезти (и разница к продаже здесь):</div>
            <table class="st-mini-table"><tbody>${rows}</tbody></table>
            ${sellHereBtn ? `<div class="st-row" style="justify-content:flex-end;">${sellHereBtn}</div>` : ""}
          </div>
        `;
      })
      .join("");

    return caravanCard + cards;
  }

  function renderTradeTab() {
    const view = state.tradeView === "auto" ? "all" : state.tradeView;
    const holdCount = state.computed.inventoryAdvice.length;

    const pills = `
      <div class="st-pills">
        <button class="st-pill ${view === "here" ? "st-active" : ""}" data-trade-view="here">Отсюда (${state.computed.currentRoutes.length})</button>
        <button class="st-pill ${view === "all" ? "st-active" : ""}" data-trade-view="all">Вся карта</button>
        <button class="st-pill ${view === "chains" ? "st-active" : ""}" data-trade-view="chains">Туда-обратно</button>
        <button class="st-pill ${view === "hold" ? "st-active" : ""}" data-trade-view="hold">Трюм (${holdCount})</button>
      </div>
    `;

    let content = "";
    if (view === "chains") {
      content = renderChainsView();
    } else if (view === "hold") {
      content = renderHoldView();
    } else {
      const list = view === "here" ? state.computed.currentRoutes : state.computed.routes;
      const villageToggle = `
        <div class="st-row" style="padding:0 2px;">
          <span class="st-muted">${
            view === "here"
              ? `Товары из города ${escapeHtml(getLocationLabel())}`
              : `Лучшие одиночные рейсы (${list.length})`
          }</span>
          <label class="st-checkbox" style="font-size:11px;">
            <input type="checkbox" id="st-toggle-villages" ${state.settings.showVillages ? "checked" : ""} />
            <span>🏘 + Сырьё деревень (${state.computed.villageRoutes.length})</span>
          </label>
        </div>
      `;

      const routesHtml = list.length
        ? list.slice(0, 14).map(renderCleanRouteCard).join("")
        : view === "here"
        ? `<div class="st-empty">Вы сейчас не в городе (или местный товар не приносит прибыли). Переключитесь на <strong>«Вся карта»</strong>.</div>`
        : `<div class="st-empty">Прибыльных маршрутов под текущие фильтры не найдено.</div>`;

      const villagesHtml = state.settings.showVillages
        ? `<div class="st-section-label">Деревни с дешёвым сырьём в наличии</div>` + renderVillagesSection()
        : "";

      content = villageToggle + villagesHtml + routesHtml;
    }

    return renderTradeHeroAdvice() + pills + content;
  }

  // =========================================================================
  // TAB 2: ⚔ АРМИЯ (Simple Quick Mode + Item Finder + Pro Custom Mode)
  // =========================================================================

  function renderArmyStatusCard() {
    const r = state.computed.readiness;
    if (!r) {
      return `<div class="st-card"><span class="st-muted">Войдите в аккаунт на сайте, чтобы увидеть, сколько ваших солдат одеты к бою.</span></div>`;
    }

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

    const hintHtml = r.bottlenecks.length
      ? `<div class="st-muted" style="color:#fcd34d;">Чего не хватает на складе: ${r.bottlenecks.slice(0, 3).map(escapeHtml).join(" · ")}</div>`
      : `<div class="st-muted" style="color:#86efac;">✓ Все солдаты отряда полностью экипированы!</div>`;

    return `
      <div class="st-card ${r.armedSoldiers >= r.soldiers && r.soldiers > 0 ? "st-card-current" : ""}">
        <div class="st-row">
          <div class="st-route-title">Готовы к бою (шлем + броня + оружие)</div>
          <span class="${r.readinessPct >= 100 ? "st-profit-big" : r.readinessPct >= 50 ? "st-good-name" : "st-loss"}" style="font-weight:800;">
            ${r.armedSoldiers} из ${r.soldiers} солд.
          </span>
        </div>
        <div class="st-progress"><div class="st-progress-bar" style="width:${Math.min(100, r.readinessPct)}%"></div></div>
        <div class="st-class-grid">${classPills}</div>
        ${hintHtml}
      </div>
    `;
  }

  function renderArmyPurchaseResultBox(opt) {
    if (!opt) return "";
    if (opt.empty) return `<div class="st-empty">${escapeHtml(opt.message)}</div>`;

    const toBuyLines = opt.shoppingList.filter((l) => l.buyQty > 0);
    const scaleBanner = opt.scaledDownNote
      ? `<div class="st-info">${escapeHtml(opt.scaledDownNote)}</div>`
      : "";
    const warnHtml = opt.warnings.length
      ? `<div class="st-error">${opt.warnings.map(escapeHtml).join("<br/>")}</div>`
      : "";

    const shopRows = toBuyLines
      .map(
        (l) => `
        <tr>
          <td>
            <strong>${escapeHtml(l.name)}</strong>
            ${l.ownedUsed > 0 ? `<span class="st-muted">(уже есть ${l.ownedUsed})</span>` : ""}
            ${l.stockWarning ? `<span class="st-badge st-badge-danger">${escapeHtml(l.stockWarning)}</span>` : ""}
          </td>
          <td style="text-align:right;white-space:nowrap;">×${l.buyQty}</td>
          <td style="text-align:right;white-space:nowrap;font-weight:700;">${fmtGold(l.buyCost)}</td>
        </tr>
      `
      )
      .join("");

    const roleBreakdownHtml = opt.roleResults
      .map((rr) => {
        const lines = rr.items
          .map(
            (sl) =>
              `<div class="st-muted">• ${escapeHtml(sl.slotLabel)}: <strong style="color:#eee2cc;">${escapeHtml(sl.item.name)}</strong> (${fmtGold(sl.item.price * (sl.mult || 1))} · ${escapeHtml(sl.summary)})</div>`
          )
          .join("");
        return `
          <div style="margin-top:6px;">
            <div><strong>${escapeHtml(rr.roleTitle)} ×${rr.count}</strong> — <span class="st-good-name">${fmtGold(rr.kitUnitCost)} за бойца</span></div>
            ${lines}
          </div>
        `;
      })
      .join("");

    return `
      ${scaleBanner}
      ${warnHtml}
      <div class="st-card ${!opt.overBudget ? "st-card-current" : "st-card-hostile"}">
        <div class="st-row">
          <div class="st-route-title">План закупки на ${opt.totalFighters} бойцов</div>
          <div class="${opt.overBudget ? "st-loss" : "st-profit-big"}">${fmtGold(opt.totalSpend)}</div>
        </div>
        <div class="st-muted">
          После покупки останется: <strong>${fmtGold(opt.remainingGold)}</strong>
          ${opt.supportBuyCost > 0 ? ` · Вкл. саппорт: ${fmtGold(opt.supportBuyCost)}` : ""}
          ${opt.recruitCount > 0 ? ` · Вкл. найм +${opt.recruitCount} солд. (${fmtGold(opt.recruitCost)})` : ""}
          ${opt.dailyUpkeepGold > 0 ? ` · Содержание: ${opt.dailyUpkeepGold}g/день` : ""}
        </div>

        <button id="st-save-preset-buy" class="st-btn st-btn-primary st-btn-lg">
          🛒 Шаг 1: Отправить список покупок в магазин игры (${toBuyLines.length} поз.)
        </button>

        <div class="st-steps-box">
          <strong>Как купить это в игре за 10 секунд:</strong><br/>
          <strong>Шаг 2.</strong> Находясь в городе, откройте меню <strong>Equipment Market</strong> (Снаряжение).<br/>
          <strong>Шаг 3.</strong> В поле пресетов выберите <strong>«${escapeHtml(state.presetCustomName)}»</strong> → нажмите <strong>Load preset</strong> (корзина заполнится сама) → нажмите <strong>Buy</strong>!
        </div>

        ${
          shopRows
            ? `
          <div class="st-row" style="margin-top:2px;">
            <span class="st-section-label">Что именно докупаем (${toBuyLines.length} предм.)</span>
            <button id="st-copy-shop" class="st-btn st-btn-xs">📋 Скопировать текст</button>
          </div>
          <table class="st-mini-table"><tbody>${shopRows}</tbody></table>
        `
            : `<div class="st-profit">Все нужные вещи уже есть у вас на складе — докупать ничего не требуется!</div>`
        }

        <details class="st-more" style="margin-top:4px;">
          <summary>Посмотреть полный комплект по каждому классу</summary>
          <div class="st-more-body">
            ${roleBreakdownHtml}
            <div class="st-row" style="margin-top:8px;gap:6px;">
              <input id="st-preset-name" type="text" maxlength="48" value="${escapeHtml(state.presetCustomName)}" style="flex:1;padding:4px 7px;border-radius:5px;border:1px solid rgba(214,169,93,0.35);background:#150f0a;color:#f4e6c9;font-size:11px;" placeholder="Своё имя пресета" />
              <button id="st-save-preset-full" class="st-btn st-btn-xs" title="Сохранить полный билд без вычета вещей на складе">Сохранить весь билд (без вычета склада)</button>
            </div>
          </div>
        </details>
      </div>
    `;
  }

  function renderQuickArmyMode() {
    const plan = state.armyPlan;
    const curSoldiers = getCurrentSoldiers() || 20;
    const qp = plan.quickPreset || "myParty";

    const quickChoices = [
      { id: "myParty", label: `👥 Мой отряд (${curSoldiers} чел.)` },
      { id: "solo", label: "🧍 Только 1 боец" },
      { id: "line20", label: "🛡 Пехота + Луки (20)" },
      { id: "antiPlate20", label: "🔨 Против лат (20)" },
      { id: "cav10", label: "🐎 Конница (10)" }
    ];

    const chips = quickChoices
      .map(
        (c) =>
          `<button type="button" class="st-btn st-btn-chip ${qp === c.id ? "st-chip-active" : ""}" data-quick-preset="${escapeHtml(c.id)}">${escapeHtml(c.label)}</button>`
      )
      .join("");

    return `
      <div class="st-card">
        <div class="st-section-label">1. Кого одеваем?</div>
        <div class="st-badges">${chips}</div>
        <div class="st-grid-2" style="margin-top:4px;">
          <div class="st-field">
            <label for="st-army-focus">2. Какое снаряжение брать?</label>
            <select id="st-army-focus">
              <option value="balanced" ${plan.combatFocus === "balanced" ? "selected" : ""}>Лучший баланс цены и защиты</option>
              <option value="antiArmor" ${plan.combatFocus === "antiArmor" ? "selected" : ""}>Против брони (булавы / пики)</option>
              <option value="budgetMass" ${plan.combatFocus === "budgetMass" ? "selected" : ""}>Подешевле (эконом-ополчение)</option>
              <option value="elite" ${plan.combatFocus === "elite" ? "selected" : ""}>Максимум защиты и урона</option>
            </select>
          </div>
          <div class="st-field">
            <label for="st-army-budget">Лимит денег (пусто = ${fmtGold(getLiveGold())})</label>
            <input id="st-army-budget" type="number" min="0" step="50" placeholder="Все мои ${Math.round(getLiveGold())}g" value="${escapeHtml(plan.budget)}" />
          </div>
        </div>
      </div>
      ${renderArmyPurchaseResultBox(state.computed.armyOptimization)}
    `;
  }

  function renderSingleItemFinderMode() {
    const cf = state.armyPlan.catalogFilter;
    const list = state.computed.catalogRanking;

    const cards = list.length
      ? list
          .map(
            (r, idx) => `
          <div class="st-card ${r.isPareto && idx < 3 ? "st-card-current" : ""}">
            <div class="st-row">
              <div class="st-route-title">${escapeHtml(r.item.name)}</div>
              <span class="st-profit-big">${fmtGold(r.item.price)}</span>
            </div>
            <div class="st-action-line">${escapeHtml(r.summary)}</div>
            <div class="st-row">
              <div class="st-badges">
                ${r.isPareto ? `<span class="st-badge st-badge-demand">🏆 Лучший за эту цену</span>` : ""}
                <span class="st-badge">Выгода за 1g: ${r.valuePerGold.toFixed(1)}</span>
                ${r.item.ownedQty > 0 ? `<span class="st-badge st-badge-here">На складе: ${r.item.ownedQty}</span>` : ""}
              </div>
              <button class="st-btn st-btn-xs st-btn-primary" data-add-item-key="${escapeHtml(r.item.itemKey)}" data-add-item-name="${escapeHtml(r.item.name)}">
                + В пресет ×${Math.max(1, Number(cf.addQty) || 1)}
              </button>
            </div>
          </div>
        `
          )
          .join("")
      : `<div class="st-empty">Под эту цену и фильтр ничего не найдено — попробуйте увеличить лимит золота.</div>`;

    return `
      <div class="st-card">
        <div class="st-grid-2">
          <div class="st-field">
            <label for="st-cat-slot">Что ищем?</label>
            <select id="st-cat-slot">
              <option value="one_handed" ${cf.category === "one_handed" ? "selected" : ""}>Одноручное оружие (мечи/булавы)</option>
              <option value="two_handed" ${cf.category === "two_handed" ? "selected" : ""}>Двуручное оружие</option>
              <option value="polearm" ${cf.category === "polearm" ? "selected" : ""}>Копья, пики и алебарды</option>
              <option value="bow" ${cf.category === "bow" ? "selected" : ""}>Луки</option>
              <option value="arrows" ${cf.category === "arrows" ? "selected" : ""}>Стрелы (урон колчана / кол-во)</option>
              <option value="crossbow" ${cf.category === "crossbow" ? "selected" : ""}>Арбалеты</option>
              <option value="bolts" ${cf.category === "bolts" ? "selected" : ""}>Болты (урон колчана / кол-во)</option>
              <option value="thrown" ${cf.category === "thrown" ? "selected" : ""}>Метательное</option>
              <option value="shield" ${cf.category === "shield" ? "selected" : ""}>Щиты</option>
              <option value="head" ${cf.category === "head" ? "selected" : ""}>Шлемы</option>
              <option value="body" ${cf.category === "body" ? "selected" : ""}>Броня на тело</option>
              <option value="armor_other" ${cf.category === "armor_other" ? "selected" : ""}>Перчатки, сапоги, наплечники</option>
              <option value="mounts" ${cf.category === "mounts" ? "selected" : ""}>Боевые кони и верблюды</option>
              <option value="horse_armour" ${cf.category === "horse_armour" ? "selected" : ""}>Сёдла и конская броня</option>
              <option value="support_all" ${cf.category === "support_all" ? "selected" : ""}>Саппорт (палатки/телеги/ослы)</option>
            </select>
          </div>
          <div class="st-field">
            <label for="st-cat-price">Не дороже (золото за 1 шт.)</label>
            <input id="st-cat-price" type="number" min="1" max="1000" step="2" value="${Number(cf.maxPrice) || 40}" />
          </div>
        </div>
        <div class="st-grid-2">
          <div class="st-field">
            <label for="st-cat-sort">Как ранжировать?</label>
            <select id="st-cat-sort">
              <option value="pareto" ${cf.sortBy === "pareto" ? "selected" : ""}>🏆 Лучшее соотношение статов и цены</option>
              <option value="rawPower" ${cf.sortBy === "rawPower" ? "selected" : ""}>💥 Самый большой ДПС / Защита</option>
              <option value="valuePerGold" ${cf.sortBy === "valuePerGold" ? "selected" : ""}>💰 Максимум пользы за каждую монету</option>
              <option value="cheapest" ${cf.sortBy === "cheapest" ? "selected" : ""}>Самые дешёвые</option>
            </select>
          </div>
          <div class="st-field">
            <label for="st-cat-dmg">Тип урона (для оружия)</label>
            <select id="st-cat-dmg">
              <option value="all" ${cf.damageType === "all" ? "selected" : ""}>Любой</option>
              <option value="blunt" ${cf.damageType === "blunt" ? "selected" : ""}>Дробящий (против лат)</option>
              <option value="pierce" ${cf.damageType === "pierce" ? "selected" : ""}>Колющий</option>
              <option value="cut" ${cf.damageType === "cut" ? "selected" : ""}>Рубящий</option>
            </select>
          </div>
        </div>
        <div class="st-row">
          <span class="st-muted">По сколько штук добавлять кнопкой «+ В пресет»:</span>
          <input id="st-cat-qty" type="number" min="1" max="200" value="${Number(cf.addQty) || 5}" style="width:62px;padding:4px 6px;border-radius:6px;border:1px solid rgba(214,169,93,0.35);background:#150f0a;color:#f4e6c9;text-align:center;" />
        </div>
      </div>
      ${cards}
    `;
  }

  function renderProCustomArmyMode() {
    const plan = state.armyPlan;
    const w = plan.weights || { dps: 100, speedReach: 100, accuracyAmmo: 100, armor: 100 };
    const sup = plan.support || {};

    const roleRows = Object.entries(ARMY.ROLE_DEFS)
      .map(([roleId, def]) => {
        const cfg = plan.roles[roleId] || { count: 0, maxVigor: 4 };
        const vigOpts = [1, 2, 3, 4, 5, 6]
          .map((v) => `<option value="${v}" ${Number(cfg.maxVigor) === v ? "selected" : ""}>Vig ≤ ${v}</option>`)
          .join("");
        return `
          <div class="st-role-row">
            <span>${escapeHtml(def.title)}</span>
            <input type="number" min="0" max="500" step="1" data-role-count="${escapeHtml(roleId)}" value="${Number(cfg.count) || 0}" />
            <select data-role-vigor="${escapeHtml(roleId)}" title="Лимит тяжести брони Vigor (−10% скорости бега за каждое недостающее очко у бойца)">
              ${vigOpts}
            </select>
          </div>
        `;
      })
      .join("");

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
      <div class="st-card">
        <div class="st-grid-2">
          <div class="st-field">
            <label for="st-army-budget">Бюджет закупки (g)</label>
            <input id="st-army-budget" type="number" min="0" step="50" placeholder="${Math.round(getLiveGold()) || 500}" value="${escapeHtml(plan.budget)}" />
          </div>
          <div class="st-field">
            <label for="st-army-focus">Стиль боя</label>
            <select id="st-army-focus">
              <option value="balanced" ${plan.combatFocus === "balanced" ? "selected" : ""}>Баланс (ДПС + Броня)</option>
              <option value="antiArmor" ${plan.combatFocus === "antiArmor" ? "selected" : ""}>Анти-броня (Blunt/Pierce)</option>
              <option value="budgetMass" ${plan.combatFocus === "budgetMass" ? "selected" : ""}>Дешёвое ополчение</option>
              <option value="elite" ${plan.combatFocus === "elite" ? "selected" : ""}>Элита / Макс. статы</option>
            </select>
          </div>
        </div>

        <div class="st-row" style="font-size:10.5px;color:#9c8a70;margin-top:2px;">
          <span>Точный состав по классам</span>
          <span>Людей / Тяжесть</span>
        </div>
        <div class="st-role-grid">${roleRows}</div>

        <label class="st-checkbox">
          <input id="st-army-owned" type="checkbox" ${plan.useOwnedGear ? "checked" : ""} />
          <span>Учитывать вещи, которые уже лежат на складе</span>
        </label>
        <label class="st-checkbox">
          <input id="st-army-autoscale" type="checkbox" ${plan.autoScaleToBudget ? "checked" : ""} />
          <span>Автоматически уменьшать число бойцов, если денег не хватает</span>
        </label>
        <label class="st-checkbox">
          <input id="st-army-recruits" type="checkbox" ${plan.includeRecruits ? "checked" : ""} />
          <span>Включить в стоимость найм недостающих солдат (${state.data.soldierPrices?.buy_unit_price ?? 30}g)</span>
        </label>
        <label class="st-checkbox">
          <input id="st-army-dblammo" type="checkbox" ${plan.doubleAmmo ? "checked" : ""} />
          <span>Давать стрелкам по 2 колчана стрел / болтов</span>
        </label>
        <label class="st-checkbox">
          <input id="st-army-thrown" type="checkbox" ${plan.infantryThrown ? "checked" : ""} />
          <span>Давать пехоте метательное оружие</span>
        </label>

        <details class="st-details" id="st-adv-details" ${state.advancedOpen ? "open" : ""}>
          <summary>⛺ Саппорт-предметы и ручные ползунки ДПС / Точности</summary>
          <div class="st-details-body">
            <div class="st-section-label">Саппорт, осадное и вьючные ослы (шт.)</div>
            ${supportRows}

            <div class="st-row" style="margin-top:4px;">
              <span class="st-section-label">Приоритеты характеристик</span>
              <button type="button" class="st-btn st-btn-xs" id="st-reset-weights">Сбросить 100%</button>
            </div>
            <div class="st-slider-row">
              <span>ДПС и разовый урон</span>
              <input type="range" min="50" max="200" step="10" data-weight-key="dps" value="${Number(w.dps) || 100}" />
              <strong class="st-good-name" data-weight-val="dps">${Number(w.dps) || 100}%</strong>
            </div>
            <div class="st-slider-row">
              <span>Скорость и длина</span>
              <input type="range" min="50" max="200" step="10" data-weight-key="speedReach" value="${Number(w.speedReach) || 100}" />
              <strong class="st-good-name" data-weight-val="speedReach">${Number(w.speedReach) || 100}%</strong>
            </div>
            <div class="st-slider-row">
              <span>Точность и размер колчана</span>
              <input type="range" min="50" max="200" step="10" data-weight-key="accuracyAmmo" value="${Number(w.accuracyAmmo) || 100}" />
              <strong class="st-good-name" data-weight-val="accuracyAmmo">${Number(w.accuracyAmmo) || 100}%</strong>
            </div>
            <div class="st-slider-row">
              <span>Броня и живучесть</span>
              <input type="range" min="50" max="200" step="10" data-weight-key="armor" value="${Number(w.armor) || 100}" />
              <strong class="st-good-name" data-weight-val="armor">${Number(w.armor) || 100}%</strong>
            </div>
          </div>
        </details>
      </div>
      ${renderArmyPurchaseResultBox(state.computed.armyOptimization)}
    `;
  }

  function renderArmyTab() {
    if (!state.data.catalog.length) {
      return (
        renderArmyStatusCard() +
        `<div class="st-empty">Войдите в аккаунт на сайте и нажмите «Обновить», чтобы загрузить магазин снаряжения.</div>`
      );
    }

    const sub = state.armyPlan.subMode || "quick";
    const pills = `
      <div class="st-pills">
        <button class="st-pill ${sub === "quick" ? "st-active" : ""}" data-army-sub="quick">⚡ Быстро одеть</button>
        <button class="st-pill ${sub === "catalog" ? "st-active" : ""}" data-army-sub="catalog">🔍 Лучшая вещь</button>
        <button class="st-pill ${sub === "pro" ? "st-active" : ""}" data-army-sub="pro">🛠 Свой состав</button>
      </div>
    `;

    let body = "";
    if (sub === "catalog") body = renderSingleItemFinderMode();
    else if (sub === "pro") body = renderProCustomArmyMode();
    else body = renderQuickArmyMode();

    return renderArmyStatusCard() + pills + body;
  }

  // =========================================================================
  // TAB 3: ⚙ НАСТРОЙКИ
  // =========================================================================

  function renderSettingsTab() {
    const s = state.settings;
    return `
      <div class="st-card">
        <div class="st-section-label">Настройки расчёта торговли</div>
        <div class="st-field">
          <label for="st-sort">Как сортировать торговые маршруты?</label>
          <select id="st-sort">
            <option value="goldPerHour" ${s.sortBy === "goldPerHour" ? "selected" : ""}>Больше золота в час (самые быстрые деньги)</option>
            <option value="totalProfit" ${s.sortBy === "totalProfit" ? "selected" : ""}>Больше чистой прибыли за 1 поход</option>
            <option value="roiPct" ${s.sortBy === "roiPct" ? "selected" : ""}>Максимальный % наценки (ROI %)</option>
          </select>
        </div>
        <div class="st-field">
          <label for="st-budget">Проверить торговлю с другим бюджетом (пусто = ваши ${fmtGold(getLiveGold())})</label>
          <input id="st-budget" type="number" min="0" step="50" placeholder="${Math.round(getLiveGold()) || 500}" value="${escapeHtml(s.overrideBudget)}" />
        </div>
        <div class="st-field">
          <label for="st-min-demand">Не предлагать города, где спрос ниже (%)</label>
          <input id="st-min-demand" type="number" min="0" max="100" step="5" value="${Math.round(Number(s.minDemandRatio) * 100)}" />
        </div>
        <label class="st-checkbox">
          <input id="st-approach" type="checkbox" ${s.includeApproachTime ? "checked" : ""} />
          <span>Учитывать время пути от меня до города закупки</span>
        </label>
        <label class="st-checkbox">
          <input id="st-use-speed" type="checkbox" ${s.useOwnSpeed ? "checked" : ""} />
          <span>Учитывать замедление отряда от веса груза</span>
        </label>
        <label class="st-checkbox">
          <input id="st-hide-sieged" type="checkbox" ${s.hideSieged ? "checked" : ""} />
          <span>Не предлагать города под осадой</span>
        </label>
        <label class="st-checkbox">
          <input id="st-hide-hostile" type="checkbox" ${s.hideHostile ? "checked" : ""} />
          <span>Не предлагать города враждебных кланов</span>
        </label>
      </div>
      <div class="st-card">
        <div class="st-muted">
          <strong>Безопасность аккаунта:</strong> StratTrader v${escapeHtml(CFG.VERSION)} работает строго в режиме чтения — сам ничего не покупает и не отправляет ботов на карту (нулевой риск бана). Быстрое открытие/закрытие окна: клавиши <strong>Alt + T</strong>.
        </div>
      </div>
    `;
  }

  function renderActiveTabContent() {
    if (state.tab === "army") return renderArmyTab();
    if (state.tab === "settings") return renderSettingsTab();
    return renderTradeTab();
  }

  function renderBody() {
    const banners =
      (state.error ? `<div class="st-error">${escapeHtml(state.error)}</div>` : "") +
      (state.successMsg ? `<div class="st-success">${escapeHtml(state.successMsg)}</div>` : "") +
      (state.notice ? `<div class="st-info">${escapeHtml(state.notice)}</div>` : "");

    if (state.loading && !state.data.overview) {
      return banners + `<div class="st-empty">Загружаем цены городов, дороги и магазин снаряжения…</div>`;
    }
    if (!state.data.overview) {
      return banners + `<div class="st-empty">Нажмите «Обновить», чтобы загрузить данные игры.</div>`;
    }
    return banners + renderActiveTabContent();
  }

  function render() {
    syncRouteVisibility();
    drawer.classList.toggle("st-hidden", !state.open || !isAppRoute());
    if (!state.open || !isAppRoute()) return;

    const prevBody = drawer.querySelector(".st-body");
    const prevScroll = prevBody ? prevBody.scrollTop : 0;

    const liveGold = getLiveGold();
    const budget = getEffectiveBudget();
    const locLabel = getLocationLabel();
    const r = state.computed.readiness;
    const armedLabel = r ? `${r.armedSoldiers}/${r.soldiers}` : "—";
    const speedPct = Math.round(getSpeedMultiplier() * 100);
    const updatedStr = state.lastUpdated
      ? state.lastUpdated.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
      : "—";

    drawer.innerHTML = `
      <div class="st-header">
        <div>
          <div class="st-title">StratTrader <span class="st-muted">v${escapeHtml(CFG.VERSION)}</span></div>
          <div class="st-subtitle">Обновлено в ${updatedStr}</div>
        </div>
        <div class="st-header-actions">
          <button id="st-refresh-btn" class="st-btn st-btn-primary" ${state.loading ? "disabled" : ""}>
            ${state.loading ? "Загрузка…" : "↻ Обновить"}
          </button>
          <button id="st-close-btn" class="st-btn" title="Свернуть окно (Alt+T)">✕</button>
        </div>
      </div>
      <div class="st-stats-bar">
        <div class="st-stat">
          <span class="st-stat-label">Где вы</span>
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
          <span class="st-stat-label" title="Сколько солдат полностью одеты к бою">Одеты ⚔</span>
          <span class="st-stat-val">${escapeHtml(armedLabel)}</span>
        </div>
      </div>
      <div class="st-tabs">
        <button class="st-tab ${state.tab === "trade" ? "st-active" : ""}" data-tab="trade">💰 Торговля</button>
        <button class="st-tab ${state.tab === "army" ? "st-active" : ""}" data-tab="army">⚔ Армия</button>
        <button class="st-tab ${state.tab === "settings" ? "st-active" : ""}" data-tab="settings">⚙ Опции</button>
      </div>
      <div class="st-body">${renderBody()}</div>
      <div class="st-footer">
        <span>Alt+T — свернуть / открыть</span>
        <a class="st-link" href="/app/trade">Страница Market</a>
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

    // Trade sub-navigation & actions
    drawer.querySelectorAll("[data-trade-view]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.tradeView = btn.dataset.tradeView;
        state.notice = "";
        render();
      });
    });

    drawer.querySelector("#st-toggle-villages")?.addEventListener("change", (e) => {
      state.settings.showVillages = e.target.checked;
      saveSettings();
      render();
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

    // Army sub-navigation & actions
    drawer.querySelectorAll("[data-army-sub]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.armyPlan.subMode = btn.dataset.armySub;
        state.successMsg = "";
        saveSettings();
        recomputeArmy();
        render();
      });
    });

    drawer.querySelectorAll("[data-quick-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const pid = btn.dataset.quickPreset;
        state.armyPlan.quickPreset = pid;
        applyQuickPresetRoles(pid, state.computed.readiness, getCurrentSoldiers());
        saveSettings();
        recomputeArmy();
        render();
      });
    });

    drawer.querySelector("#st-adv-details")?.addEventListener("toggle", (e) => {
      state.advancedOpen = e.currentTarget.open;
    });

    drawer.querySelector("#st-reset-weights")?.addEventListener("click", () => {
      state.armyPlan.weights = { dps: 100, speedReach: 100, accuracyAmmo: 100, armor: 100 };
      saveSettings();
      recomputeArmy();
      render();
    });

    // Live visual feedback while dragging slider (`input`), full recompute on release (`change`)
    drawer.querySelectorAll("[data-weight-key]").forEach((inp) => {
      const k = inp.dataset.weightKey;
      inp.addEventListener("input", (e) => {
        const labelEl = drawer.querySelector(`[data-weight-val="${k}"]`);
        if (labelEl) labelEl.textContent = `${e.target.value}%`;
      });
      inp.addEventListener("change", (e) => {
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
        state.successMsg = "✓ Список скопирован в буфер обмена!";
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
