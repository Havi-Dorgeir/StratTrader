/* global globalThis */
(function initStratTraderConfig(root) {
  "use strict";

  const rawExt =
    typeof globalThis.browser !== "undefined" && globalThis.browser?.runtime
      ? globalThis.browser
      : typeof globalThis.chrome !== "undefined" && globalThis.chrome?.runtime
      ? globalThis.chrome
      : null;

  const EXT_STORAGE = {
    get(keys, cb) {
      if (!rawExt?.storage?.local) {
        cb({});
        return;
      }
      try {
        let called = false;
        const done = (res) => {
          if (!called) {
            called = true;
            cb(res || {});
          }
        };
        const maybePromise = rawExt.storage.local.get(keys, done);
        if (maybePromise && typeof maybePromise.then === "function") {
          maybePromise.then(done).catch(() => done({}));
        }
      } catch {
        cb({});
      }
    },
    set(obj) {
      if (!rawExt?.storage?.local) return;
      try {
        rawExt.storage.local.set(obj);
      } catch {
        // ignore quota/private-mode errors
      }
    }
  };

  root.STRAT_EXT = Object.freeze({
    raw: rawExt,
    storage: EXT_STORAGE
  });

  root.STRAT_CONFIG = Object.freeze({
    VERSION: "0.6.2",
    CAMPAIGN_ID: "main",
    SUPABASE_URL: "https://bgltfnjvlrnvysacmajf.supabase.co",
    SUPABASE_ANON_KEY: "sb_publishable_JoT6G7EtLcm2vaDv799FUA_I_TxJ7QJ",
    AUTH_STORAGE_KEY: "sb-bgltfnjvlrnvysacmajf-auth-token",
    CACHE_TTL_MS: 90 * 1000,
    REF_CACHE_TTL_MS: 10 * 60 * 1000,
    ALERT_POLL_MS: 45 * 1000,
    BATCH_SIZE: 6,
    DONATE_LINKS: Object.freeze({
      kofi: "https://ko-fi.com/havidorgeir/",
      monobank: "https://send.monobank.ua/jar/6hBuKEWiqF"
    }),
    DEFAULT_SETTINGS: {
      language: "auto", // auto | ru | en | tr | uk | de | pl | fr
      sortBy: "goldPerHour", // goldPerHour | totalProfit | roiPct
      includeApproachTime: true,
      hideSieged: true,
      hideHostile: false,
      minDemandRatio: 0.0,
      overrideBudget: "", // "" = use live carried_gold
      useOwnSpeed: true,
      showVillages: false,
      alertsEnabled: false,
      soundEnabled: true,
      showAutopilot: true,
      futureFullAutoWalk: false, // Reserved roadmap flag (disabled for account safety)
      mapMarks: {
        enabled: true,
        autoFromRelations: true,
        showNeutral: true,
        clanOverrides: {} // { [factionId]: "enemy" | "friend" | "ally" | "neutral" | "none" }
      }
    },
    DEFAULT_ARMY_PLAN: {
      subMode: "quick", // quick | catalog | pro
      quickPreset: "myParty", // myParty | solo | line20 | antiPlate20 | cav10
      budget: "", // "" = use live carried_gold
      combatFocus: "balanced", // balanced | antiArmor | budgetMass | elite
      cultures: [], // [] = all cultures, or array of culture keys e.g. ["vlandian", "european"]
      useOwnedGear: true,
      includeRecruits: false,
      autoScaleToBudget: true,
      doubleAmmo: false,
      infantryThrown: false,
      weights: {
        dps: 100,
        speedReach: 100,
        accuracyAmmo: 100,
        armor: 100
      },
      support: {
        tent: 0,
        cart: 0,
        barricade: 0,
        stakes: 0,
        ladder6: 0,
        ladder12: 0,
        donkey: 0
      },
      roles: {
        infantryShield: { count: 10, maxVigor: 4 },
        shock2H: { count: 3, maxVigor: 5 },
        pikemen: { count: 2, maxVigor: 4 },
        archers: { count: 5, maxVigor: 3 },
        crossbowmen: { count: 0, maxVigor: 4 },
        cavalry: { count: 0, maxVigor: 6 }
      },
      catalogFilter: {
        category: "one_handed",
        maxPrice: 60,
        damageType: "all", // all | blunt | pierce | cut
        sortBy: "pareto", // pareto | rawPower | valuePerGold | cheapest | culture
        vigorFilter: "all", // all | lte1..lte5 | eq1..eq6
        culture: "all", // all | specific culture key
        addQty: 5
      }
    }
  });
})(globalThis);
