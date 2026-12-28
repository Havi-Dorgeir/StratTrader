/* global globalThis */
(function initStratTraderOptimizer(root) {
  "use strict";

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function toNum(v, fallback = 0) {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }

  /**
   * Estimate surcharge factor when buying from a town export stock.
   * Mirrors the visible UI behavior roughly (low stock => higher surcharge)
   * and flags high-risk estimates clearly so users never mistake an estimate for exact server quote.
   */
  function estimateStockSurchargePct(town) {
    const stock = toNum(town.trade_stock, 0);
    const cap = Math.max(1, toNum(town.trade_capacity, 3800));
    const ratio = clamp(stock / cap, 0, 1);
    // Observed reference point: Sargoth 526/3800 (~13.8%) => +18.1% surcharge.
    // Smooth conservative approximation capped between 0% and 35%.
    if (ratio >= 0.65) return 0;
    const raw = (0.65 - ratio) * 35;
    return Math.round(clamp(raw, 0, 35) * 10) / 10;
  }

  /**
   * Extract demand ratio (0..1) and human warning label for a town.
   */
  function getDemandInfo(town) {
    const demand = toNum(town.market_demand, 0);
    const cap = Math.max(1, toNum(town.market_demand_capacity, 3800));
    const ratio = clamp(demand / cap, 0, 1);
    return {
      demand,
      capacity: cap,
      ratio,
      pct: Math.round(ratio * 100),
      recoveryPerDay: toNum(town.market_demand_recovery_per_day, 800),
      isLow: ratio < 0.3,
      isCritical: ratio < 0.12
    };
  }

  /**
   * Build a lookup map of town metadata by id from overview + optional campaign snapshot nodes.
   */
  function buildTownMap(overviewTowns, snapshotNodes) {
    const nodeById = new Map();
    if (Array.isArray(snapshotNodes)) {
      for (const n of snapshotNodes) {
        if (n && n.id) nodeById.set(n.id, n);
      }
    }

    const townMap = new Map();
    for (const t of overviewTowns || []) {
      const snap = nodeById.get(t.id) || {};
      const demandInfo = getDemandInfo(t);
      townMap.set(t.id, {
        ...t,
        x: toNum(snap.x, null),
        y: toNum(snap.y, null),
        under_siege: Boolean(snap.under_siege),
        owner_faction_name: snap.owner_faction_name || null,
        owner_faction_color: snap.owner_faction_color || null,
        purchase_tax_percent: toNum(snap.purchase_tax_percent, 4),
        demandInfo,
        estSurchargePct: estimateStockSurchargePct(t)
      });
    }
    return townMap;
  }

  /**
   * Find best destination towns for every carried good in the player's inventory.
   */
  function analyzeInventory(inventory, townMap, townPricesById, currentTownId, speedMultiplier) {
    const effSpeed = Math.max(0.2, toNum(speedMultiplier, 1));
    const results = [];

    for (const item of inventory || []) {
      const qty = Math.floor(toNum(item.quantity, 0));
      if (qty <= 0) continue;

      const goodId = item.trade_good_id;
      const hereRow = townPricesById.get(currentTownId)?.find((r) => r.trade_good_id === goodId);
      const sellHereUnit = hereRow && !hereRow.is_export ? toNum(hereRow.current_price, 0) : 0;
      const sellHereTotal = hereRow && !hereRow.is_export ? sellHereUnit * qty : 0;

      const destinations = [];
      for (const [townId, town] of townMap.entries()) {
        if (townId === item.origin_node_id) continue; // towns don't buy their own export
        const rows = townPricesById.get(townId);
        if (!rows) continue;
        const row = rows.find((r) => r.trade_good_id === goodId);
        if (!row || row.is_export) continue;

        const maxBuy = Math.min(qty, Math.floor(toNum(town.market_demand, 0)));
        if (maxBuy <= 0) continue;

        const sellUnit = toNum(row.current_price, 0);
        const totalSale = sellUnit * maxBuy;
        const distFromCurrent = townId === currentTownId
          ? 0
          : estimateTownDistanceMinutes(currentTownId, townId, townMap, townPricesById);
        const travelHours = distFromCurrent > 0 ? (distFromCurrent / 60) / effSpeed : 0;

        destinations.push({
          townId,
          townName: town.name,
          isCurrent: townId === currentTownId,
          sellUnit,
          marketPrice: toNum(row.market_price, sellUnit),
          demandedHere: Boolean(row.demanded_here),
          maxSellQty: maxBuy,
          totalSale,
          vsHereTotal: sellHereTotal > 0 ? totalSale - sellHereTotal : totalSale,
          travelHours,
          goldPerHour: travelHours > 0 ? (totalSale - sellHereTotal) / travelHours : 0,
          demandPct: town.demandInfo.pct,
          underSiege: town.under_siege,
          ownerFaction: town.owner_faction_name
        });
      }

      destinations.sort((a, b) => b.sellUnit - a.sellUnit);

      results.push({
        goodId,
        goodName: item.good_name.replace(/\s*—\s*Local export$/i, ""),
        originTownId: item.origin_node_id,
        originName: item.origin_name,
        quantity: qty,
        isLocalExport: Boolean(item.is_local_export),
        sellHereUnit,
        sellHereTotal,
        topDestinations: destinations.slice(0, 4)
      });
    }

    return results;
  }

  /**
   * Estimate base distance (in minutes) between two towns using get_trade_town_prices
   * `distance_minutes` (exact producer-to-consumer distance!) with Euclidean fallback.
   */
  function estimateTownDistanceMinutes(fromTownId, toTownId, townMap, townPricesById) {
    if (fromTownId === toTownId) return 0;
    const fromTown = townMap.get(fromTownId);
    const toTown = townMap.get(toTownId);
    if (!fromTown || !toTown) return 600;

    // Exact distance from `toTown` RPC looking up `fromTown`'s export good
    const toRows = townPricesById.get(toTownId);
    if (toRows && fromTown.trade_good_id) {
      const match = toRows.find((r) => r.trade_good_id === fromTown.trade_good_id);
      if (match && toNum(match.distance_minutes, 0) > 0) {
        return toNum(match.distance_minutes, 0);
      }
    }

    // Reverse lookup symmetry
    const fromRows = townPricesById.get(fromTownId);
    if (fromRows && toTown.trade_good_id) {
      const match = fromRows.find((r) => r.trade_good_id === toTown.trade_good_id);
      if (match && toNum(match.distance_minutes, 0) > 0) {
        return toNum(match.distance_minutes, 0);
      }
    }

    // Fallback: Euclidean map coordinates
    if (fromTown.x !== null && toTown.x !== null) {
      const dx = fromTown.x - toTown.x;
      const dy = fromTown.y - toTown.y;
      return Math.round(Math.hypot(dx, dy) * 1.1);
    }

    return 600;
  }

  /**
   * Compute all pairwise town-to-town export trade routes.
   */
  function computeRoutes({
    townMap,
    townPricesById,
    budget,
    speedMultiplier,
    currentTownId,
    settings
  }) {
    const safeBudget = Math.max(0, toNum(budget, 0));
    const effSpeed = settings.useOwnSpeed ? Math.max(0.2, toNum(speedMultiplier, 1)) : 1;
    const minDemandRatio = clamp(toNum(settings.minDemandRatio, 0), 0, 1);
    const routes = [];

    for (const [fromId, fromTown] of townMap.entries()) {
      if (settings.onlyFromCurrentTown && currentTownId && fromId !== currentTownId) continue;
      if (settings.hideSieged && fromTown.under_siege) continue;
      if (!fromTown.trade_good_id) continue;

      const stock = Math.floor(toNum(fromTown.trade_stock, 0));
      if (stock <= 0) continue;

      const baseExportPrice = toNum(fromTown.export_price, 0);
      if (baseExportPrice <= 0) continue;

      // Conservative buy unit estimate including low-stock surcharge approximation
      const surchargePct = fromTown.estSurchargePct;
      const buyUnitEst = baseExportPrice * (1 + surchargePct / 100);

      for (const [toId, toTown] of townMap.entries()) {
        if (fromId === toId) continue;
        if (settings.hideSieged && toTown.under_siege) continue;
        if (toTown.demandInfo.ratio < minDemandRatio) continue;

        const destRows = townPricesById.get(toId);
        if (!destRows) continue;
        const row = destRows.find((r) => r.trade_good_id === fromTown.trade_good_id);
        if (!row || row.is_export) continue;

        const sellUnit = toNum(row.current_price, 0);
        const profitPerUnit = sellUnit - buyUnitEst;
        if (profitPerUnit <= 0.1) continue;

        const maxByDemand = Math.floor(toNum(toTown.market_demand, 0));
        const maxByBudget = safeBudget > 0 ? Math.floor(safeBudget / buyUnitEst) : 0;
        const qty = Math.min(stock, maxByDemand, maxByBudget);
        if (qty <= 0) continue;

        const totalCost = buyUnitEst * qty;
        const totalRevenue = sellUnit * qty;
        const totalProfit = totalRevenue - totalCost;
        const roiPct = totalCost > 0 ? (totalProfit / totalCost) * 100 : 0;

        const distMin = estimateTownDistanceMinutes(fromId, toId, townMap, townPricesById);
        const travelHours = Math.max(0.25, (distMin / 60) / effSpeed);
        const goldPerHour = totalProfit / travelHours;

        routes.push({
          fromId,
          fromName: fromTown.name,
          toId,
          toName: toTown.name,
          goodId: fromTown.trade_good_id,
          goodName: fromTown.trade_good_name,
          qty,
          stock,
          baseExportPrice,
          buyUnitEst,
          surchargePct,
          sellUnit,
          marketPrice: toNum(row.market_price, sellUnit),
          demandedHere: Boolean(row.demanded_here),
          profitPerUnit,
          totalCost,
          totalRevenue,
          totalProfit,
          roiPct,
          distMin,
          travelHours,
          goldPerHour,
          fromTax: fromTown.purchase_tax_percent,
          toTax: toTown.purchase_tax_percent,
          toDemandPct: toTown.demandInfo.pct,
          toDemandLow: toTown.demandInfo.isLow,
          toSiege: toTown.under_siege,
          fromSiege: fromTown.under_siege,
          fromFaction: fromTown.owner_faction_name,
          toFaction: toTown.owner_faction_name,
          isFromCurrent: fromId === currentTownId
        });
      }
    }

    const sortKey = settings.sortBy || "goldPerHour";
    routes.sort((a, b) => {
      if (sortKey === "totalProfit") return b.totalProfit - a.totalProfit;
      if (sortKey === "roiPct") return b.roiPct - a.roiPct;
      return b.goldPerHour - a.goldPerHour;
    });

    return routes;
  }

  root.STRAT_OPTIMIZER = Object.freeze({
    estimateStockSurchargePct,
    getDemandInfo,
    buildTownMap,
    analyzeInventory,
    estimateTownDistanceMinutes,
    computeRoutes
  });
})(globalThis);
