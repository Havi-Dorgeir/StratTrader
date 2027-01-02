/* global globalThis, STRAT_CONFIG, STRAT_EXT, STRAT_I18N, STRAT_OPTIMIZER, STRAT_ARMY */
(function initStratTraderContent() {
  "use strict";

  if (document.getElementById("st-toggle-btn")) return;

  const CFG = globalThis.STRAT_CONFIG;
  const EXT = globalThis.STRAT_EXT;
  const I18N = globalThis.STRAT_I18N;
  const OPT = globalThis.STRAT_OPTIMIZER;
  const ARMY = globalThis.STRAT_ARMY;

  function cloneDefaultArmyPlan() {
    return JSON.parse(JSON.stringify(CFG.DEFAULT_ARMY_PLAN));
  }

  const state = {
    open: false,
    tab: "trade", // trade | army | settings
    tradeView: "auto", // auto -> 'here' | 'all' | 'chains' | 'hold'
    advancedOpen: false,
    pairOpen: false,
    pairFromId: "",
    pairToId: "",
    clanMarksOpen: false,
    clanMarkSearch: "",
    importBoxOpen: false,
    donateOpen: false,
    loading: false,
    error: "",
    notice: "",
    successMsg: "",
    isGuest: false,
    lastUpdated: null,
    cacheTs: 0,
    refCacheTs: 0,
    meleeDamageMap: null,
    lastNotifiedArrivalKey: "",
    lastNotifiedThreatKey: "",
    settings: { ...CFG.DEFAULT_SETTINGS },
    armyPlan: cloneDefaultArmyPlan(),
    presetCustomName: "StratTrader Auto",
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
      availableCultures: [],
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
      splitAdvice: null,
      packAdvice: null,
      autopilot: null,
      clanForces: null,
      immediateThreat: null,
      readiness: null,
      armyOptimization: null,
      catalogRanking: []
    }
  };

  function getLang() {
    return I18N.resolveLanguage(state.settings.language || "auto");
  }

  function tr(key, ...args) {
    return I18N.t(getLang(), key, ...args);
  }

  function cultName(cultureKey) {
    return I18N.cultureLabel(getLang(), cultureKey);
  }

  function isAppRoute() {
    return window.location.pathname.startsWith("/app");
  }

  function fmtGold(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return "0g";
    const abs = Math.abs(n);
    if (abs >= 100) return `${Math.round(n).toLocaleString()}g`;
    return `${n.toFixed(1).replace(/\.0$/, "")}g`;
  }

  function fmtGoldExact(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return "0g";
    return `${n.toFixed(2).replace(/\.00$/, "")}g`;
  }

  function fmtHours(h) {
    if (!Number.isFinite(h) || h <= 0) return tr("hereNow");
    if (h < 1) return tr("minShort", Math.max(1, Math.round(h * 60)));
    const hrs = Math.floor(h);
    const mins = Math.round((h - hrs) * 60);
    return mins > 0 ? tr("hrMinShort", hrs, mins) : tr("hrShort", hrs);
  }

  function fmtCountdown(isoStr) {
    if (!isoStr) return "—";
    const ms = Date.parse(isoStr) - Date.now();
    if (!Number.isFinite(ms) || ms <= 0) return tr("refreshingSoon");
    const totalMin = Math.floor(ms / 60000);
    const d = Math.floor(totalMin / 1440);
    const h = Math.floor((totalMin % 1440) / 60);
    const m = totalMin % 60;
    if (d > 0) return tr("dayHrShort", d, h);
    return h > 0 ? tr("hrMinShort", h, m) : tr("minShort", Math.max(1, m));
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // ---- Audio Chime & Browser Notification Beacon ----
  function playChime(kind = "arrival") {
    if (!state.settings.soundEnabled) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      const notes = kind === "threat" ? [523.25, 392.0, 523.25] : [523.25, 659.25, 783.99];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = kind === "threat" ? "triangle" : "sine";
        osc.frequency.setValueAtTime(freq, now + idx * 0.14);
        gain.gain.setValueAtTime(0.001, now + idx * 0.14);
        gain.gain.exponentialRampToValueAtTime(0.07, now + idx * 0.14 + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0008, now + idx * 0.14 + 0.22);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.14);
        osc.stop(now + idx * 0.14 + 0.24);
      });
      setTimeout(() => ctx.close?.().catch(() => {}), 1000);
    } catch {
      // ignore autoplay audio restrictions
    }
  }

  function fireBrowserAlert(title, body, kind = "arrival") {
    playChime(kind);
    try {
      if ("Notification" in window && Notification.permission === "granted") {
        new Notification(title, { body });
      }
    } catch {
      // ignore
    }
  }

  function evaluateAlerts() {
    if (!state.settings.alertsEnabled || state.isGuest) return;
    const auto = state.computed.autopilot;
    if (auto && auto.phase === "TRANSIT" && auto.etaMs != null && auto.etaMs <= 45000) {
      const key = `${auto.destId}:${auto.arrivalAt || "soon"}`;
      if (key !== state.lastNotifiedArrivalKey) {
        state.lastNotifiedArrivalKey = key;
        fireBrowserAlert(tr("alertArrivedTitle"), tr("alertArrivedBody", auto.destName), "arrival");
      }
    }

    const threat = state.computed.immediateThreat;
    if (threat && threat.hostileTroops > 0) {
      const tKey = `${threat.nodeId}:${Math.round(threat.hostileTroops / 10)}`;
      if (tKey !== state.lastNotifiedThreatKey) {
        state.lastNotifiedThreatKey = tKey;
        fireBrowserAlert(
          tr("alertEnemyTitle"),
          tr("alertEnemyBody", threat.hostileTroops, threat.nodeName),
          "threat"
        );
      }
    }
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
        const savedS = res.stratTraderSettings;
        state.settings = {
          ...CFG.DEFAULT_SETTINGS,
          ...savedS,
          mapMarks: {
            ...CFG.DEFAULT_SETTINGS.mapMarks,
            ...(savedS.mapMarks || {}),
            clanOverrides: { ...(savedS.mapMarks?.clanOverrides || {}) }
          }
        };
      }
      if (res?.stratTraderArmyPlan) {
        const saved = res.stratTraderArmyPlan;
        const base = cloneDefaultArmyPlan();
        const subMode = ["quick", "catalog", "pro"].includes(saved.subMode) ? saved.subMode : "quick";
        state.armyPlan = {
          ...base,
          ...saved,
          subMode,
          cultures: Array.isArray(saved.cultures) ? saved.cultures : [],
          weights: { ...base.weights, ...(saved.weights || {}) },
          support: { ...base.support, ...(saved.support || {}) },
          roles: { ...base.roles, ...(saved.roles || {}) },
          catalogFilter: { ...base.catalogFilter, ...(saved.catalogFilter || {}) }
        };
      }
      toggleBtn.title = tr("openTooltip");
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
    if (army?.current_node_id && !army.current_road_id) return army.current_node_id;
    return state.data.chartered?.main_party?.town_id || null;
  }

  function getLocationLabel() {
    if (state.isGuest) return tr("guestLoc");
    const army = getMyArmy();
    const nodes = state.data.snapshot?.nodes || [];
    if (army?.current_node_id && !army.current_road_id && army.status !== "moving") {
      const node = nodes.find((n) => n.id === army.current_node_id);
      if (node) return node.name;
    }
    if (army?.current_road_id || army?.status === "moving") {
      const destId = army.route_destination_id || army.to_node_id;
      const dest = nodes.find((n) => n.id === destId);
      return dest ? `→ ${dest.name}` : tr("inTransit");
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

  function getDonkeyPrice() {
    const donkey = state.data.catalog.find((i) => i.purchasable && i.isDonkey);
    return donkey ? donkey.price : 15;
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
      state.armyPlan.weights,
      state.armyPlan.cultures
    );
  }

  function recompute() {
    recomputeArmy();

    const { overview, inventory, snapshot, reference, relations, townPricesById } = state.data;
    const myFactionId = snapshot?.viewer?.faction_id || relations?.my_faction_id || null;
    const myUserId = snapshot?.viewer?.user_id || null;
    const myOwnArmyId = snapshot?.viewer?.army_id || null;
    const currentNodeId = getCurrentNodeId();

    state.computed.clanForces = OPT.computeClanForcesByNode({
      snapshot,
      myFactionId,
      currentNodeId,
      myArmyId: myOwnArmyId
    });

    if (!overview) return;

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

    state.computed.splitAdvice = OPT.computeSplitTradeAdvice({
      currentRoutes: state.computed.currentRoutes,
      townMap,
      goodById,
      townPricesById,
      budget,
      dishonourPct,
      goldPrecision2,
      townPricingActive
    });

    const primaryRoute = state.computed.currentRoutes[0] || state.computed.routes[0] || null;
    state.computed.packAdvice = OPT.analyzePackAnimalUpgrade({
      route: primaryRoute,
      speedState: state.data.speed,
      refSettings,
      donkeyPrice: getDonkeyPrice()
    });

    state.computed.autopilot = OPT.computeAutopilotState({
      myArmy,
      snapshotNodes: snapshot?.nodes || [],
      currentNodeId,
      inventoryAdvice: state.computed.inventoryAdvice,
      currentRoutes: state.computed.currentRoutes,
      routes: state.computed.routes
    });

    state.computed.immediateThreat = OPT.checkImmediateThreats({
      currentNodeId,
      myArmy,
      roads: reference?.roads || [],
      dangerByNode,
      snapshotNodes: snapshot?.nodes || []
    });

    if (state.tradeView === "auto") {
      state.tradeView = state.computed.currentRoutes.length > 0 ? "here" : "all";
    }

    evaluateAlerts();
    scheduleMapRings();
  }

  async function refreshMarket(force = false, silent = false) {
    if (state.loading) return;
    if (!force && state.data.overview && Date.now() - state.cacheTs < CFG.CACHE_TTL_MS) {
      recompute();
      if (!silent) render();
      return;
    }

    state.loading = true;
    if (!silent) {
      state.error = "";
      state.notice = "";
      state.successMsg = "";
      render();
    }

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
      const availableCultures = ARMY.listAvailableCultures(catalog);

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
        availableCultures,
        townPricesById
      };

      if (state.isGuest && !silent) {
        state.notice = tr("guestNotice");
      }

      state.cacheTs = Date.now();
      state.lastUpdated = new Date();
      recompute();
    } catch (err) {
      if (!silent) {
        state.error =
          err?.message === "AUTH_MISSING"
            ? tr("authMissing")
            : err?.message || String(err);
      }
    } finally {
      state.loading = false;
      if (state.open || !silent) render();
    }
  }

  function saveToNativeGamePreset(presetName, lines) {
    const userId = getUserId();
    if (!userId) {
      state.error = tr("authMissing");
      render();
      return;
    }
    if (!Array.isArray(lines) || lines.length === 0) {
      state.notice = tr("nothingToBuy");
      render();
      return;
    }

    const cleanName = String(presetName || "StratTrader Auto").trim().slice(0, 48) || "StratTrader Auto";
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

    state.successMsg = tr("presetSavedToast", cleanName, mergedLines.length);
    state.error = "";
    render();
  }

  function addSingleItemToNativePreset(itemKey, itemName, qty) {
    const userId = getUserId();
    if (!userId) {
      state.error = tr("authMissing");
      render();
      return;
    }
    const cleanQty = Math.max(1, Math.floor(Number(qty) || 1));
    const presetName = "StratTrader Pick";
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

    state.successMsg = tr("itemAddedToast", itemName, cleanQty, presetName);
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
          [...(el.labels || [])].some((l) => /buy|куп|alım|kauf|kup|achat/i.test(l.textContent))
        );
      if (!input) {
        state.notice = tr("openTradePageBuyNotice");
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
      state.notice = tr("openTradePageSellNotice");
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
  toggleBtn.title = tr("openTooltip");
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

  // Automatically re-render when player changes language on StratLords site
  window.addEventListener("sl-language-change", () => {
    if (state.settings.language === "auto") {
      toggleBtn.title = tr("openTooltip");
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

  // ---- Live Map Diplomacy Rings on StratLords Leaflet map (/app/play) ----
  const RING_CLASSES = ["st-ring-enemy", "st-ring-friend", "st-ring-ally", "st-ring-neutral"];
  let ringRaf = 0;
  let observedPane = null;
  let ringObserver = null;

  function ensureMapMarks() {
    if (!state.settings.mapMarks) {
      state.settings.mapMarks = {
        enabled: true,
        autoFromRelations: true,
        showNeutral: true,
        clanOverrides: {}
      };
    }
    if (!state.settings.mapMarks.clanOverrides) state.settings.mapMarks.clanOverrides = {};
    return state.settings.mapMarks;
  }

  function resolveArmyRingTag(army) {
    const mm = ensureMapMarks();
    if (!mm.enabled || !army || army.is_bandit) return null;
    const fid = army.faction_id || null;
    if (fid && Object.prototype.hasOwnProperty.call(mm.clanOverrides, fid)) {
      const ov = mm.clanOverrides[fid];
      if (ov === "none") return null;
      if (["enemy", "friend", "ally", "neutral"].includes(ov)) return ov;
    }

    const myFactionId =
      state.data.snapshot?.viewer?.faction_id || state.data.relations?.my_faction_id || null;
    const myArmyId = state.data.snapshot?.viewer?.army_id || null;
    if (army.id && myArmyId && army.id === myArmyId) return "friend";

    if (mm.autoFromRelations && fid) {
      if (myFactionId && fid === myFactionId) return "friend";
      const stance = state.data.stanceByFaction?.get(fid);
      if (stance === "hostile") return "enemy";
      if (stance === "ally") return "ally";
    }
    return mm.showNeutral ? "neutral" : null;
  }

  function getKnownClansForMarks() {
    const map = new Map();
    const snap = state.data.snapshot;
    const myFactionId = snap?.viewer?.faction_id || state.data.relations?.my_faction_id || null;
    for (const f of state.data.reference?.factions || []) {
      if (!f?.id) continue;
      map.set(f.id, { id: f.id, name: f.name || f.id, color: f.color || "#9ca3af", partyCount: 0, isOwn: f.id === myFactionId });
    }
    for (const a of snap?.armies || []) {
      if (!a || a.is_bandit || !a.faction_id) continue;
      if (!map.has(a.faction_id)) {
        map.set(a.faction_id, {
          id: a.faction_id,
          name: a.house_name || a.faction_id.slice(0, 8),
          color: a.house_color || "#9ca3af",
          partyCount: 0,
          isOwn: a.faction_id === myFactionId
        });
      }
      map.get(a.faction_id).partyCount += 1;
    }
    const mm = ensureMapMarks();
    return [...map.values()].sort((a, b) => {
      const aOv = Boolean(mm.clanOverrides[a.id]);
      const bOv = Boolean(mm.clanOverrides[b.id]);
      if (aOv !== bOv) return aOv ? -1 : 1;
      if (a.isOwn !== b.isOwn) return a.isOwn ? -1 : 1;
      if (b.partyCount !== a.partyCount) return b.partyCount - a.partyCount;
      return a.name.localeCompare(b.name);
    });
  }

  function applyMapDiplomacyRings() {
    if (!window.location.pathname.startsWith("/app/play")) return;
    const pane = document.querySelector(".leaflet-marker-pane");
    if (!pane) return;

    if (pane !== observedPane) {
      if (ringObserver) ringObserver.disconnect();
      observedPane = pane;
      ringObserver = new MutationObserver(() => scheduleMapRings());
      ringObserver.observe(pane, { childList: true, subtree: true });
    }

    const mm = ensureMapMarks();
    const wraps = pane.querySelectorAll(".army-icon-wrap");
    if (!wraps.length) return;

    if (!mm.enabled) {
      wraps.forEach((w) => w.classList.remove(...RING_CLASSES));
      return;
    }

    const armies = state.data.snapshot?.armies || [];
    const byName = new Map();
    for (const a of armies) {
      if (!a || a.is_bandit || !a.name) continue;
      const key = String(a.name).trim().toLowerCase();
      if (!byName.has(key)) byName.set(key, []);
      byName.get(key).push(a);
    }

    for (const w of wraps) {
      const inner = w.querySelector("[title]");
      const rawTitle = (inner?.getAttribute("title") || "").trim().toLowerCase();
      let army = null;
      if (rawTitle) {
        const list = byName.get(rawTitle);
        if (list && list.length > 0) army = list[0];
        else {
          // Handle formatted titles like "Caravan · Name" or house prefix
          const hit = armies.find(
            (a) => a && !a.is_bandit && a.name && rawTitle.includes(String(a.name).trim().toLowerCase())
          );
          if (hit) army = hit;
        }
      }
      const tag = army ? resolveArmyRingTag(army) : null;
      w.classList.remove(...RING_CLASSES);
      if (tag) w.classList.add(`st-ring-${tag}`);
    }
  }

  function scheduleMapRings() {
    if (ringRaf) return;
    ringRaf = window.requestAnimationFrame(() => {
      ringRaf = 0;
      applyMapDiplomacyRings();
    });
  }

  // Passive background polling for Arrival & Enemy Radar alerts when enabled
  window.setInterval(() => {
    if (state.settings.alertsEnabled && isAppRoute() && !state.loading) {
      refreshMarket(true, true);
    }
  }, CFG.ALERT_POLL_MS);

  // Keep map rings synced after SPA transitions onto /app/play
  window.setInterval(() => {
    if (window.location.pathname.startsWith("/app/play") && state.data.snapshot?.armies?.length) {
      applyMapDiplomacyRings();
    }
  }, 1800);

  // =========================================================================
  // TAB 1: 💰 TRADE (Hero + Autopilot + Demand-Split + Pack Animals)
  // =========================================================================

  function renderAutopilotBar() {
    if (!state.settings.showAutopilot) return "";
    const auto = state.computed.autopilot;
    if (!auto) return "";

    let stepText = "";
    let actionHtml = "";

    if (auto.phase === "TRANSIT") {
      const etaLabel = auto.arrivalAt ? fmtCountdown(auto.arrivalAt) : "…";
      stepText = tr("autoTransit", escapeHtml(auto.destName), escapeHtml(etaLabel));
      if (auto.destId) {
        actionHtml = `<a class="st-btn st-btn-xs" href="/app/play?selectedNode=${encodeURIComponent(auto.destId)}">${escapeHtml(tr("onMapBtn"))}</a>`;
      }
    } else if (auto.phase === "SELL_HERE") {
      stepText = tr("autoStepSell", escapeHtml(auto.goodName), auto.qty, escapeHtml(auto.townName), fmtGold(auto.amount));
      actionHtml = `<button class="st-btn st-btn-xs st-btn-primary" data-prefill-sell="${escapeHtml(auto.goodName)}" data-sell-qty="${auto.qty}" data-sell-idx="0">${escapeHtml(tr("autoDoBtn"))}</button>`;
    } else if (auto.phase === "MOVE_TO_SELL") {
      stepText = tr("autoStepMoveSell", escapeHtml(auto.townName), escapeHtml(auto.goodName), auto.qty, fmtHours(auto.hours));
      actionHtml = `<a class="st-btn st-btn-xs st-btn-primary" href="/app/play?selectedNode=${encodeURIComponent(auto.townId)}">${escapeHtml(tr("autoDoBtn"))}</a>`;
    } else if (auto.phase === "BUY_HERE") {
      stepText = tr("autoStepBuyHere", escapeHtml(auto.goodName), auto.qty, escapeHtml(auto.toName), fmtGold(auto.profit));
      actionHtml = `<button class="st-btn st-btn-xs st-btn-primary" data-prefill-buy="${auto.qty}" data-town-name="${escapeHtml(auto.fromName)}" data-town-id="${escapeHtml(auto.fromId)}">${escapeHtml(tr("autoDoBtn"))}</button>`;
    } else if (auto.phase === "MOVE_TO_BUY") {
      stepText = tr("autoStepMoveBuy", escapeHtml(auto.fromName), escapeHtml(auto.goodName), fmtGold(auto.profit));
      actionHtml = `<a class="st-btn st-btn-xs st-btn-primary" href="/app/play?selectedNode=${encodeURIComponent(auto.fromId)}">${escapeHtml(tr("autoDoBtn"))}</a>`;
    }

    return `
      <div class="st-autopilot-bar">
        <div style="min-width:0;">
          <div class="st-section-label" style="color:#ecc680;">${escapeHtml(tr("autoTitle"))}</div>
          <div style="color:#f3e7d3;">${stepText}</div>
        </div>
        ${actionHtml}
      </div>
    `;
  }

  function renderPackAndSplitTips(forHere) {
    const parts = [];
    if (forHere && state.computed.splitAdvice) {
      const sp = state.computed.splitAdvice;
      parts.push(
        `<div class="st-subtip">${tr(
          "splitTip",
          sp.totalQty,
          sp.q1,
          escapeHtml(sp.town1Name),
          sp.q2,
          escapeHtml(sp.town2Name),
          fmtGold(sp.combinedProfit)
        )} <button class="st-btn st-btn-xs" style="margin-left:4px;" data-prefill-buy="${sp.totalQty}" data-town-name="${escapeHtml(getLocationLabel())}" data-town-id="${escapeHtml(getCurrentNodeId() || "")}">${escapeHtml(tr("prefillBuyShort", sp.totalQty))}</button></div>`
      );
    }

    const pk = state.computed.packAdvice;
    if (pk) {
      const donkeyItem = state.data.catalog.find((i) => i.purchasable && i.isDonkey);
      const addDonkeyBtn = donkeyItem
        ? ` <button class="st-btn st-btn-xs" data-add-donkeys="${pk.donkeys}" data-donkey-key="${escapeHtml(donkeyItem.itemKey)}" data-donkey-name="${escapeHtml(donkeyItem.name)}">${escapeHtml(tr("packAddBtn", pk.donkeys))}</button>`
        : "";
      parts.push(
        `<div class="st-subtip">${tr(
          "packTip",
          pk.oldSpeedPct,
          pk.donkeys,
          fmtGold(pk.cost),
          pk.newSpeedPct,
          pk.savedMin
        )}${addDonkeyBtn}</div>`
      );
    }
    return parts.join("");
  }

  function renderTradeHeroAdvice() {
    const inv = state.computed.inventoryAdvice;
    const hereRoutes = state.computed.currentRoutes;
    const topRoutes = state.computed.routes;

    if (inv.length > 0 && state.tradeView !== "hold") {
      const first = inv[0];
      const bestDest = first.topDestinations[0];
      if (bestDest) {
        return `
          <div class="st-hero">
            <div class="st-row">
              <span class="st-hero-kicker">${escapeHtml(tr("heroHoldKicker", inv.length))}</span>
              <button class="st-btn st-btn-xs" data-trade-view="hold">${escapeHtml(tr("heroHoldBtn"))}</button>
            </div>
            <div class="st-hero-text">
              ${tr(
                "heroHoldText",
                escapeHtml(first.goodName),
                first.quantity,
                escapeHtml(bestDest.townName),
                fmtGold(bestDest.totalSale),
                fmtHours(bestDest.travelHours)
              )}
            </div>
          </div>
        `;
      }
    }

    if (hereRoutes.length > 0) {
      const best = hereRoutes[0];
      return `
        <div class="st-hero">
          <div class="st-hero-kicker">${escapeHtml(tr("heroHereKicker"))}</div>
          <div class="st-hero-text">
            ${tr(
              "heroHereText",
              escapeHtml(best.goodName),
              best.qty,
              fmtGold(best.totalCost),
              escapeHtml(best.toName),
              fmtGold(best.totalProfit),
              fmtHours(best.tradeHours)
            )}
          </div>
          ${renderPackAndSplitTips(true)}
          <div class="st-row" style="justify-content:flex-end;">
            <button class="st-btn st-btn-xs st-btn-primary" data-prefill-buy="${best.qty}" data-town-name="${escapeHtml(best.fromName)}" data-town-id="${escapeHtml(best.fromId)}">${escapeHtml(tr("prefillBuyHeroBtn", best.qty))}</button>
            <a class="st-btn st-btn-xs" href="/app/play?selectedNode=${encodeURIComponent(best.toId)}">${escapeHtml(tr("townOnMapBtn", best.toName))}</a>
          </div>
        </div>
      `;
    }

    if (topRoutes.length > 0) {
      const best = topRoutes[0];
      return `
        <div class="st-hero">
          <div class="st-hero-kicker">${escapeHtml(tr("heroAllKicker"))}</div>
          <div class="st-hero-text">
            ${tr(
              "heroAllText",
              escapeHtml(best.fromName),
              escapeHtml(best.goodName),
              best.qty,
              escapeHtml(best.toName),
              fmtGold(best.totalProfit),
              fmtGold(best.goldPerHour)
            )}
          </div>
          ${renderPackAndSplitTips(false)}
        </div>
      `;
    }

    return "";
  }

  function buildSimpleRouteBadges(r) {
    const b = [];
    if (r.isFromCurrent) b.push(`<span class="st-badge st-badge-here">${escapeHtml(tr("badgeHere"))}</span>`);
    if (r.demandedHere) b.push(`<span class="st-badge st-badge-demand">${escapeHtml(tr("badgeDemand"))}</span>`);
    if (r.fromHostile || r.toHostile) b.push(`<span class="st-badge st-badge-danger">${escapeHtml(tr("badgeHostile"))}</span>`);
    const enemyTroops = (r.fromDanger?.hostileTroops || 0) + (r.toDanger?.hostileTroops || 0);
    const bandits = (r.fromDanger?.bandits || 0) + (r.toDanger?.bandits || 0);
    if (enemyTroops > 0) b.push(`<span class="st-badge st-badge-danger">${escapeHtml(tr("badgeEnemies", enemyTroops))}</span>`);
    else if (bandits > 0) b.push(`<span class="st-badge st-badge-warn">${escapeHtml(tr("badgeBandits", bandits))}</span>`);
    if (r.toDemandPct < 25) b.push(`<span class="st-badge st-badge-warn">${escapeHtml(tr("badgeLowDemand", r.toDemandPct))}</span>`);
    return b.join("");
  }

  function renderCleanRouteCard(r) {
    const badgesHtml = buildSimpleRouteBadges(r);
    const totalTimeLabel =
      state.settings.includeApproachTime && r.approachHours > 0.05
        ? tr("routeApproachNote", fmtHours(r.effectiveHours), fmtHours(r.approachHours), escapeHtml(r.fromName))
        : fmtHours(r.tradeHours);

    const actionBtn = r.isFromCurrent
      ? `<button class="st-btn st-btn-xs st-btn-primary" data-prefill-buy="${r.qty}" data-town-name="${escapeHtml(r.fromName)}" data-town-id="${escapeHtml(r.fromId)}">${escapeHtml(tr("prefillBuyShort", r.qty))}</button>`
      : `<button class="st-btn st-btn-xs" data-select-town="${escapeHtml(r.fromId)}" data-town-name="${escapeHtml(r.fromName)}">${escapeHtml(tr("openInMarket"))}</button>`;

    const detailsLine1 =
      tr("detailsBuyAvg", fmtGoldExact(r.buyUnitAvg)) +
      (r.surchargePct > 0.5 ? escapeHtml(tr("detailsSurcharge", r.surchargePct.toFixed(1))) : "") +
      escapeHtml(tr("detailsTax", r.fromTax));

    const detailsLine2 =
      tr("detailsSellAvg", fmtGoldExact(r.sellUnitAvg)) +
      (r.toDiscountPct > 0.5 ? escapeHtml(tr("detailsDiscount", r.toDiscountPct.toFixed(1))) : "") +
      escapeHtml(tr("detailsDemandPct", r.toDemandPct));

    const detailsLine3 =
      tr("detailsRoi", r.roiPct.toFixed(0)) +
      (state.data.speed
        ? escapeHtml(tr("detailsSpeed", r.loadedSpeedPct)) +
          (r.extraHorsesNeeded > 0 ? escapeHtml(tr("detailsHorsesNeed", r.extraHorsesNeeded)) : "")
        : "");

    return `
      <div class="st-card ${r.isFromCurrent ? "st-card-current" : ""} ${r.fromHostile || r.toHostile ? "st-card-hostile" : ""}">
        <div class="st-row">
          <div class="st-route-title">${escapeHtml(r.fromName)} → ${escapeHtml(r.toName)}</div>
          <div class="st-profit-big">+${fmtGold(r.totalProfit)} <span class="st-muted" style="font-weight:600;">(${fmtGold(r.goldPerHour)}/h)</span></div>
        </div>
        <div class="st-action-line">
          ${tr("routeBuySellLine", escapeHtml(r.goodName), r.qty, fmtGold(r.totalCost), fmtGold(r.totalRevenue))}
        </div>
        <div class="st-muted">${escapeHtml(tr("routeTimeLine", totalTimeLabel))}</div>
        ${badgesHtml ? `<div class="st-badges">${badgesHtml}</div>` : ""}
        <details class="st-more">
          <summary>${escapeHtml(tr("detailsSummary"))}</summary>
          <div class="st-more-body">
            ${detailsLine1}<br/>
            ${detailsLine2}<br/>
            ${detailsLine3}
          </div>
        </details>
        <div class="st-row" style="justify-content:flex-end;gap:5px;">
          ${actionBtn}
          <a class="st-btn st-btn-xs" href="/app/play?selectedNode=${encodeURIComponent(r.toId)}">${escapeHtml(tr("onMapBtn"))}</a>
        </div>
      </div>
    `;
  }

  function renderVillagesSection() {
    if (!state.computed.villageRoutes.length) {
      return `<div class="st-card"><span class="st-muted">${escapeHtml(tr("noVillages"))}</span></div>`;
    }
    return state.computed.villageRoutes
      .slice(0, 8)
      .map(
        (v) => `
        <div class="st-card ${v.isHere ? "st-card-current" : ""}">
          <div class="st-row">
            <div class="st-route-title">🏘 ${escapeHtml(v.villageName)} → ${escapeHtml(v.toName)}</div>
            <div class="st-profit-big">+${fmtGold(v.totalProfit)} <span class="st-muted">(${fmtGold(v.goldPerHour)}/h)</span></div>
          </div>
          <div class="st-action-line">
            ${tr("villageRawLine", escapeHtml(v.goodName), v.qty, fmtGoldExact(v.buyUnit), fmtGoldExact(v.sellUnit))}
          </div>
          <div class="st-row">
            <span class="st-muted">${escapeHtml(tr("villageMeta", fmtHours(v.effectiveHours), v.stock))}</span>
            <a class="st-btn st-btn-xs" href="/app/play?selectedNode=${encodeURIComponent(v.villageId)}">${escapeHtml(tr("toVillageBtn"))}</a>
          </div>
        </div>
      `
      )
      .join("");
  }

  function renderChainsView() {
    if (!state.computed.chains.length) {
      return `<div class="st-empty">${escapeHtml(tr("emptyChains"))}</div>`;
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
              <div class="st-profit-big">+${fmtGold(c.totalProfit)} <span class="st-muted">(${fmtGold(c.goldPerHour)}/h)</span></div>
            </div>
            <div class="st-badges">
              ${c.isFromCurrent ? `<span class="st-badge st-badge-here">${escapeHtml(tr("badgeStartHere"))}</span>` : ""}
              ${c.isRoundTrip ? `<span class="st-badge st-badge-demand">${escapeHtml(tr("badgeRoundTrip"))}</span>` : ""}
              <span class="st-badge">${escapeHtml(tr("badgeCycleTime", fmtHours(c.totalHours)))}</span>
            </div>
            <div class="st-chain-step">
              <div>${tr("chainStep1", escapeHtml(l1.fromName), escapeHtml(l1.goodName), l1.qty, escapeHtml(l1.toName), fmtGold(l1.totalProfit))}</div>
            </div>
            <div class="st-chain-step">
              <div>${tr("chainStep2", escapeHtml(l2.fromName), escapeHtml(l2.goodName), l2.qty, escapeHtml(l2.toName), fmtGold(l2.profit))}</div>
            </div>
            <div class="st-row">
              <span class="st-muted">${tr("chainEndGold", fmtGold(c.endGold))}</span>
              <div style="display:flex;gap:5px;">
                ${
                  c.isFromCurrent
                    ? `<button class="st-btn st-btn-xs st-btn-primary" data-prefill-buy="${l1.qty}" data-town-name="${escapeHtml(l1.fromName)}" data-town-id="${escapeHtml(l1.fromId)}">${escapeHtml(tr("chainPrefillStep1", l1.qty))}</button>`
                    : `<a class="st-btn st-btn-xs" href="/app/play?selectedNode=${encodeURIComponent(l1.fromId)}">${escapeHtml(tr("onMapBtn"))}</a>`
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
          <strong>${escapeHtml(tr("caravanCardTitle"))}</strong>
          <span class="st-muted">${tr("nextRefreshIn", escapeHtml(cycleLeft))}</span>
        </div>
        ${
          hasCharter
            ? `<div class="st-profit">${escapeHtml(tr("caravanActive"))}</div>`
            : `
          <div class="st-muted">${tr("caravanSaveLeft", charterCost, fmtGold(rem))}</div>
          <div class="st-progress"><div class="st-progress-bar" style="width:${pct}%"></div></div>
        `
        }
      </div>
    `;

    if (!state.computed.inventoryAdvice.length) {
      return caravanCard + `<div class="st-empty">${escapeHtml(tr("emptyHold"))}</div>`;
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
                  <a class="st-link" href="/app/play?selectedNode=${encodeURIComponent(d.townId)}">${escapeHtml(d.townName)}</a>${d.isCurrent ? escapeHtml(tr("hereParen")) : ""}
                  ${d.demandedHere ? ` <span class="st-badge st-badge-demand">🔥</span>` : ""}
                </td>
                <td style="text-align:right;font-weight:700;">${fmtGold(d.totalSale)}</td>
                <td style="text-align:right;" class="${deltaCls}">${d.isCurrent || item.sellHereQty === 0 ? "—" : (delta >= 0 ? "+" : "") + fmtGold(delta)}</td>
                <td style="text-align:right;" class="st-muted">${d.isCurrent ? escapeHtml(tr("hereWord")) : fmtHours(d.travelHours)}</td>
              </tr>
            `;
          })
          .join("");

        const sellHereBtn =
          !item.isLocalExport && item.sellHereQty > 0
            ? `<button class="st-btn st-btn-xs" data-prefill-sell="${escapeHtml(item.goodName)}" data-sell-qty="${item.sellHereQty}" data-sell-idx="${mySellIdx}">${escapeHtml(tr("sellHereBtn", item.sellHereQty, fmtGold(item.sellHereTotal)))}</button>`
            : "";

        return `
          <div class="st-card">
            <div class="st-row">
              <div class="st-route-title">📦 ${escapeHtml(item.goodName)} ×${item.quantity}</div>
              <span class="st-muted">${item.isLocalExport ? escapeHtml(tr("localExportHold")) : item.sellHereQty > 0 ? escapeHtml(tr("sellHereGives", fmtGold(item.sellHereTotal))) : ""}</span>
            </div>
            <div class="st-muted">${escapeHtml(tr("bestSellDestCaption"))}</div>
            <table class="st-mini-table"><tbody>${rows}</tbody></table>
            ${sellHereBtn ? `<div class="st-row" style="justify-content:flex-end;">${sellHereBtn}</div>` : ""}
          </div>
        `;
      })
      .join("");

    return caravanCard + cards;
  }

  function renderPairCheckerCard() {
    const towns = [...state.data.townMap.values()].sort((a, b) => a.name.localeCompare(b.name));
    if (towns.length < 2) return "";

    if (!state.pairFromId || !state.data.townMap.has(state.pairFromId)) {
      const curId = getCurrentNodeId();
      state.pairFromId = curId && state.data.townMap.has(curId) ? curId : towns[0].id;
    }
    if (!state.pairToId || !state.data.townMap.has(state.pairToId)) {
      const alt = towns.find((t) => t.id !== state.pairFromId) || towns[1];
      state.pairToId = alt.id;
    }

    const optsHtml = (selectedId) =>
      towns
        .map(
          (t) =>
            `<option value="${escapeHtml(t.id)}" ${t.id === selectedId ? "selected" : ""}>${escapeHtml(t.name)}</option>`
        )
        .join("");

    const refSettings = state.data.reference?.settings || [];
    const dishonourPct = OPT.getDishonourSurchargePct(state.data.snapshot?.viewer?.honour ?? 0, refSettings);
    const goldPrecision2 = state.data.snapshot?.viewer ? state.data.snapshot.viewer.gold_precision === 2 : true;
    const townPricingActive =
      state.data.overview?.town_price_version === 1 ||
      refSettings.some((s) => s.key === "town_price_version" && s.numeric_value === 1);

    const res = OPT.evaluatePairRoute({
      fromId: state.pairFromId,
      toId: state.pairToId,
      townMap: state.data.townMap,
      goodById: state.data.goodById,
      townPricesById: state.data.townPricesById,
      distEngine: state.data.distEngine,
      budget: getEffectiveBudget(),
      speedState: state.data.speed,
      refSettings,
      dishonourPct,
      goldPrecision2,
      townPricingActive
    });

    let resultHtml = "";
    if (!res || res.sameTown) {
      resultHtml = `<div class="st-muted">${escapeHtml(tr("pairSameTown"))}</div>`;
    } else if (res.unavailable) {
      resultHtml = `<div class="st-muted">${escapeHtml(tr("pairUnavailable", res.goodName, res.fromName, res.toName))}</div>`;
    } else {
      const isGood = res.netPerUnit > 0;
      const badgeText = isGood
        ? tr("pairProfitBadge", fmtGoldExact(res.netPerUnit))
        : tr("pairLossBadge", fmtGoldExact(res.netPerUnit));
      resultHtml = `
        <div class="st-subtip" style="border-color:${isGood ? "rgba(110,231,160,0.45)" : "rgba(248,113,113,0.48)"};">
          <div class="st-row">
            <strong>${escapeHtml(res.goodName)}</strong>
            <span class="st-badge ${isGood ? "st-badge-demand" : "st-badge-danger"}">${escapeHtml(badgeText)}</span>
          </div>
          <div>${tr("pairBuyLine", escapeHtml(res.fromName), fmtGoldExact(res.buyUnitFirst), res.stock, res.stockCap)}</div>
          <div>${tr("pairSellLine", escapeHtml(res.toName), fmtGoldExact(res.sellUnitFirst), res.toDemand, res.toDemandCap)}</div>
          <div style="margin-top:3px;">
            ${
              res.profitable
                ? tr("pairOptLine", escapeHtml(res.goodName), res.qty, fmtGold(res.totalProfit), fmtHours(res.travelHours))
                : `<span class="st-loss">${escapeHtml(tr("pairZeroLine"))}</span>`
            }
          </div>
        </div>
      `;
    }

    return `
      <details class="st-details" id="st-pair-details" ${state.pairOpen ? "open" : ""}>
        <summary>${escapeHtml(tr("pairTitle"))}</summary>
        <div class="st-details-body">
          <div style="display:grid;grid-template-columns:1fr auto 1fr;gap:5px;align-items:end;">
            <div class="st-field">
              <label for="st-pair-from">${escapeHtml(tr("pairFrom"))}</label>
              <select id="st-pair-from">${optsHtml(state.pairFromId)}</select>
            </div>
            <button type="button" id="st-pair-swap" class="st-btn st-btn-xs" style="height:29px;margin-bottom:1px;" title="Swap">${escapeHtml(tr("pairSwap"))}</button>
            <div class="st-field">
              <label for="st-pair-to">${escapeHtml(tr("pairTo"))}</label>
              <select id="st-pair-to">${optsHtml(state.pairToId)}</select>
            </div>
          </div>
          ${resultHtml}
        </div>
      </details>
    `;
  }

  function renderTradeTab() {
    const view = state.tradeView === "auto" ? "all" : state.tradeView;
    const holdCount = state.computed.inventoryAdvice.length;

    const pills = `
      <div class="st-pills">
        <button class="st-pill ${view === "here" ? "st-active" : ""}" data-trade-view="here">${escapeHtml(tr("pillHere", state.computed.currentRoutes.length))}</button>
        <button class="st-pill ${view === "all" ? "st-active" : ""}" data-trade-view="all">${escapeHtml(tr("pillAll"))}</button>
        <button class="st-pill ${view === "chains" ? "st-active" : ""}" data-trade-view="chains">${escapeHtml(tr("pillChains"))}</button>
        <button class="st-pill ${view === "hold" ? "st-active" : ""}" data-trade-view="hold">${escapeHtml(tr("pillHold", holdCount))}</button>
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
          <span class="st-muted">${escapeHtml(
            view === "here"
              ? tr("goodsFromTown", getLocationLabel())
              : tr("bestSingleTrips", list.length)
          )}</span>
          <label class="st-checkbox" style="font-size:11px;">
            <input type="checkbox" id="st-toggle-villages" ${state.settings.showVillages ? "checked" : ""} />
            <span>${escapeHtml(tr("villagesToggle", state.computed.villageRoutes.length))}</span>
          </label>
        </div>
      `;

      const routesHtml = list.length
        ? list.slice(0, 14).map(renderCleanRouteCard).join("")
        : view === "here"
        ? `<div class="st-empty">${tr("emptyHereRoutes")}</div>`
        : `<div class="st-empty">${escapeHtml(tr("emptyAllRoutes"))}</div>`;

      const villagesHtml = state.settings.showVillages
        ? `<div class="st-section-label">${escapeHtml(tr("villagesHeader"))}</div>` + renderVillagesSection()
        : "";

      content = villageToggle + villagesHtml + routesHtml;
    }

    return renderAutopilotBar() + renderTradeHeroAdvice() + pills + renderPairCheckerCard() + content;
  }

  // =========================================================================
  // TAB 2: ⚔ ARMY (Clan Forces by Town + Culture/Vigor Filters + Discord Share)
  // =========================================================================

  function renderClanForcesCard() {
    const cf = state.computed.clanForces;
    if (!cf || state.isGuest) return "";
    if (!cf.hasClan) return "";
    if (!cf.towns.length) return "";

    const here = cf.currentTown;
    const hereHtml = here
      ? `<div class="st-action-line">
          ${tr("clanHereBanner", escapeHtml(here.nodeName), here.squadCount, here.soldierCount)}
          ${here.incomingSquads > 0 ? `<span class="st-good-name">${escapeHtml(tr("clanIncomingShort", here.incomingSquads, here.incomingSoldiers))}</span>` : ""}
          ${here.garrisonTroops > 0 ? `<span class="st-muted">${escapeHtml(tr("clanGarrisonShort", here.garrisonTroops))}</span>` : ""}
        </div>`
      : "";

    const townRows = cf.towns
      .slice(0, 12)
      .map((t) => {
        const squadLines = [
          ...t.squads.map(
            (sq) =>
              `<div class="st-muted">• ${escapeHtml(tr("clanSquadRow", sq.name, sq.troops))}${sq.isYou ? `<strong class="st-profit">${escapeHtml(tr("clanYouTag"))}</strong>` : ""}</div>`
          ),
          ...t.incomingList.map(
            (sq) =>
              `<div class="st-muted">• ${escapeHtml(tr("clanSquadRow", sq.name, sq.troops))}${escapeHtml(tr("clanEnRouteTag", sq.arrivalAt ? fmtCountdown(sq.arrivalAt) : "…"))}</div>`
          )
        ].join("");

        return `
          <tr>
            <td>
              <a class="st-link" href="/app/play?selectedNode=${encodeURIComponent(t.nodeId)}">${escapeHtml(t.nodeName)}</a>
              ${t.isCurrent ? ` <span class="st-badge st-badge-here">${escapeHtml(tr("hereWord"))}</span>` : ""}
              ${t.underSiege ? ` <span class="st-badge st-badge-danger">⚔</span>` : ""}
              ${squadLines ? `<details class="st-more"><summary>${t.squadCount} ⚔${t.incomingSquads > 0 ? ` +${t.incomingSquads} →` : ""}</summary><div class="st-more-body">${squadLines}</div></details>` : ""}
            </td>
            <td style="text-align:right;white-space:nowrap;vertical-align:top;">
              <strong class="st-profit">${t.soldierCount}</strong>
              ${t.incomingSoldiers > 0 ? `<span class="st-good-name"> (+${t.incomingSoldiers})</span>` : ""}
              ${t.garrisonTroops > 0 ? `<div class="st-muted">+${t.garrisonTroops} gar.</div>` : ""}
            </td>
          </tr>
        `;
      })
      .join("");

    return `
      <div class="st-card">
        <div class="st-row">
          <div class="st-route-title">${escapeHtml(tr("clanCardTitle"))}</div>
          <span class="st-badge st-badge-culture">${escapeHtml(tr("clanTotalSummary", cf.totalSquads, cf.totalSoldiers))}</span>
        </div>
        ${hereHtml}
        <details class="st-more" ${here && here.squadCount > 1 ? "" : ""}>
          <summary>${escapeHtml(tr("clanShowAllTowns", cf.towns.length))}</summary>
          <div class="st-more-body">
            <table class="st-mini-table"><tbody>${townRows}</tbody></table>
          </div>
        </details>
      </div>
    `;
  }

  function renderArmyStatusCard() {
    const r = state.computed.readiness;
    if (!r) {
      return `<div class="st-card"><span class="st-muted">${escapeHtml(tr("armyLoginHint"))}</span></div>`;
    }

    const classPills = r.byClass
      .map((c) => {
        const localizedRole = tr(`role_${c.id}`) !== `role_${c.id}` ? tr(`role_${c.id}`) : c.label;
        return `
          <div class="st-class-pill ${c.count > 0 ? "st-has-units" : ""}">
            <span>${escapeHtml(localizedRole)}</span>
            <strong class="${c.count > 0 ? "st-profit" : "st-muted"}">${c.count}</strong>
          </div>
        `;
      })
      .join("");

    const hintHtml = r.bottlenecks.length
      ? `<div class="st-muted" style="color:#fcd34d;">${escapeHtml(tr("missingGear", r.bottlenecks.slice(0, 3).join(" · ")))}</div>`
      : `<div class="st-muted" style="color:#86efac;">${escapeHtml(tr("allEquipped"))}</div>`;

    return `
      <div class="st-card ${r.armedSoldiers >= r.soldiers && r.soldiers > 0 ? "st-card-current" : ""}">
        <div class="st-row">
          <div class="st-route-title">${escapeHtml(tr("readyTitle"))}</div>
          <span class="${r.readinessPct >= 100 ? "st-profit-big" : r.readinessPct >= 50 ? "st-good-name" : "st-loss"}" style="font-weight:800;">
            ${escapeHtml(tr("readyCount", r.armedSoldiers, r.soldiers))}
          </span>
        </div>
        <div class="st-progress"><div class="st-progress-bar" style="width:${Math.min(100, r.readinessPct)}%"></div></div>
        <div class="st-class-grid">${classPills}</div>
        ${hintHtml}
      </div>
    `;
  }

  function renderCultureChipBar() {
    const avail = state.data.availableCultures || [];
    if (!avail.length) return "";
    const selected = new Set(state.armyPlan.cultures || []);

    const chips = [
      `<button type="button" class="st-btn st-btn-chip ${selected.size === 0 ? "st-chip-active" : ""}" data-culture-clear="1">${escapeHtml(tr("cultureAllChip"))}</button>`,
      ...avail.map(
        (c) =>
          `<button type="button" class="st-btn st-btn-chip ${selected.has(c.key) ? "st-chip-active" : ""}" data-culture-toggle="${escapeHtml(c.key)}">${escapeHtml(cultName(c.key))} <span class="st-muted">(${c.count})</span></button>`
      )
    ].join("");

    return `
      <div class="st-field" style="margin-top:4px;">
        <label>${escapeHtml(tr("cultureBarLabel"))}</label>
        <div class="st-culture-strip">${chips}</div>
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
    const cultWarn =
      opt.cultureFallbackSlots && opt.cultureFallbackSlots.length > 0
        ? `<div class="st-info">${escapeHtml(tr("cultureFallbackWarn", opt.cultureFallbackSlots.join(", ")))}</div>`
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
            ${l.ownedUsed > 0 ? `<span class="st-muted">${escapeHtml(tr("ownedAlreadyNote", l.ownedUsed))}</span>` : ""}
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
        const roleLabel = tr(`role_${rr.roleId}`) !== `role_${rr.roleId}` ? tr(`role_${rr.roleId}`) : rr.roleTitle;
        const lines = rr.items
          .map((sl) => {
            const cTag = sl.item.culture ? ` [${cultName(sl.item.culture)}]` : "";
            return `<div class="st-muted">• ${escapeHtml(sl.slotLabel)}: <strong style="color:#eee2cc;">${escapeHtml(sl.item.name)}${escapeHtml(cTag)}</strong> (${fmtGold(sl.item.price * (sl.mult || 1))} · ${escapeHtml(sl.summary)})</div>`;
          })
          .join("");
        return `
          <div style="margin-top:6px;">
            <div><strong>${escapeHtml(roleLabel)} ×${rr.count}</strong> — <span class="st-good-name">${escapeHtml(tr("perFighterCost", fmtGold(rr.kitUnitCost)))}</span></div>
            ${lines}
          </div>
        `;
      })
      .join("");

    const importHtml = state.importBoxOpen
      ? `
        <div class="st-import-box">
          <input id="st-import-input" type="text" placeholder="${escapeHtml(tr("importPromptPlaceholder"))}" />
          <button id="st-import-apply" class="st-btn st-btn-xs st-btn-primary">${escapeHtml(tr("importApplyBtn"))}</button>
        </div>
      `
      : "";

    return `
      ${scaleBanner}
      ${cultWarn}
      ${warnHtml}
      <div class="st-card ${!opt.overBudget ? "st-card-current" : "st-card-hostile"}">
        <div class="st-row">
          <div class="st-route-title">${escapeHtml(tr("planTitle", opt.totalFighters))}</div>
          <div class="${opt.overBudget ? "st-loss" : "st-profit-big"}">${fmtGold(opt.totalSpend)}</div>
        </div>
        <div class="st-muted">
          ${tr("planLeftover", fmtGold(opt.remainingGold))}
          ${opt.supportBuyCost > 0 ? escapeHtml(tr("planInclSupport", fmtGold(opt.supportBuyCost))) : ""}
          ${opt.recruitCount > 0 ? escapeHtml(tr("planInclHire", opt.recruitCount, fmtGold(opt.recruitCost))) : ""}
          ${opt.dailyUpkeepGold > 0 ? escapeHtml(tr("planUpkeep", opt.dailyUpkeepGold)) : ""}
        </div>

        <button id="st-save-preset-buy" class="st-btn st-btn-primary st-btn-lg">
          ${escapeHtml(tr("step1SaveBtn", toBuyLines.length))}
        </button>

        <div class="st-steps-box">
          ${tr("stepsHowTo", escapeHtml(state.presetCustomName))}
        </div>

        <div class="st-row" style="margin-top:2px;">
          <span class="st-section-label">${escapeHtml(tr("whatToBuyLabel", toBuyLines.length))}</span>
          <div style="display:flex;gap:4px;">
            <button id="st-discord-share" class="st-btn st-btn-xs">${escapeHtml(tr("discordShareBtn"))}</button>
            <button id="st-toggle-import" class="st-btn st-btn-xs">${escapeHtml(tr("importCodeBtn"))}</button>
            ${shopRows ? `<button id="st-copy-shop" class="st-btn st-btn-xs">${escapeHtml(tr("copyTextBtn"))}</button>` : ""}
          </div>
        </div>
        ${importHtml}

        ${
          shopRows
            ? `<table class="st-mini-table"><tbody>${shopRows}</tbody></table>`
            : `<div class="st-profit">${escapeHtml(tr("nothingToBuy"))}</div>`
        }

        <details class="st-more" style="margin-top:4px;">
          <summary>${escapeHtml(tr("viewFullKitSummary"))}</summary>
          <div class="st-more-body">
            ${roleBreakdownHtml}
            <div class="st-row" style="margin-top:8px;gap:6px;">
              <input id="st-preset-name" type="text" maxlength="48" value="${escapeHtml(state.presetCustomName)}" style="flex:1;padding:4px 7px;border-radius:5px;border:1px solid rgba(214,169,93,0.35);background:#150f0a;color:#f4e6c9;font-size:11px;" />
              <button id="st-save-preset-full" class="st-btn st-btn-xs">${escapeHtml(tr("saveFullNoDeduct"))}</button>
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
      { id: "myParty", label: tr("quickMyParty", curSoldiers) },
      { id: "solo", label: tr("quickSolo") },
      { id: "line20", label: tr("quickLine20") },
      { id: "antiPlate20", label: tr("quickAntiPlate20") },
      { id: "cav10", label: tr("quickCav10") }
    ];

    const chips = quickChoices
      .map(
        (c) =>
          `<button type="button" class="st-btn st-btn-chip ${qp === c.id ? "st-chip-active" : ""}" data-quick-preset="${escapeHtml(c.id)}">${escapeHtml(c.label)}</button>`
      )
      .join("");

    return `
      <div class="st-card">
        <div class="st-section-label">${escapeHtml(tr("quickStep1"))}</div>
        <div class="st-badges">${chips}</div>
        <div class="st-grid-2" style="margin-top:4px;">
          <div class="st-field">
            <label for="st-army-focus">${escapeHtml(tr("quickStep2"))}</label>
            <select id="st-army-focus">
              <option value="balanced" ${plan.combatFocus === "balanced" ? "selected" : ""}>${escapeHtml(tr("focusBalanced"))}</option>
              <option value="antiArmor" ${plan.combatFocus === "antiArmor" ? "selected" : ""}>${escapeHtml(tr("focusAntiArmor"))}</option>
              <option value="budgetMass" ${plan.combatFocus === "budgetMass" ? "selected" : ""}>${escapeHtml(tr("focusBudgetMass"))}</option>
              <option value="elite" ${plan.combatFocus === "elite" ? "selected" : ""}>${escapeHtml(tr("focusElite"))}</option>
            </select>
          </div>
          <div class="st-field">
            <label for="st-army-budget">${escapeHtml(tr("budgetLimitLabel", fmtGold(getLiveGold())))}</label>
            <input id="st-army-budget" type="number" min="0" step="50" placeholder="${escapeHtml(tr("budgetAllMy", Math.round(getLiveGold())))}" value="${escapeHtml(plan.budget)}" />
          </div>
        </div>
        ${renderCultureChipBar()}
      </div>
      ${renderArmyPurchaseResultBox(state.computed.armyOptimization)}
    `;
  }

  function renderSingleItemFinderMode() {
    const cf = state.armyPlan.catalogFilter;
    const list = state.computed.catalogRanking;
    const availCultures = state.data.availableCultures || [];
    const curVig = cf.vigorFilter || "all";
    const curCult = cf.culture || "all";

    const cultOptions = [
      `<option value="all" ${curCult === "all" ? "selected" : ""}>${escapeHtml(tr("cultureAllChip"))}</option>`,
      ...availCultures.map(
        (c) =>
          `<option value="${escapeHtml(c.key)}" ${curCult === c.key ? "selected" : ""}>${escapeHtml(cultName(c.key))} (${c.count})</option>`
      )
    ].join("");

    const vigOptions = [
      `<option value="all" ${curVig === "all" ? "selected" : ""}>${escapeHtml(tr("vigAll"))}</option>`,
      ...[1, 2, 3, 4, 5].map(
        (v) => `<option value="lte${v}" ${curVig === `lte${v}` ? "selected" : ""}>Vig ≤ ${v}</option>`
      ),
      ...[1, 2, 3, 4, 5, 6].map(
        (v) => `<option value="eq${v}" ${curVig === `eq${v}` ? "selected" : ""}>Vig = ${v}</option>`
      )
    ].join("");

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
                ${r.isPareto ? `<span class="st-badge st-badge-demand">${escapeHtml(tr("bestForPriceBadge"))}</span>` : ""}
                ${r.item.culture ? `<span class="st-badge st-badge-culture">🏛 ${escapeHtml(cultName(r.item.culture))}</span>` : ""}
                ${r.item.vigor != null ? `<span class="st-badge">Vig ${r.item.vigor}</span>` : ""}
                <span class="st-badge">${escapeHtml(tr("valPerGoldBadge", r.valuePerGold.toFixed(1)))}</span>
                ${r.item.ownedQty > 0 ? `<span class="st-badge st-badge-here">${escapeHtml(tr("inStockOwnedBadge", r.item.ownedQty))}</span>` : ""}
              </div>
              <button class="st-btn st-btn-xs st-btn-primary" data-add-item-key="${escapeHtml(r.item.itemKey)}" data-add-item-name="${escapeHtml(r.item.name)}">
                ${escapeHtml(tr("addPresetBtn", Math.max(1, Number(cf.addQty) || 1)))}
              </button>
            </div>
          </div>
        `
          )
          .join("")
      : `<div class="st-empty">${escapeHtml(tr("emptyCatalog"))}</div>`;

    return `
      <div class="st-card">
        <div class="st-grid-2">
          <div class="st-field">
            <label for="st-cat-slot">${escapeHtml(tr("catWhat"))}</label>
            <select id="st-cat-slot">
              <option value="one_handed" ${cf.category === "one_handed" ? "selected" : ""}>${escapeHtml(tr("slot1h"))}</option>
              <option value="two_handed" ${cf.category === "two_handed" ? "selected" : ""}>${escapeHtml(tr("slot2h"))}</option>
              <option value="polearm" ${cf.category === "polearm" ? "selected" : ""}>${escapeHtml(tr("slotPole"))}</option>
              <option value="bow" ${cf.category === "bow" ? "selected" : ""}>${escapeHtml(tr("slotBow"))}</option>
              <option value="arrows" ${cf.category === "arrows" ? "selected" : ""}>${escapeHtml(tr("slotArrows"))}</option>
              <option value="crossbow" ${cf.category === "crossbow" ? "selected" : ""}>${escapeHtml(tr("slotXbow"))}</option>
              <option value="bolts" ${cf.category === "bolts" ? "selected" : ""}>${escapeHtml(tr("slotBolts"))}</option>
              <option value="thrown" ${cf.category === "thrown" ? "selected" : ""}>${escapeHtml(tr("slotThrown"))}</option>
              <option value="shield" ${cf.category === "shield" ? "selected" : ""}>${escapeHtml(tr("slotShield"))}</option>
              <option value="head" ${cf.category === "head" ? "selected" : ""}>${escapeHtml(tr("slotHead"))}</option>
              <option value="body" ${cf.category === "body" ? "selected" : ""}>${escapeHtml(tr("slotBody"))}</option>
              <option value="armor_other" ${cf.category === "armor_other" ? "selected" : ""}>${escapeHtml(tr("slotArmorOther"))}</option>
              <option value="mounts" ${cf.category === "mounts" ? "selected" : ""}>${escapeHtml(tr("slotMounts"))}</option>
              <option value="horse_armour" ${cf.category === "horse_armour" ? "selected" : ""}>${escapeHtml(tr("slotHarness"))}</option>
              <option value="support_all" ${cf.category === "support_all" ? "selected" : ""}>${escapeHtml(tr("slotSupport"))}</option>
            </select>
          </div>
          <div class="st-field">
            <label for="st-cat-price">${escapeHtml(tr("catMaxPrice"))}</label>
            <input id="st-cat-price" type="number" min="1" max="1000" step="2" value="${Number(cf.maxPrice) || 60}" />
          </div>
        </div>
        <div class="st-grid-2">
          <div class="st-field">
            <label for="st-cat-culture">${escapeHtml(tr("catCulture"))}</label>
            <select id="st-cat-culture">${cultOptions}</select>
          </div>
          <div class="st-field">
            <label for="st-cat-vig">${escapeHtml(tr("catVig"))}</label>
            <select id="st-cat-vig">${vigOptions}</select>
          </div>
        </div>
        <div class="st-grid-2">
          <div class="st-field">
            <label for="st-cat-sort">${escapeHtml(tr("catSort"))}</label>
            <select id="st-cat-sort">
              <option value="pareto" ${cf.sortBy === "pareto" ? "selected" : ""}>${escapeHtml(tr("sortPareto"))}</option>
              <option value="rawPower" ${cf.sortBy === "rawPower" ? "selected" : ""}>${escapeHtml(tr("sortPower"))}</option>
              <option value="valuePerGold" ${cf.sortBy === "valuePerGold" ? "selected" : ""}>${escapeHtml(tr("sortValue"))}</option>
              <option value="cheapest" ${cf.sortBy === "cheapest" ? "selected" : ""}>${escapeHtml(tr("sortCheapest"))}</option>
              <option value="culture" ${cf.sortBy === "culture" ? "selected" : ""}>${escapeHtml(tr("sortCulture"))}</option>
            </select>
          </div>
          <div class="st-field">
            <label for="st-cat-dmg">${escapeHtml(tr("catDmg"))}</label>
            <select id="st-cat-dmg">
              <option value="all" ${cf.damageType === "all" ? "selected" : ""}>${escapeHtml(tr("dmgAll"))}</option>
              <option value="blunt" ${cf.damageType === "blunt" ? "selected" : ""}>${escapeHtml(tr("dmgBlunt"))}</option>
              <option value="pierce" ${cf.damageType === "pierce" ? "selected" : ""}>${escapeHtml(tr("dmgPierce"))}</option>
              <option value="cut" ${cf.damageType === "cut" ? "selected" : ""}>${escapeHtml(tr("dmgCut"))}</option>
            </select>
          </div>
        </div>
        <div class="st-row">
          <span class="st-muted">${escapeHtml(tr("catAddQty"))}</span>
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
        const roleLabel = tr(`role_${roleId}`) !== `role_${roleId}` ? tr(`role_${roleId}`) : def.title;
        const vigOpts = [1, 2, 3, 4, 5, 6]
          .map((v) => `<option value="${v}" ${Number(cfg.maxVigor) === v ? "selected" : ""}>Vig ≤ ${v}</option>`)
          .join("");
        return `
          <div class="st-role-row">
            <span>${escapeHtml(roleLabel)}</span>
            <input type="number" min="0" max="500" step="1" data-role-count="${escapeHtml(roleId)}" value="${Number(cfg.count) || 0}" />
            <select data-role-vigor="${escapeHtml(roleId)}">
              ${vigOpts}
            </select>
          </div>
        `;
      })
      .join("");

    const supportRows = ARMY.SUPPORT_SPECS.map((sp) => {
      const catItem = state.data.catalog.find((i) => i.purchasable && sp.match(i));
      const labelName = catItem ? catItem.name : sp.label;
      const priceStr = catItem ? fmtGold(catItem.price) : "—";
      const val = Math.max(0, Number(sup[sp.key]) || 0);
      return `
        <div class="st-support-row" title="${escapeHtml(sp.hint)}">
          <span>${escapeHtml(labelName)} <span class="st-muted">(${priceStr})</span></span>
          <input type="number" min="0" max="50" step="1" data-support-key="${escapeHtml(sp.key)}" value="${val}" />
        </div>
      `;
    }).join("");

    return `
      <div class="st-card">
        <div class="st-grid-2">
          <div class="st-field">
            <label for="st-army-budget">${escapeHtml(tr("budgetLimitLabel", fmtGold(getLiveGold())))}</label>
            <input id="st-army-budget" type="number" min="0" step="50" placeholder="${Math.round(getLiveGold()) || 500}" value="${escapeHtml(plan.budget)}" />
          </div>
          <div class="st-field">
            <label for="st-army-focus">${escapeHtml(tr("quickStep2"))}</label>
            <select id="st-army-focus">
              <option value="balanced" ${plan.combatFocus === "balanced" ? "selected" : ""}>${escapeHtml(tr("focusBalanced"))}</option>
              <option value="antiArmor" ${plan.combatFocus === "antiArmor" ? "selected" : ""}>${escapeHtml(tr("focusAntiArmor"))}</option>
              <option value="budgetMass" ${plan.combatFocus === "budgetMass" ? "selected" : ""}>${escapeHtml(tr("focusBudgetMass"))}</option>
              <option value="elite" ${plan.combatFocus === "elite" ? "selected" : ""}>${escapeHtml(tr("focusElite"))}</option>
            </select>
          </div>
        </div>

        ${renderCultureChipBar()}

        <div class="st-row" style="font-size:10.5px;color:#9c8a70;margin-top:2px;">
          <span>${escapeHtml(tr("proRolesHeader"))}</span>
          <span>${escapeHtml(tr("proCountVigHeader"))}</span>
        </div>
        <div class="st-role-grid">${roleRows}</div>

        <label class="st-checkbox">
          <input id="st-army-owned" type="checkbox" ${plan.useOwnedGear ? "checked" : ""} />
          <span>${escapeHtml(tr("chkOwned"))}</span>
        </label>
        <label class="st-checkbox">
          <input id="st-army-autoscale" type="checkbox" ${plan.autoScaleToBudget ? "checked" : ""} />
          <span>${escapeHtml(tr("chkAutoscale"))}</span>
        </label>
        <label class="st-checkbox">
          <input id="st-army-recruits" type="checkbox" ${plan.includeRecruits ? "checked" : ""} />
          <span>${escapeHtml(tr("chkRecruits", state.data.soldierPrices?.buy_unit_price ?? 30))}</span>
        </label>
        <label class="st-checkbox">
          <input id="st-army-dblammo" type="checkbox" ${plan.doubleAmmo ? "checked" : ""} />
          <span>${escapeHtml(tr("chkDoubleAmmo"))}</span>
        </label>
        <label class="st-checkbox">
          <input id="st-army-thrown" type="checkbox" ${plan.infantryThrown ? "checked" : ""} />
          <span>${escapeHtml(tr("chkThrown"))}</span>
        </label>

        <details class="st-details" id="st-adv-details" ${state.advancedOpen ? "open" : ""}>
          <summary>${escapeHtml(tr("advSummary"))}</summary>
          <div class="st-details-body">
            <div class="st-section-label">${escapeHtml(tr("supportSection"))}</div>
            ${supportRows}

            <div class="st-row" style="margin-top:4px;">
              <span class="st-section-label">${escapeHtml(tr("weightsSection"))}</span>
              <button type="button" class="st-btn st-btn-xs" id="st-reset-weights">${escapeHtml(tr("reset100"))}</button>
            </div>
            <div class="st-slider-row">
              <span>${escapeHtml(tr("wDps"))}</span>
              <input type="range" min="50" max="200" step="10" data-weight-key="dps" value="${Number(w.dps) || 100}" />
              <strong class="st-good-name" data-weight-val="dps">${Number(w.dps) || 100}%</strong>
            </div>
            <div class="st-slider-row">
              <span>${escapeHtml(tr("wSpeed"))}</span>
              <input type="range" min="50" max="200" step="10" data-weight-key="speedReach" value="${Number(w.speedReach) || 100}" />
              <strong class="st-good-name" data-weight-val="speedReach">${Number(w.speedReach) || 100}%</strong>
            </div>
            <div class="st-slider-row">
              <span>${escapeHtml(tr("wAcc"))}</span>
              <input type="range" min="50" max="200" step="10" data-weight-key="accuracyAmmo" value="${Number(w.accuracyAmmo) || 100}" />
              <strong class="st-good-name" data-weight-val="accuracyAmmo">${Number(w.accuracyAmmo) || 100}%</strong>
            </div>
            <div class="st-slider-row">
              <span>${escapeHtml(tr("wArmor"))}</span>
              <input type="range" min="50" max="200" step="10" data-weight-key="armor" value="${Number(w.armor) || 100}" />
              <strong class="st-good-name" data-weight-val="armor">${Number(w.armor) || 100}%</strong>
            </div>
          </div>
        </details>
      </div>
      ${renderArmyPurchaseResultBox(state.computed.armyOptimization)}
    `;
  }

  function renderMapClanMarksCard() {
    const mm = ensureMapMarks();
    const clans = getKnownClansForMarks();
    const search = (state.clanMarkSearch || "").trim().toLowerCase();
    const filtered = search
      ? clans.filter((c) => c.name.toLowerCase().includes(search))
      : clans.slice(0, 40);

    const rowsHtml = filtered.length
      ? filtered
          .map((c) => {
            const ov = mm.clanOverrides[c.id] || "";
            const effective = ov || (c.isOwn ? "friend" : state.data.stanceByFaction?.get(c.id) === "hostile" ? "enemy" : state.data.stanceByFaction?.get(c.id) === "ally" ? "ally" : "neutral");
            return `
              <div class="st-clan-mark-row">
                <span class="st-clan-mark-name" title="${escapeHtml(c.name)}">
                  <span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${escapeHtml(c.color)};margin-right:5px;"></span>
                  <strong>${escapeHtml(c.name)}</strong>${c.partyCount > 0 ? ` <span class="st-muted">(${c.partyCount})</span>` : ""}
                </span>
                <div class="st-mark-btns">
                  <button type="button" class="st-mark-dot ${effective === "enemy" ? "st-active" : ""}" data-mark-clan="${escapeHtml(c.id)}" data-mark-val="enemy" title="Enemy (Red)">🔴</button>
                  <button type="button" class="st-mark-dot ${effective === "friend" ? "st-active" : ""}" data-mark-clan="${escapeHtml(c.id)}" data-mark-val="friend" title="Friend (Green)">🟢</button>
                  <button type="button" class="st-mark-dot ${effective === "ally" ? "st-active" : ""}" data-mark-clan="${escapeHtml(c.id)}" data-mark-val="ally" title="Ally (Blue)">🔵</button>
                  <button type="button" class="st-mark-dot ${effective === "neutral" ? "st-active" : ""}" data-mark-clan="${escapeHtml(c.id)}" data-mark-val="neutral" title="Neutral (White)">⚪</button>
                  ${ov ? `<button type="button" class="st-mark-dot" data-mark-clan="${escapeHtml(c.id)}" data-mark-val="" title="Auto">×</button>` : ""}
                </div>
              </div>
            `;
          })
          .join("")
      : `<div class="st-muted">${escapeHtml(tr("mapMarksEmpty"))}</div>`;

    const activeCount = Object.keys(mm.clanOverrides).length;
    return `
      <details class="st-details" id="st-marks-details" ${state.clanMarksOpen ? "open" : ""}>
        <summary>${escapeHtml(tr("mapMarksTitle"))}${activeCount > 0 ? ` <span class="st-badge st-badge-danger">${activeCount}</span>` : ""}</summary>
        <div class="st-details-body">
          <div class="st-muted">${escapeHtml(tr("mapMarksLegend"))}</div>
          <label class="st-checkbox">
            <input id="st-marks-enabled" type="checkbox" ${mm.enabled ? "checked" : ""} />
            <span>${escapeHtml(tr("mapMarksEnable"))}</span>
          </label>
          <label class="st-checkbox">
            <input id="st-marks-auto" type="checkbox" ${mm.autoFromRelations ? "checked" : ""} />
            <span>${escapeHtml(tr("mapMarksAuto"))}</span>
          </label>
          <label class="st-checkbox">
            <input id="st-marks-neutral" type="checkbox" ${mm.showNeutral ? "checked" : ""} />
            <span>${escapeHtml(tr("mapMarksNeutral"))}</span>
          </label>
          <div class="st-row" style="gap:5px;">
            <input id="st-marks-search" type="text" placeholder="${escapeHtml(tr("mapMarksSearch"))}" value="${escapeHtml(state.clanMarkSearch)}" style="flex:1;padding:5px 8px;border-radius:6px;border:1px solid rgba(214,169,93,0.35);background:#150f0a;color:#f4e6c9;font-size:11.5px;" />
            <button type="button" id="st-marks-reset" class="st-btn st-btn-xs">${escapeHtml(tr("mapMarksReset"))}</button>
          </div>
          <div class="st-clan-mark-list">${rowsHtml}</div>
        </div>
      </details>
    `;
  }

  function renderArmyTab() {
    const clanCard = renderClanForcesCard();
    const marksCard = renderMapClanMarksCard();
    if (!state.data.catalog.length) {
      return (
        clanCard +
        marksCard +
        renderArmyStatusCard() +
        `<div class="st-empty">${escapeHtml(tr("armyLoginHint"))}</div>`
      );
    }

    const sub = state.armyPlan.subMode || "quick";
    const pills = `
      <div class="st-pills">
        <button class="st-pill ${sub === "quick" ? "st-active" : ""}" data-army-sub="quick">${escapeHtml(tr("armySubQuick"))}</button>
        <button class="st-pill ${sub === "catalog" ? "st-active" : ""}" data-army-sub="catalog">${escapeHtml(tr("armySubCatalog"))}</button>
        <button class="st-pill ${sub === "pro" ? "st-active" : ""}" data-army-sub="pro">${escapeHtml(tr("armySubPro"))}</button>
      </div>
    `;

    let body = "";
    if (sub === "catalog") body = renderSingleItemFinderMode();
    else if (sub === "pro") body = renderProCustomArmyMode();
    else body = renderQuickArmyMode();

    return clanCard + marksCard + renderArmyStatusCard() + pills + body;
  }

  // =========================================================================
  // TAB 3: ⚙ OPTIONS (Language, Trade, Alerts, Future Auto-Walk, Support Havi)
  // =========================================================================

  function renderSettingsTab() {
    const s = state.settings;
    const langOptions = [
      `<option value="auto" ${s.language === "auto" ? "selected" : ""}>${escapeHtml(tr("optLangAuto"))}</option>`,
      ...I18N.SUPPORTED.map(
        (code) =>
          `<option value="${code}" ${s.language === code ? "selected" : ""}>${escapeHtml(I18N.LANG_NAMES[code])}</option>`
      )
    ].join("");

    return `
      <div class="st-card">
        <div class="st-field">
          <label for="st-lang-select">${escapeHtml(tr("optLangLabel"))}</label>
          <select id="st-lang-select">${langOptions}</select>
        </div>
      </div>

      <div class="st-card">
        <div class="st-section-label">${escapeHtml(tr("optTradeSection"))}</div>
        <div class="st-field">
          <label for="st-sort">${escapeHtml(tr("optSortLabel"))}</label>
          <select id="st-sort">
            <option value="goldPerHour" ${s.sortBy === "goldPerHour" ? "selected" : ""}>${escapeHtml(tr("optSortGph"))}</option>
            <option value="totalProfit" ${s.sortBy === "totalProfit" ? "selected" : ""}>${escapeHtml(tr("optSortProfit"))}</option>
            <option value="roiPct" ${s.sortBy === "roiPct" ? "selected" : ""}>${escapeHtml(tr("optSortRoi"))}</option>
          </select>
        </div>
        <div class="st-field">
          <label for="st-budget">${escapeHtml(tr("optSimBudget", fmtGold(getLiveGold())))}</label>
          <input id="st-budget" type="number" min="0" step="50" placeholder="${Math.round(getLiveGold()) || 500}" value="${escapeHtml(s.overrideBudget)}" />
        </div>
        <div class="st-field">
          <label for="st-min-demand">${escapeHtml(tr("optMinDemand"))}</label>
          <input id="st-min-demand" type="number" min="0" max="100" step="5" value="${Math.round(Number(s.minDemandRatio) * 100)}" />
        </div>
        <label class="st-checkbox">
          <input id="st-approach" type="checkbox" ${s.includeApproachTime ? "checked" : ""} />
          <span>${escapeHtml(tr("optApproach"))}</span>
        </label>
        <label class="st-checkbox">
          <input id="st-use-speed" type="checkbox" ${s.useOwnSpeed ? "checked" : ""} />
          <span>${escapeHtml(tr("optSpeed"))}</span>
        </label>
        <label class="st-checkbox">
          <input id="st-hide-sieged" type="checkbox" ${s.hideSieged ? "checked" : ""} />
          <span>${escapeHtml(tr("optHideSieged"))}</span>
        </label>
        <label class="st-checkbox">
          <input id="st-hide-hostile" type="checkbox" ${s.hideHostile ? "checked" : ""} />
          <span>${escapeHtml(tr("optHideHostile"))}</span>
        </label>
      </div>

      <div class="st-card">
        <div class="st-section-label">${escapeHtml(tr("optAlertsSection"))}</div>
        <label class="st-checkbox">
          <input id="st-show-autopilot" type="checkbox" ${s.showAutopilot ? "checked" : ""} />
          <span>${escapeHtml(tr("optShowAutopilot"))}</span>
        </label>
        <label class="st-checkbox">
          <input id="st-alerts-enabled" type="checkbox" ${s.alertsEnabled ? "checked" : ""} />
          <span>${escapeHtml(tr("optAlertsToggle"))}</span>
        </label>
        <label class="st-checkbox">
          <input id="st-sound-enabled" type="checkbox" ${s.soundEnabled ? "checked" : ""} />
          <span>${escapeHtml(tr("optSoundToggle"))}</span>
        </label>
      </div>

      <div class="st-card">
        <div class="st-section-label">${escapeHtml(tr("futureAutoTitle"))}</div>
        <div class="st-muted">${escapeHtml(tr("futureAutoDesc"))}</div>
        <label class="st-checkbox" style="opacity:0.65;cursor:not-allowed;">
          <input type="checkbox" disabled />
          <span>${escapeHtml(tr("futureAutoChk"))}</span>
        </label>
      </div>

      <div class="st-card">
        <div class="st-row">
          <span class="st-muted">${escapeHtml(tr("supportTitle"))}</span>
          <div style="display:flex;gap:6px;">
            <a class="st-btn st-btn-xs" href="${escapeHtml(CFG.DONATE_LINKS.kofi)}" target="_blank" rel="noopener noreferrer">${escapeHtml(tr("supportKofi"))}</a>
            <a class="st-btn st-btn-xs" href="${escapeHtml(CFG.DONATE_LINKS.monobank)}" target="_blank" rel="noopener noreferrer">${escapeHtml(tr("supportMono"))}</a>
          </div>
        </div>
        <div class="st-muted" style="margin-top:2px;">
          ${tr("safetyNote", escapeHtml(CFG.VERSION))}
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
      return banners + `<div class="st-empty">${escapeHtml(tr("loadingInitial"))}</div>`;
    }
    if (!state.data.overview) {
      return banners + `<div class="st-empty">${escapeHtml(tr("clickRefresh"))}</div>`;
    }
    return banners + renderActiveTabContent();
  }

  function render() {
    syncRouteVisibility();
    drawer.classList.toggle("st-hidden", !state.open || !isAppRoute());
    if (!state.open || !isAppRoute()) return;

    const prevBody = drawer.querySelector(".st-body");
    const prevScroll = prevBody ? prevBody.scrollTop : 0;

    const activeLang = getLang();
    const liveGold = getLiveGold();
    const budget = getEffectiveBudget();
    const locLabel = getLocationLabel();
    const r = state.computed.readiness;
    const armedLabel = r ? `${r.armedSoldiers}/${r.soldiers}` : "—";
    const speedPct = Math.round(getSpeedMultiplier() * 100);
    const updatedStr = state.lastUpdated
      ? state.lastUpdated.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
      : "—";

    const miniLangOpts = [
      `<option value="auto" ${state.settings.language === "auto" ? "selected" : ""}>🌐 ${activeLang.toUpperCase()}</option>`,
      ...I18N.SUPPORTED.map(
        (code) =>
          `<option value="${code}" ${state.settings.language === code ? "selected" : ""}>${code.toUpperCase()} · ${escapeHtml(I18N.LANG_NAMES[code])}</option>`
      )
    ].join("");

    const donateBarHtml = state.donateOpen
      ? `
        <div class="st-donate-bar">
          <span class="st-muted">${escapeHtml(tr("supportTitle"))}</span>
          <div style="display:flex;gap:6px;align-items:center;">
            <a class="st-btn st-btn-xs" href="${escapeHtml(CFG.DONATE_LINKS.kofi)}" target="_blank" rel="noopener noreferrer">${escapeHtml(tr("supportKofi"))}</a>
            <a class="st-btn st-btn-xs" href="${escapeHtml(CFG.DONATE_LINKS.monobank)}" target="_blank" rel="noopener noreferrer">${escapeHtml(tr("supportMono"))}</a>
          </div>
        </div>
      `
      : "";

    drawer.innerHTML = `
      <div class="st-header">
        <div>
          <div class="st-title">StratTrader <span class="st-muted">v${escapeHtml(CFG.VERSION)}</span></div>
          <div class="st-subtitle">${escapeHtml(tr("updatedAt", updatedStr))}</div>
        </div>
        <div class="st-header-actions">
          <select id="st-header-lang" class="st-lang-mini" title="${escapeHtml(tr("optLangLabel"))}">${miniLangOpts}</select>
          <button id="st-refresh-btn" class="st-btn st-btn-primary" ${state.loading ? "disabled" : ""}>
            ${escapeHtml(state.loading ? tr("loadingBtn") : tr("refreshBtn"))}
          </button>
          <button id="st-close-btn" class="st-btn" title="${escapeHtml(tr("closeTitle"))}">✕</button>
        </div>
      </div>
      <div class="st-stats-bar">
        <div class="st-stat">
          <span class="st-stat-label">${escapeHtml(tr("statLocation"))}</span>
          <span class="st-stat-val" title="${escapeHtml(locLabel)}">${escapeHtml(locLabel)}</span>
        </div>
        <div class="st-stat">
          <span class="st-stat-label">${escapeHtml(tr("statGold"))}</span>
          <span class="st-stat-val">${fmtGold(budget)}${budget !== liveGold ? "*" : ""}</span>
        </div>
        <div class="st-stat">
          <span class="st-stat-label">${escapeHtml(tr("statSpeed"))}</span>
          <span class="st-stat-val">${speedPct}%</span>
        </div>
        <div class="st-stat">
          <span class="st-stat-label" title="${escapeHtml(tr("statArmedHint"))}">${escapeHtml(tr("statArmed"))}</span>
          <span class="st-stat-val">${escapeHtml(armedLabel)}</span>
        </div>
      </div>
      <div class="st-tabs">
        <button class="st-tab ${state.tab === "trade" ? "st-active" : ""}" data-tab="trade">${escapeHtml(tr("tabTrade"))}</button>
        <button class="st-tab ${state.tab === "army" ? "st-active" : ""}" data-tab="army">${escapeHtml(tr("tabArmy"))}</button>
        <button class="st-tab ${state.tab === "settings" ? "st-active" : ""}" data-tab="settings">${escapeHtml(tr("tabSettings"))}</button>
      </div>
      <div class="st-body">${renderBody()}</div>
      ${donateBarHtml}
      <div class="st-footer">
        <span>${escapeHtml(tr("footerHotkey"))}</span>
        <div class="st-footer-right">
          <button type="button" id="st-donate-toggle" class="st-donate-pill">${escapeHtml(tr("supportBtn"))}</button>
          <a class="st-link" href="/app/trade">${escapeHtml(tr("footerMarket"))}</a>
        </div>
      </div>
    `;

    const newBody = drawer.querySelector(".st-body");
    if (newBody && prevScroll > 0) newBody.scrollTop = prevScroll;

    drawer.querySelector("#st-refresh-btn")?.addEventListener("click", () => refreshMarket(true));
    drawer.querySelector("#st-close-btn")?.addEventListener("click", () => {
      state.open = false;
      render();
    });

    drawer.querySelector("#st-donate-toggle")?.addEventListener("click", () => {
      state.donateOpen = !state.donateOpen;
      render();
    });

    const onLangChange = (val) => {
      state.settings.language = val;
      toggleBtn.title = tr("openTooltip");
      saveSettings();
      render();
    };
    drawer.querySelector("#st-header-lang")?.addEventListener("change", (e) => onLangChange(e.target.value));
    drawer.querySelector("#st-lang-select")?.addEventListener("change", (e) => onLangChange(e.target.value));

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

    drawer.querySelector("#st-pair-details")?.addEventListener("toggle", (e) => {
      state.pairOpen = e.currentTarget.open;
    });
    drawer.querySelector("#st-pair-from")?.addEventListener("change", (e) => {
      state.pairFromId = e.target.value;
      state.pairOpen = true;
      render();
    });
    drawer.querySelector("#st-pair-to")?.addEventListener("change", (e) => {
      state.pairToId = e.target.value;
      state.pairOpen = true;
      render();
    });
    drawer.querySelector("#st-pair-swap")?.addEventListener("click", () => {
      const tmp = state.pairFromId;
      state.pairFromId = state.pairToId;
      state.pairToId = tmp;
      state.pairOpen = true;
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

    drawer.querySelectorAll("[data-add-donkeys]").forEach((btn) => {
      btn.addEventListener("click", () =>
        addSingleItemToNativePreset(
          btn.dataset.donkeyKey,
          btn.dataset.donkeyName,
          Number(btn.dataset.addDonkeys) || 1
        )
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

    // Multi-Culture chip toggles
    drawer.querySelector("[data-culture-clear]")?.addEventListener("click", () => {
      state.armyPlan.cultures = [];
      saveSettings();
      recomputeArmy();
      render();
    });

    drawer.querySelectorAll("[data-culture-toggle]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.cultureToggle;
        const cur = new Set(state.armyPlan.cultures || []);
        if (cur.has(key)) cur.delete(key);
        else cur.add(key);
        state.armyPlan.cultures = [...cur];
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
    bindArmyControl("#st-cat-culture", (el) => {
      state.armyPlan.catalogFilter.culture = el.value;
    });
    bindArmyControl("#st-cat-vig", (el) => {
      state.armyPlan.catalogFilter.vigorFilter = el.value;
    });
    bindArmyControl("#st-cat-sort", (el) => {
      state.armyPlan.catalogFilter.sortBy = el.value;
    });
    bindArmyControl("#st-cat-price", (el) => {
      state.armyPlan.catalogFilter.maxPrice = Math.max(1, Number(el.value) || 60);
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
      saveToNativeGamePreset(`${state.presetCustomName} (Full)`, state.computed.armyOptimization?.fullPresetLines || []);
    });

    // Discord 1-click Clan Build Share & Import
    drawer.querySelector("#st-discord-share")?.addEventListener("click", () => {
      const opt = state.computed.armyOptimization;
      if (!opt || opt.empty) return;
      const code = ARMY.encodeShareCode(state.armyPlan);
      const cultText =
        state.armyPlan.cultures?.length > 0
          ? ` [${state.armyPlan.cultures.map(cultName).join(", ")}]`
          : "";
      const roleSummary = opt.roleResults
        .map((rr) => {
          const rLbl = tr(`role_${rr.roleId}`) !== `role_${rr.roleId}` ? tr(`role_${rr.roleId}`) : rr.roleTitle;
          const gearNames = rr.items.map((it) => it.item.name).join(", ");
          return `• **${rLbl} ×${rr.count}** (~${fmtGold(rr.kitUnitCost)}): ${gearNames}`;
        })
        .join("\n");
      const msg = [
        `⚔ **StratTrader Clan Build (${opt.totalFighters})**${cultText} — ~${fmtGold(opt.fullKitValue)}`,
        roleSummary,
        `📥 StratTrader Code: \`${code}\``
      ].join("\n");

      navigator.clipboard?.writeText(msg).then(() => {
        state.successMsg = tr("discordCopied");
        render();
      });
    });

    drawer.querySelector("#st-toggle-import")?.addEventListener("click", () => {
      state.importBoxOpen = !state.importBoxOpen;
      render();
    });

    drawer.querySelector("#st-import-apply")?.addEventListener("click", () => {
      const raw = drawer.querySelector("#st-import-input")?.value || "";
      const decoded = ARMY.decodeShareCode(raw);
      if (!decoded) {
        state.error = tr("importInvalid");
        render();
        return;
      }
      state.armyPlan = {
        ...state.armyPlan,
        ...decoded,
        catalogFilter: state.armyPlan.catalogFilter
      };
      state.importBoxOpen = false;
      state.error = "";
      state.successMsg = tr("importSuccess");
      saveSettings();
      recomputeArmy();
      render();
    });

    drawer.querySelector("#st-copy-shop")?.addEventListener("click", () => {
      const lines = (state.computed.armyOptimization?.shoppingList || [])
        .filter((l) => l.buyQty > 0)
        .map((l) => `${l.name} x${l.buyQty} (${fmtGold(l.buyCost)})`);
      const text = lines.length
        ? `StratTrader (${fmtGold(state.computed.armyOptimization.totalSpend)}):\n` + lines.join("\n")
        : tr("nothingToBuy");
      navigator.clipboard?.writeText(text).then(() => {
        state.successMsg = tr("copiedToast");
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

    drawer.querySelector("#st-marks-details")?.addEventListener("toggle", (e) => {
      state.clanMarksOpen = e.currentTarget.open;
    });
    drawer.querySelector("#st-marks-enabled")?.addEventListener("change", (e) => {
      ensureMapMarks().enabled = e.target.checked;
      saveSettings();
      applyMapDiplomacyRings();
      render();
    });
    drawer.querySelector("#st-marks-auto")?.addEventListener("change", (e) => {
      ensureMapMarks().autoFromRelations = e.target.checked;
      saveSettings();
      applyMapDiplomacyRings();
      render();
    });
    drawer.querySelector("#st-marks-neutral")?.addEventListener("change", (e) => {
      ensureMapMarks().showNeutral = e.target.checked;
      saveSettings();
      applyMapDiplomacyRings();
      render();
    });
    drawer.querySelector("#st-marks-search")?.addEventListener("input", (e) => {
      state.clanMarkSearch = e.target.value;
      const pos = e.target.selectionStart;
      state.clanMarksOpen = true;
      render();
      const refInp = drawer.querySelector("#st-marks-search");
      if (refInp) {
        refInp.focus();
        try { refInp.setSelectionRange(pos, pos); } catch {}
      }
    });
    drawer.querySelector("#st-marks-reset")?.addEventListener("click", () => {
      ensureMapMarks().clanOverrides = {};
      saveSettings();
      applyMapDiplomacyRings();
      render();
    });
    drawer.querySelectorAll("[data-mark-clan]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const fid = btn.dataset.markClan;
        const val = btn.dataset.markVal;
        const mm = ensureMapMarks();
        if (!val) delete mm.clanOverrides[fid];
        else mm.clanOverrides[fid] = val;
        state.clanMarksOpen = true;
        saveSettings();
        applyMapDiplomacyRings();
        render();
      });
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
    bindSetting("#st-show-autopilot", (el) => {
      state.settings.showAutopilot = el.checked;
    });
    bindSetting("#st-alerts-enabled", (el) => {
      state.settings.alertsEnabled = el.checked;
      if (el.checked && "Notification" in window && Notification.permission === "default") {
        Notification.requestPermission().catch(() => {});
      }
    });
    bindSetting("#st-sound-enabled", (el) => {
      state.settings.soundEnabled = el.checked;
      if (el.checked) playChime("arrival");
    });
  }

  loadSettings();
})();
