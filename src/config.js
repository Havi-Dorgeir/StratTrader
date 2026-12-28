/* global globalThis */
(function initStratTraderConfig(root) {
  "use strict";

  root.STRAT_CONFIG = Object.freeze({
    VERSION: "0.2.0",
    SUPABASE_URL: "https://bgltfnjvlrnvysacmajf.supabase.co",
    SUPABASE_ANON_KEY: "sb_publishable_JoT6G7EtLcm2vaDv799FUA_I_TxJ7QJ",
    AUTH_STORAGE_KEY: "sb-bgltfnjvlrnvysacmajf-auth-token",
    CACHE_TTL_MS: 90 * 1000,
    REF_CACHE_TTL_MS: 10 * 60 * 1000,
    BATCH_SIZE: 6,
    DEFAULT_SETTINGS: {
      sortBy: "goldPerHour", // goldPerHour | totalProfit | roiPct
      includeApproachTime: true,
      hideSieged: true,
      hideHostile: false,
      minDemandRatio: 0.0,
      overrideBudget: "", // "" = use live carried_gold
      useOwnSpeed: true
    }
  });
})(globalThis);
