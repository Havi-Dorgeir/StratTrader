/* global globalThis */
(function initStratTraderOptimizer(root) {
  "use strict";

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function toNum(v, fallback = 0) {
    if (v === null || v === undefined || v === "") return fallback;
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }

  function roundCents(centsInt) {
    return centsInt / 100;
  }

  function toCents(val) {
    return Math.round(val * 100);
  }

  /**
   * Dishonour purchase surcharge: +5% per negative honour point, capped at +50%.
   * Mirrors StratLords `buyQuote.js`.
   */
  function getDishonourSurchargePct(honour, refSettings) {
    const perPoint = toNum(
      refSettings?.find?.((s) => s.key === "trade_dishonour_surcharge_percent_per_point")?.numeric_value,
      5
    );
    return Math.min(50, Math.max(0, -toNum(honour, 0)) * perPoint);
  }

  function applyDishonour(basePrice, dishonourPct) {
    return toNum(basePrice, 0) * (1 + toNum(dishonourPct, 0) / 100);
  }

  /**
   * Build pool descriptor `{ remaining, capacity, pointsPerUnit }` for town stock or town demand.
   */
  function makePool(remaining, capacity, pointsPerUnit = 1) {
    const rem = Math.floor(toNum(remaining, -1));
    const cap = Math.floor(toNum(capacity, -1));
    const ppu = Math.max(1, Math.floor(toNum(pointsPerUnit, 1)));
    if (rem < 0 || cap <= 0) return null;
    return { remaining: rem, capacity: cap, pointsPerUnit: ppu };
  }

  /**
   * Instantaneous marginal surcharge/discount fraction (0 .. 0.20) when pool < capacity / 2.
   */
  function poolModifierFraction(pool) {
    if (!pool || pool.capacity <= 0) return 0;
    return Math.min(0.2, Math.max(0, (pool.capacity - 2 * pool.remaining) / (4 * pool.capacity)));
  }

  /**
   * Exact BigInt closed-form quadratic integral for StratLords town trade quotes.
   * Matches `buyQuote.js` (`g`, `M`, `R`, `H`) bit-for-bit!
   *
   * @param {"buy"|"sell"} side
   * @param {number} basePrice - export_price (with dishonour) for buy, or town row current_price for sell
   * @param {number} qty - integer >= 1
   * @param {{remaining:number, capacity:number, pointsPerUnit:number}|null} pool
   * @param {boolean} goldPrecision2 - true when viewer.gold_precision === 2 (standard)
   */
  function quoteTradeRaw(side, basePrice, qty, pool, goldPrecision2 = true) {
    const isBuy = side === "buy";
    const n = Math.floor(toNum(qty, 0));
    const e = toNum(basePrice, 0);
    if (n < 1 || e <= 0) return { total: 0, average: 0 };

    if (!pool && !goldPrecision2) {
      const s = e * n;
      return { total: isBuy ? Math.ceil(s - 1e-9) : Math.floor(s + 1e-9), average: e };
    }

    const u = BigInt(n);
    let a = 1n;
    let d = 0n;
    if (pool) {
      const s = BigInt(pool.capacity);
      const m = BigInt(pool.pointsPerUnit);
      const h = BigInt(pool.remaining);
      const sqPos = (f) => (f > 0n ? f * f : 0n);
      const v = (f) => sqPos(5n * s - 10n * f) - sqPos(s - 10n * f);
      d = v(h - u * m) - v(h);
      a = 400n * s * m;
    }

    const c = u * a + (isBuy ? d : -d);
    const SCALE = 100000000n;
    const numer = BigInt(Math.round(e * Number(SCALE))) * c;
    const denom = a * SCALE;

    if (goldPrecision2) {
      const round2 = (div) => roundCents(Number((numer * 100n + div / 2n) / div));
      return {
        total: round2(denom),
        average: round2(denom * u)
      };
    }

    return {
      total: Number((numer + (isBuy ? denom - 1n : 0n)) / denom),
      average: Number(numer) / Number(denom) / n
    };
  }

  function singleUnitPrice(side, basePrice, pool, goldPrecision2 = true) {
    if (goldPrecision2) return quoteTradeRaw(side, basePrice, 1, pool, true).total;
    if (pool) return basePrice * (1 + (side === "buy" ? 1 : -1) * poolModifierFraction(pool));
    return basePrice;
  }

  function quoteTrade(side, basePrice, qty, pool, goldPrecision2 = true) {
    const n = Math.max(0, Math.floor(toNum(qty, 0)));
    const { total, average } = quoteTradeRaw(side, basePrice, n, pool, goldPrecision2);
    const noSlipTotal = pool ? quoteTradeRaw(side, basePrice, n, null, goldPrecision2).total : total;
    const remaining = pool ? Math.max(0, pool.remaining - n * pool.pointsPerUnit) : null;
    const after =
      pool && remaining !== null && remaining >= pool.pointsPerUnit
        ? singleUnitPrice(side, basePrice, { ...pool, remaining }, goldPrecision2)
        : basePrice;

    return {
      base: basePrice,
      unitFirst: singleUnitPrice(side, basePrice, pool, goldPrecision2),
      average,
      total,
      delta: roundCents(toCents(total) - toCents(noSlipTotal)),
      after,
      remaining
    };
  }

  /**
   * Binary search for maximum affordable buy quantity given `budget` and `buyPool`.
   */
  function maxAffordableQty(baseBuyPrice, stockLimit, budget, buyPool, goldPrecision2 = true) {
    const maxStock = Math.floor(toNum(stockLimit, 0));
    const gold = toNum(budget, 0);
    if (!(baseBuyPrice > 0) || maxStock <= 0 || !(gold > 0)) return 0;

    let lo = 0;
    let hi = buyPool ? Math.min(maxStock, Math.floor(buyPool.remaining / buyPool.pointsPerUnit)) : maxStock;
    while (lo < hi) {
      const mid = lo + Math.ceil((hi - lo) / 2);
      if (quoteTradeRaw("buy", baseBuyPrice, mid, buyPool, goldPrecision2).total <= gold) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    return lo;
  }

  /**
   * Exact continuous (unrounded) total for smooth unimodal ternary search without 0.01g plateaus.
   */
  function quoteTradeContinuousTotal(side, basePrice, qty, pool) {
    const isBuy = side === "buy";
    const n = Math.floor(toNum(qty, 0));
    const e = toNum(basePrice, 0);
    if (n < 1 || e <= 0) return 0;
    if (!pool) return e * n;

    const u = BigInt(n);
    const s = BigInt(pool.capacity);
    const m = BigInt(pool.pointsPerUnit);
    const h = BigInt(pool.remaining);
    const sqPos = (f) => (f > 0n ? f * f : 0n);
    const v = (f) => sqPos(5n * s - 10n * f) - sqPos(s - 10n * f);
    const d = v(h - u * m) - v(h);
    const a = 400n * s * m;
    const c = u * a + (isBuy ? d : -d);
    return e * (Number(c) / Number(a));
  }

  /**
   * Find profit-maximizing quantity `qty*` in `[1 .. maxFeasible]`.
   * Uses smooth continuous profit for ternary search (immune to 0.01g cent-rounding plateaus),
   * then checks the rounded exact `quoteTrade` neighborhood around the continuous peak.
   */
  function findOptimalTradeQty(baseBuyPrice, buyPool, baseSellPrice, sellPool, maxFeasible, goldPrecision2 = true) {
    const cap = Math.floor(toNum(maxFeasible, 0));
    if (cap <= 0) return { qty: 0, buyQuote: null, sellQuote: null, profit: 0 };

    const smoothProfitAt = (q) =>
      quoteTradeContinuousTotal("sell", baseSellPrice, q, sellPool) -
      quoteTradeContinuousTotal("buy", baseBuyPrice, q, buyPool);

    const exactProfitAt = (q) => {
      if (q < 1 || q > cap) return -Infinity;
      const b = quoteTradeRaw("buy", baseBuyPrice, q, buyPool, goldPrecision2).total;
      const s = quoteTradeRaw("sell", baseSellPrice, q, sellPool, goldPrecision2).total;
      return roundCents(toCents(s) - toCents(b));
    };

    let lo = 1;
    let hi = cap;
    while (hi - lo > 6) {
      const m1 = lo + Math.floor((hi - lo) / 3);
      const m2 = hi - Math.floor((hi - lo) / 3);
      if (smoothProfitAt(m1) <= smoothProfitAt(m2)) {
        lo = m1;
      } else {
        hi = m2;
      }
    }

    const checkLo = Math.max(1, lo - 3);
    const checkHi = Math.min(cap, hi + 3);
    let bestQ = 0;
    let bestProfit = 0;
    for (let q = checkLo; q <= checkHi; q++) {
      const p = exactProfitAt(q);
      if (p > bestProfit) {
        bestProfit = p;
        bestQ = q;
      }
    }

    if (bestQ <= 0 || bestProfit <= 0) {
      return { qty: 0, buyQuote: null, sellQuote: null, profit: 0 };
    }

    const buyQ = quoteTrade("buy", baseBuyPrice, bestQ, buyPool, goldPrecision2);
    const sellQ = quoteTrade("sell", baseSellPrice, bestQ, sellPool, goldPrecision2);
    return {
      qty: bestQ,
      buyQuote: buyQ,
      sellQuote: sellQ,
      profit: roundCents(toCents(sellQ.total) - toCents(buyQ.total))
    };
  }

  /**
   * Exact loaded speed estimator after changing cargo by `deltaGoods`.
   * Mirrors `PurchaseLoad.js` (`1 extra horse beyond soldiers covers 3 cargo goods`).
   */
  function estimateSpeedWithCargo(speedState, deltaGoods = 0, refSettings = null, replaceCargo = false) {
    const baseEff = toNum(
      speedState?.group_effective_speed ?? speedState?.individual_effective_speed,
      1
    );
    if (!speedState || speedState.horse_allocation_version !== 1) {
      return {
        speed: Math.max(0.2, baseEff),
        extraHorsesNeeded: 0,
        uncoveredGoods: Math.max(0, Math.floor(deltaGoods))
      };
    }

    const soldiers = Math.max(1, Math.floor(toNum(speedState.soldiers, 1)));
    const horses = Math.max(0, Math.floor(toNum(speedState.horses, 0)));
    const currentCargo = Math.max(0, Math.floor(toNum(speedState.cargo_goods, 0)));
    const totalCargo = Math.max(0, replaceCargo ? Math.floor(deltaGoods) : currentCargo + Math.floor(deltaGoods));

    const uncoveredSoldiers = Math.max(0, soldiers - horses);
    const freeHorsesForCargo = Math.max(0, horses - soldiers);
    const uncoveredGoods = Math.max(0, totalCargo - 3 * freeHorsesForCargo);
    const extraHorsesNeeded = uncoveredSoldiers + Math.ceil(uncoveredGoods / 3);

    const getSetting = (k, def) =>
      toNum(refSettings?.find?.((s) => s.key === k)?.numeric_value, def);

    const minFloor = clamp(getSetting("minimum_effective_speed_multiplier", 0.2), 0.01, 1);
    const stepGoods = Math.max(1, getSetting("cargo_speed_step_goods", 100));
    const stepMult = getSetting("cargo_speed_step_multiplier", 0.76525244045);

    const qmRed = speedState.quartermaster_active
      ? clamp(toNum(speedState.quartermaster_cargo_penalty_reduction, 0.1), 0, 1)
      : 0;
    const cmRed = speedState.caravan_master_active
      ? clamp(toNum(speedState.caravan_master_cargo_penalty_reduction, 0.15), 0, 1)
      : 0;

    const cargoMult = (uGoods) =>
      1 - (1 - Math.pow(stepMult, uGoods / stepGoods)) * (1 - qmRed) * (1 - cmRed);

    const oldCargoMult = toNum(speedState.cargo_multiplier, cargoMult(toNum(speedState.uncovered_goods, currentCargo)));
    const newCargoMult = cargoMult(uncoveredGoods);

    const scaledSpeed =
      oldCargoMult > 0.01 ? baseEff * (newCargoMult / oldCargoMult) : baseEff * newCargoMult;

    return {
      speed: Math.max(minFloor, scaledSpeed),
      extraHorsesNeeded,
      uncoveredGoods,
      totalCargo
    };
  }

  /**
   * Build undirected road graph from `/api/public-reference` `roads` + `nodes`.
   */
  function buildRoadGraph(nodes, roads) {
    const graph = new Map();
    const roadById = new Map();
    for (const n of nodes || []) {
      if (n?.id) graph.set(n.id, []);
    }
    for (const r of roads || []) {
      if (!r || !r.is_active) continue;
      roadById.set(r.id, r);
      const cost = toNum(r.travel_minutes, -1);
      if (cost < 0) continue;
      if (!graph.has(r.node_a_id)) graph.set(r.node_a_id, []);
      if (!graph.has(r.node_b_id)) graph.set(r.node_b_id, []);
      graph.get(r.node_a_id).push({ to: r.node_b_id, cost, roadId: r.id });
      graph.get(r.node_b_id).push({ to: r.node_a_id, cost, roadId: r.id });
    }
    return { graph, roadById };
  }

  /**
   * Standard Dijkstra from one or more `[nodeId, initialMinutes]` seeds.
   */
  function dijkstra(graph, seeds) {
    const dist = new Map();
    const visited = new Set();
    for (const [id, d] of seeds) {
      if (graph.has(id) && d < (dist.get(id) ?? Infinity)) {
        dist.set(id, d);
      }
    }

    while (true) {
      let u = null;
      let best = Infinity;
      for (const [nodeId, d] of dist.entries()) {
        if (!visited.has(nodeId) && d < best) {
          best = d;
          u = nodeId;
        }
      }
      if (u === null) break;
      visited.add(u);
      const edges = graph.get(u) || [];
      for (const edge of edges) {
        if (visited.has(edge.to)) continue;
        const cand = best + edge.cost;
        if (cand < (dist.get(edge.to) ?? Infinity)) {
          dist.set(edge.to, cand);
        }
      }
    }
    return dist;
  }

  /**
   * Precompute shortest-path travel minutes from the player's live army position
   * (supports standing at ANY settlement/waypoint OR mid-march on a road!) AND all-pairs from every town.
   */
  function buildDistanceEngine(nodes, roads, myArmy) {
    if (!Array.isArray(roads) || roads.length === 0) {
      return null;
    }
    const { graph, roadById } = buildRoadGraph(nodes, roads);

    let playerDist = new Map();
    if (myArmy) {
      if (myArmy.current_node_id && graph.has(myArmy.current_node_id)) {
        playerDist = dijkstra(graph, [[myArmy.current_node_id, 0]]);
      } else if (myArmy.current_road_id && roadById.has(myArmy.current_road_id)) {
        const road = roadById.get(myArmy.current_road_id);
        const prog = clamp(toNum(myArmy.road_progress, 0.5), 0, 1);
        const rMin = toNum(road.travel_minutes, 0);
        playerDist = dijkstra(graph, [
          [road.node_a_id, prog * rMin],
          [road.node_b_id, (1 - prog) * rMin]
        ]);
      }
    }

    const fromNodeCache = new Map();
    function minutesBetweenNodes(fromId, toId) {
      if (!fromId || !toId) return null;
      if (fromId === toId) return 0;
      if (!graph.has(fromId) || !graph.has(toId)) return null;
      let dMap = fromNodeCache.get(fromId);
      if (!dMap) {
        dMap = dijkstra(graph, [[fromId, 0]]);
        fromNodeCache.set(fromId, dMap);
      }
      const val = dMap.get(toId);
      return val !== undefined && Number.isFinite(val) ? val : null;
    }

    function minutesFromPlayer(targetNodeId) {
      if (!targetNodeId) return null;
      const val = playerDist.get(targetNodeId);
      return val !== undefined && Number.isFinite(val) ? val : null;
    }

    return { minutesBetweenNodes, minutesFromPlayer, hasPlayerOrigin: playerDist.size > 0 };
  }

  /**
   * Resolve clan stances (`"hostile"` | `"ally"`) relative to `myFactionId`.
   * Mirrors `phase3Api.js` `ua`.
   */
  function resolveClanStances(relationsPayload, myFactionId) {
    const map = new Map();
    const facId = myFactionId || relationsPayload?.my_faction_id;
    if (!relationsPayload || !facId) return map;

    const mine = new Map();
    const theirs = new Map();
    for (const r of relationsPayload.relations || []) {
      if (r.faction_id === facId) mine.set(r.other_faction_id, r.stance);
      else if (r.other_faction_id === facId) theirs.set(r.faction_id, r.stance);
    }

    for (const otherId of new Set([...mine.keys(), ...theirs.keys()])) {
      const a = mine.get(otherId);
      const b = theirs.get(otherId);
      if (a === "hostile" || b === "hostile") map.set(otherId, "hostile");
      else if (a === "ally" && b === "ally") map.set(otherId, "ally");
    }

    if (relationsPayload.my_faction_id === facId) {
      for (const id of relationsPayload.same_faction_clan_ids || []) {
        map.set(id, "ally");
      }
    }
    map.set(facId, "ally");
    return map;
  }

  /**
   * Scan `snapshot.armies` & `snapshot.battles` to count bandits / hostile armies at or heading to each node.
   */
  function buildDangerByNode(snapshot, stanceByFaction, myUserId) {
    const dangerMap = new Map();
    const ensure = (nodeId) => {
      if (!dangerMap.has(nodeId)) {
        dangerMap.set(nodeId, { hostileArmies: 0, hostileTroops: 0, bandits: 0, activeBattles: 0 });
      }
      return dangerMap.get(nodeId);
    };

    for (const a of snapshot?.armies || []) {
      if (!a || a.owner_user_id === myUserId || a.merged_into_army_id) continue;
      const targetNode = a.current_node_id || (a.status === "moving" ? a.to_node_id : null);
      if (!targetNode) continue;
      if (a.is_bandit) {
        ensure(targetNode).bandits += 1;
      } else if (a.faction_id && stanceByFaction.get(a.faction_id) === "hostile") {
        const d = ensure(targetNode);
        d.hostileArmies += 1;
        d.hostileTroops += Math.max(0, Math.floor(toNum(a.troop_count, 0)));
      }
    }

    for (const b of snapshot?.battles || []) {
      const nodeId = b?.node_id || b?.settlement_node_id;
      if (nodeId) ensure(nodeId).activeBattles += 1;
    }

    return dangerMap;
  }

  function getDemandInfo(town) {
    const demand = Math.max(0, Math.floor(toNum(town.market_demand, 0)));
    const cap = Math.max(1, Math.floor(toNum(town.market_demand_capacity, 3800)));
    const ratio = clamp(demand / cap, 0, 1);
    const pool = makePool(demand, cap, 1);
    const discountPct = Math.round(poolModifierFraction(pool) * 1000) / 10;
    return {
      demand,
      capacity: cap,
      ratio,
      pct: Math.round(ratio * 100),
      discountPct,
      recoveryPerDay: toNum(town.market_demand_recovery_per_day, 800),
      isLow: ratio < 0.5,
      isCritical: ratio < 0.15
    };
  }

  function buildTownMap(overviewTowns, snapshotNodes, stanceByFaction, dangerByNode) {
    const nodeById = new Map();
    for (const n of snapshotNodes || []) {
      if (n?.id) nodeById.set(n.id, n);
    }

    const townMap = new Map();
    for (const t of overviewTowns || []) {
      const snap = nodeById.get(t.id) || {};
      const liveStock = snap.trade_stock != null ? toNum(snap.trade_stock, t.trade_stock) : toNum(t.trade_stock, 0);
      const liveCap = snap.trade_capacity != null ? toNum(snap.trade_capacity, t.trade_capacity) : toNum(t.trade_capacity, 3800);
      const stockPool = makePool(liveStock, liveCap, 1);
      const surchargePct = Math.round(poolModifierFraction(stockPool) * 1000) / 10;
      const demandInfo = getDemandInfo(t);
      const ownerFactionId = snap.owner_faction_id || null;
      const stance = ownerFactionId ? stanceByFaction?.get(ownerFactionId) || "neutral" : "neutral";
      const danger = dangerByNode?.get(t.id) || { hostileArmies: 0, hostileTroops: 0, bandits: 0, activeBattles: 0 };

      townMap.set(t.id, {
        ...t,
        trade_stock: Math.max(0, Math.floor(liveStock)),
        trade_capacity: Math.max(1, Math.floor(liveCap)),
        stockPool,
        surchargePct,
        x: toNum(snap.x, null),
        y: toNum(snap.y, null),
        under_siege: Boolean(snap.under_siege),
        owner_faction_id: ownerFactionId,
        owner_faction_name: snap.owner_faction_name || null,
        owner_faction_color: snap.owner_faction_color || null,
        stance,
        isHostileTown: stance === "hostile",
        isAllyTown: stance === "ally",
        danger,
        purchase_tax_percent: toNum(snap.purchase_tax_percent, 4),
        demandInfo
      });
    }
    return townMap;
  }

  function resolvePairDistanceMinutes(fromTownId, toTownId, townMap, townPricesById, distEngine) {
    if (fromTownId === toTownId) return 0;
    if (distEngine) {
      const roadMin = distEngine.minutesBetweenNodes(fromTownId, toTownId);
      if (roadMin !== null) return roadMin;
    }

    const fromTown = townMap.get(fromTownId);
    const toTown = townMap.get(toTownId);
    if (!fromTown || !toTown) return 600;

    const toRows = townPricesById.get(toTownId);
    if (toRows && fromTown.trade_good_id) {
      const match = toRows.find((r) => r.trade_good_id === fromTown.trade_good_id);
      if (match && toNum(match.distance_minutes, 0) > 0) return toNum(match.distance_minutes, 0);
    }
    const fromRows = townPricesById.get(fromTownId);
    if (fromRows && toTown.trade_good_id) {
      const match = fromRows.find((r) => r.trade_good_id === toTown.trade_good_id);
      if (match && toNum(match.distance_minutes, 0) > 0) return toNum(match.distance_minutes, 0);
    }
    if (fromTown.x !== null && toTown.x !== null) {
      return Math.round(Math.hypot(fromTown.x - toTown.x, fromTown.y - toTown.y) * 1.1);
    }
    return 600;
  }

  /**
   * Compute all 1-hop town-to-town export trade routes with 100% exact buy/sell integral math!
   */
  function computeRoutes({
    townMap,
    goodById,
    townPricesById,
    distEngine,
    budget,
    speedState,
    refSettings,
    dishonourPct = 0,
    goldPrecision2 = true,
    currentNodeId = null,
    townPricingActive = true,
    settings
  }) {
    const safeBudget = Math.max(0, toNum(budget, 0));
    const currentSpeed = settings.useOwnSpeed
      ? Math.max(0.2, toNum(speedState?.group_effective_speed ?? speedState?.individual_effective_speed, 1))
      : 1;
    const minDemandRatio = clamp(toNum(settings.minDemandRatio, 0), 0, 1);
    const routes = [];

    for (const [fromId, fromTown] of townMap.entries()) {
      if (settings.onlyFromCurrentTown && currentNodeId && fromId !== currentNodeId) continue;
      if (settings.hideSieged && fromTown.under_siege) continue;
      if (settings.hideHostile && fromTown.isHostileTown) continue;
      if (!fromTown.trade_good_id || fromTown.trade_stock <= 0) continue;

      // Prefer exact row from get_trade_town_prices(fromId) if available, else overview export_price
      const fromRows = townPricesById.get(fromId);
      const exportRow = fromRows?.find((r) => r.trade_good_id === fromTown.trade_good_id || r.is_export);
      const rawExportBase = toNum(exportRow?.market_price ?? fromTown.export_price, 0);
      if (rawExportBase <= 0) continue;

      const baseBuyPrice = applyDishonour(rawExportBase, dishonourPct);
      const goodMeta = goodById?.get(fromTown.trade_good_id);
      const isAdvanced = !goodMeta?.good_tier || goodMeta.good_tier === "advanced";
      const demandCost = Math.max(1, Math.floor(toNum(goodMeta?.demand_cost, 1)));
      const buyPool = townPricingActive && isAdvanced ? fromTown.stockPool : null;

      const maxBuyByGold = maxAffordableQty(baseBuyPrice, fromTown.trade_stock, safeBudget, buyPool, goldPrecision2);
      if (maxBuyByGold <= 0) continue;

      // Approach time from player's live map position to `fromTown`
      let approachMin = 0;
      if (fromId !== currentNodeId) {
        const dPlayer = distEngine?.hasPlayerOrigin ? distEngine.minutesFromPlayer(fromId) : null;
        if (dPlayer !== null) {
          approachMin = dPlayer;
        } else if (currentNodeId && townMap.has(currentNodeId)) {
          approachMin = resolvePairDistanceMinutes(currentNodeId, fromId, townMap, townPricesById, distEngine);
        }
      }
      const approachHours = approachMin > 0 ? (approachMin / 60) / currentSpeed : 0;

      for (const [toId, toTown] of townMap.entries()) {
        if (fromId === toId) continue;
        if (settings.hideSieged && toTown.under_siege) continue;
        if (settings.hideHostile && toTown.isHostileTown) continue;
        if (toTown.demandInfo.ratio < minDemandRatio) continue;

        const destRows = townPricesById.get(toId);
        if (!destRows) continue;
        const row = destRows.find((r) => r.trade_good_id === fromTown.trade_good_id);
        if (!row || row.is_export) continue;

        const baseSellPrice = toNum(row.current_price, 0);
        if (baseSellPrice <= 0) continue;

        const sellPool =
          townPricingActive && isAdvanced
            ? makePool(toTown.demandInfo.demand, toTown.demandInfo.capacity, demandCost)
            : null;
        const maxSellByDemand = sellPool
          ? Math.floor(sellPool.remaining / sellPool.pointsPerUnit)
          : toTown.demandInfo.demand;

        const maxFeasible = Math.min(maxBuyByGold, maxSellByDemand);
        if (maxFeasible <= 0) continue;

        const opt = findOptimalTradeQty(
          baseBuyPrice,
          buyPool,
          baseSellPrice,
          sellPool,
          maxFeasible,
          goldPrecision2
        );
        if (opt.qty <= 0 || opt.profit <= 0.2) continue;

        const loadEst = settings.useOwnSpeed
          ? estimateSpeedWithCargo(speedState, opt.qty, refSettings, fromId !== currentNodeId)
          : { speed: 1, extraHorsesNeeded: 0, uncoveredGoods: 0 };

        const distMin = resolvePairDistanceMinutes(fromId, toId, townMap, townPricesById, distEngine);
        const tradeHours = Math.max(0.15, (distMin / 60) / Math.max(0.2, loadEst.speed));
        const effectiveHours = settings.includeApproachTime && approachHours > 0
          ? approachHours + tradeHours
          : tradeHours;

        const totalCost = opt.buyQuote.total;
        const totalRevenue = opt.sellQuote.total;
        const totalProfit = opt.profit;
        const roiPct = totalCost > 0 ? (totalProfit / totalCost) * 100 : 0;
        const goldPerHour = totalProfit / Math.max(0.15, effectiveHours);

        routes.push({
          fromId,
          fromName: fromTown.name,
          toId,
          toName: toTown.name,
          goodId: fromTown.trade_good_id,
          goodName: fromTown.trade_good_name,
          qty: opt.qty,
          maxFeasible,
          cappedByMargin: opt.qty < maxFeasible,
          stock: fromTown.trade_stock,
          baseExportPrice: rawExportBase,
          buyUnitFirst: opt.buyQuote.unitFirst,
          buyUnitAvg: opt.buyQuote.average,
          buySurchargeDelta: opt.buyQuote.delta,
          surchargePct: fromTown.surchargePct,
          sellUnitFirst: opt.sellQuote.unitFirst,
          sellUnitAvg: opt.sellQuote.average,
          sellDiscountDelta: opt.sellQuote.delta,
          toDiscountPct: toTown.demandInfo.discountPct,
          marketPrice: toNum(row.market_price, baseSellPrice),
          demandedHere: Boolean(row.demanded_here),
          profitPerUnit: totalProfit / opt.qty,
          totalCost,
          totalRevenue,
          totalProfit,
          roiPct,
          distMin,
          approachHours,
          tradeHours,
          effectiveHours,
          loadedSpeedPct: Math.round(loadEst.speed * 100),
          extraHorsesNeeded: loadEst.extraHorsesNeeded,
          goldPerHour,
          fromTax: fromTown.purchase_tax_percent,
          toTax: toTown.purchase_tax_percent,
          toDemandPct: toTown.demandInfo.pct,
          toDemandRemaining: toTown.demandInfo.demand,
          toSiege: toTown.under_siege,
          fromSiege: fromTown.under_siege,
          fromHostile: fromTown.isHostileTown,
          toHostile: toTown.isHostileTown,
          toDanger: toTown.danger,
          fromDanger: fromTown.danger,
          fromFaction: fromTown.owner_faction_name,
          toFaction: toTown.owner_faction_name,
          isFromCurrent: fromId === currentNodeId
        });
      }
    }

    sortRoutesInPlace(routes, settings.sortBy);
    return routes;
  }

  function sortRoutesInPlace(list, sortKey) {
    list.sort((a, b) => {
      if (sortKey === "totalProfit") return b.totalProfit - a.totalProfit;
      if (sortKey === "roiPct") return b.roiPct - a.roiPct;
      return b.goldPerHour - a.goldPerHour;
    });
  }

  /**
   * Multi-Hop 2-leg Chain Optimizer (`A -> B -> C`) with compounded gold!
   * Simulates selling Leg 1 at `B` (reducing `B`'s market_demand and compounding gold `budget + leg1.totalProfit`)
   * and immediately buying `B`'s export to sell at `C`!
   */
  function computeChains({
    routes,
    townMap,
    goodById,
    townPricesById,
    distEngine,
    budget,
    speedState,
    refSettings,
    dishonourPct = 0,
    goldPrecision2 = true,
    currentNodeId = null,
    townPricingActive = true,
    settings
  }) {
    if (!routes || routes.length === 0) return [];
    const safeBudget = Math.max(0, toNum(budget, 0));

    // Pick candidate Leg 1 routes: prioritize routes from current town + top overall routes
    const fromHere = routes.filter((r) => r.isFromCurrent).slice(0, 10);
    const topGlobal = routes.filter((r) => !r.isFromCurrent).slice(0, 18);
    const leg1Candidates = [...fromHere, ...topGlobal];

    const chains = [];
    for (const leg1 of leg1Candidates) {
      const midTown = townMap.get(leg1.toId);
      if (!midTown || !midTown.trade_good_id || midTown.trade_stock <= 0) continue;
      if (settings.hideSieged && midTown.under_siege) continue;
      if (settings.hideHostile && midTown.isHostileTown) continue;

      const compoundedBudget = safeBudget + leg1.totalProfit;
      const midRows = townPricesById.get(midTown.id);
      const exportRow = midRows?.find((r) => r.trade_good_id === midTown.trade_good_id || r.is_export);
      const rawExportBase = toNum(exportRow?.market_price ?? midTown.export_price, 0);
      if (rawExportBase <= 0) continue;

      const baseBuy2 = applyDishonour(rawExportBase, dishonourPct);
      const good2 = goodById?.get(midTown.trade_good_id);
      const isAdv2 = !good2?.good_tier || good2.good_tier === "advanced";
      const demandCost2 = Math.max(1, Math.floor(toNum(good2?.demand_cost, 1)));
      const buyPool2 = townPricingActive && isAdv2 ? midTown.stockPool : null;

      const maxBuy2 = maxAffordableQty(baseBuy2, midTown.trade_stock, compoundedBudget, buyPool2, goldPrecision2);
      if (maxBuy2 <= 0) continue;

      let bestLeg2 = null;
      let bestScore = -Infinity;

      for (const [endId, endTown] of townMap.entries()) {
        if (endId === midTown.id) continue;
        if (settings.hideSieged && endTown.under_siege) continue;
        if (settings.hideHostile && endTown.isHostileTown) continue;
        if (endTown.demandInfo.ratio < clamp(toNum(settings.minDemandRatio, 0), 0, 1)) continue;

        const endRows = townPricesById.get(endId);
        const row2 = endRows?.find((r) => r.trade_good_id === midTown.trade_good_id);
        if (!row2 || row2.is_export) continue;

        const baseSell2 = toNum(row2.current_price, 0);
        if (baseSell2 <= 0) continue;

        // If `endId === leg1.fromId` (round trip A -> B -> A), A's demand wasn't touched by Leg 1!
        const sellPool2 =
          townPricingActive && isAdv2
            ? makePool(endTown.demandInfo.demand, endTown.demandInfo.capacity, demandCost2)
            : null;
        const maxSell2 = sellPool2
          ? Math.floor(sellPool2.remaining / sellPool2.pointsPerUnit)
          : endTown.demandInfo.demand;

        const maxFeasible2 = Math.min(maxBuy2, maxSell2);
        if (maxFeasible2 <= 0) continue;

        const opt2 = findOptimalTradeQty(baseBuy2, buyPool2, baseSell2, sellPool2, maxFeasible2, goldPrecision2);
        if (opt2.qty <= 0 || opt2.profit <= 0.2) continue;

        const load2 = settings.useOwnSpeed
          ? estimateSpeedWithCargo(speedState, opt2.qty, refSettings, true)
          : { speed: 1 };
        const dist2Min = resolvePairDistanceMinutes(midTown.id, endId, townMap, townPricesById, distEngine);
        const leg2Hours = Math.max(0.15, (dist2Min / 60) / Math.max(0.2, load2.speed));

        const combinedProfit = leg1.totalProfit + opt2.profit;
        const combinedHours = leg1.effectiveHours + leg2Hours;
        const combinedGph = combinedProfit / Math.max(0.2, combinedHours);

        const score =
          settings.sortBy === "totalProfit"
            ? combinedProfit
            : settings.sortBy === "roiPct"
            ? combinedProfit / Math.max(1, safeBudget)
            : combinedGph;

        if (score > bestScore) {
          bestScore = score;
          bestLeg2 = {
            fromId: midTown.id,
            fromName: midTown.name,
            toId: endId,
            toName: endTown.name,
            goodName: midTown.trade_good_name,
            qty: opt2.qty,
            buyAvg: opt2.buyQuote.average,
            sellAvg: opt2.sellQuote.average,
            cost: opt2.buyQuote.total,
            revenue: opt2.sellQuote.total,
            profit: opt2.profit,
            hours: leg2Hours,
            demandedHere: Boolean(row2.demanded_here),
            isRoundTrip: endId === leg1.fromId,
            toHostile: endTown.isHostileTown,
            toDemandPct: endTown.demandInfo.pct
          };
        }
      }

      if (bestLeg2) {
        const totalProfit = leg1.totalProfit + bestLeg2.profit;
        const totalHours = leg1.effectiveHours + bestLeg2.hours;
        chains.push({
          leg1,
          leg2: bestLeg2,
          startBudget: safeBudget,
          midBudget: compoundedBudget,
          endGold: compoundedBudget + bestLeg2.profit,
          totalProfit,
          roiPct: safeBudget > 0 ? (totalProfit / safeBudget) * 100 : 0,
          totalHours,
          goldPerHour: totalProfit / Math.max(0.2, totalHours),
          isFromCurrent: leg1.isFromCurrent,
          isRoundTrip: bestLeg2.isRoundTrip
        });
      }
    }

    sortRoutesInPlace(chains, settings.sortBy);
    return chains.slice(0, 15);
  }

  /**
   * Scan in-stock Village Raw Goods (`trade_stock > 0`) and find best town buyer!
   * Raw goods are exempt from Stock surcharge and Demand discount (`TradeView.js`).
   */
  function computeVillageRawRoutes({
    snapshotNodes,
    goodById,
    townMap,
    townPricesById,
    distEngine,
    budget,
    speedState,
    refSettings,
    dishonourPct = 0,
    stanceByFaction,
    dangerByNode,
    currentNodeId,
    settings
  }) {
    if (!Array.isArray(snapshotNodes) || snapshotNodes.length === 0) return [];
    const safeBudget = Math.max(0, toNum(budget, 0));
    const currentSpeed = settings.useOwnSpeed
      ? Math.max(0.2, toNum(speedState?.group_effective_speed ?? speedState?.individual_effective_speed, 1))
      : 1;

    const results = [];
    for (const v of snapshotNodes) {
      if (!v || v.node_type !== "village" || !v.is_active || !v.trade_good_id) continue;
      const stock = Math.floor(toNum(v.trade_stock, 0));
      if (stock <= 0) continue;
      if (settings.hideSieged && v.under_siege) continue;

      const stance = v.owner_faction_id ? stanceByFaction?.get(v.owner_faction_id) || "neutral" : "neutral";
      if (settings.hideHostile && stance === "hostile") continue;

      const good = goodById?.get(v.trade_good_id);
      if (!good || good.good_tier !== "raw") continue;

      // Village unit price includes village purchase_tax_percent (default 4%) + dishonour
      const taxPct = toNum(v.purchase_tax_percent, 4);
      const estUnitBuy = Math.round(applyDishonour(toNum(good.base_price, 5) * (1 + taxPct / 100), dishonourPct) * 100) / 100;
      if (estUnitBuy <= 0) continue;

      const maxByGold = safeBudget > 0 ? Math.floor(safeBudget / estUnitBuy) : 0;
      const qty = Math.min(stock, maxByGold);
      if (qty <= 0) continue;

      let approachMin = 0;
      if (v.id !== currentNodeId) {
        const dPlayer = distEngine?.hasPlayerOrigin ? distEngine.minutesFromPlayer(v.id) : null;
        if (dPlayer !== null) approachMin = dPlayer;
        else {
          const curNode = snapshotNodes.find((n) => n.id === currentNodeId);
          if (curNode && curNode.x != null && v.x != null) {
            approachMin = Math.round(Math.hypot(curNode.x - v.x, curNode.y - v.y) * 1.1);
          } else {
            approachMin = 300;
          }
        }
      }
      const approachHours = approachMin > 0 ? (approachMin / 60) / currentSpeed : 0;

      // Best town to sell this raw good
      let bestSell = null;
      for (const [toId, toTown] of townMap.entries()) {
        if (settings.hideSieged && toTown.under_siege) continue;
        if (settings.hideHostile && toTown.isHostileTown) continue;
        if (toTown.demandInfo.demand <= 0) continue;

        const rows = townPricesById.get(toId);
        const row = rows?.find((r) => r.trade_good_id === v.trade_good_id);
        if (!row) continue;

        // Raw goods are exempt from town demand discount!
        const sellUnit = toNum(row.current_price, 0);
        const sellQty = Math.min(qty, toTown.demandInfo.demand);
        if (sellQty <= 0 || sellUnit <= estUnitBuy) continue;

        const distMin =
          distEngine?.minutesBetweenNodes(v.id, toId) ??
          (v.x != null && toTown.x != null ? Math.round(Math.hypot(v.x - toTown.x, v.y - toTown.y) * 1.1) : 400);
        const loadEst = settings.useOwnSpeed
          ? estimateSpeedWithCargo(speedState, sellQty, refSettings, v.id !== currentNodeId)
          : { speed: 1 };
        const tradeHours = Math.max(0.1, (distMin / 60) / Math.max(0.2, loadEst.speed));
        const totalHours = (settings.includeApproachTime ? approachHours : 0) + tradeHours;
        const totalCost = roundCents(toCents(estUnitBuy * sellQty));
        const totalRev = roundCents(toCents(sellUnit * sellQty));
        const profit = roundCents(toCents(totalRev - totalCost));
        const roiPct = totalCost > 0 ? (profit / totalCost) * 100 : 0;
        const gph = profit / Math.max(0.15, totalHours);

        const candScore =
          settings.sortBy === "totalProfit"
            ? profit
            : settings.sortBy === "roiPct"
            ? roiPct
            : gph;
        const prevScore = !bestSell
          ? -Infinity
          : settings.sortBy === "totalProfit"
          ? bestSell.totalProfit
          : settings.sortBy === "roiPct"
          ? bestSell.roiPct
          : bestSell.goldPerHour;

        if (candScore > prevScore) {
          bestSell = {
            villageId: v.id,
            villageName: v.name,
            toId,
            toName: toTown.name,
            goodName: good.name,
            qty: sellQty,
            stock,
            buyUnit: estUnitBuy,
            sellUnit,
            totalCost,
            totalRevenue: totalRev,
            totalProfit: profit,
            roiPct,
            approachHours,
            tradeHours,
            effectiveHours: totalHours,
            goldPerHour: gph,
            demandedHere: Boolean(row.demanded_here),
            villageTax: taxPct,
            isHere: v.id === currentNodeId,
            isHostile: stance === "hostile" || toTown.isHostileTown,
            danger: dangerByNode?.get(v.id) || null
          };
        }
      }

      if (bestSell && bestSell.totalProfit > 0.2) {
        results.push(bestSell);
      }
    }

    sortRoutesInPlace(results, settings.sortBy);
    return results.slice(0, 15);
  }

  /**
   * Exact inventory sell analyzer — integrates exact Demand discount curve for every carried stack!
   */
  function analyzeInventory({
    inventory,
    goodById,
    townMap,
    townPricesById,
    distEngine,
    currentNodeId,
    speedState,
    goldPrecision2 = true,
    townPricingActive = true
  }) {
    const effSpeed = Math.max(
      0.2,
      toNum(speedState?.group_effective_speed ?? speedState?.individual_effective_speed, 1)
    );
    const results = [];

    for (const item of inventory || []) {
      const qty = Math.floor(toNum(item.quantity, 0));
      if (qty <= 0) continue;

      const goodId = item.trade_good_id;
      const goodMeta = goodById?.get(goodId);
      const isAdvanced = !goodMeta?.good_tier || goodMeta.good_tier === "advanced";
      const demandCost = Math.max(1, Math.floor(toNum(goodMeta?.demand_cost, 1)));

      // Exact sell quote in current town (if currently in a town and not local export)
      let sellHereTotal = 0;
      let sellHereAvg = 0;
      let sellHereQty = 0;
      if (currentNodeId && townMap.has(currentNodeId) && !item.is_local_export) {
        const curTown = townMap.get(currentNodeId);
        const baseVal = toNum(
          item.unit_value ?? townPricesById.get(currentNodeId)?.find((r) => r.trade_good_id === goodId)?.current_price,
          0
        );
        const curPool =
          townPricingActive && isAdvanced
            ? makePool(curTown.demandInfo.demand, curTown.demandInfo.capacity, demandCost)
            : null;
        const maxHere = curPool ? Math.min(qty, Math.floor(curPool.remaining / curPool.pointsPerUnit)) : qty;
        if (maxHere > 0 && baseVal > 0) {
          const qHere = quoteTrade("sell", baseVal, maxHere, curPool, goldPrecision2);
          sellHereTotal = qHere.total;
          sellHereAvg = qHere.average;
          sellHereQty = maxHere;
        }
      }

      const destinations = [];
      for (const [townId, town] of townMap.entries()) {
        if (townId === item.origin_node_id) continue;
        const rows = townPricesById.get(townId);
        if (!rows) continue;
        const row = rows.find((r) => r.trade_good_id === goodId);
        if (!row || row.is_export) continue;

        const sellPool =
          townPricingActive && isAdvanced
            ? makePool(town.demandInfo.demand, town.demandInfo.capacity, demandCost)
            : null;
        const maxSellQty = sellPool
          ? Math.min(qty, Math.floor(sellPool.remaining / sellPool.pointsPerUnit))
          : Math.min(qty, town.demandInfo.demand);
        if (maxSellQty <= 0) continue;

        // Note: `get_trade_town_prices` `current_price` uses producer->town distance bonus.
        // Since carried goods came from `item.origin_node_id` (the producer), `row.current_price` is exact!
        const baseSell = townId === currentNodeId && item.unit_value != null
          ? toNum(item.unit_value, row.current_price)
          : toNum(row.current_price, 0);
        const q = quoteTrade("sell", baseSell, maxSellQty, sellPool, goldPrecision2);

        let distMin = 0;
        if (townId !== currentNodeId) {
          const dPlayer = distEngine?.hasPlayerOrigin ? distEngine.minutesFromPlayer(townId) : null;
          distMin =
            dPlayer !== null
              ? dPlayer
              : currentNodeId && townMap.has(currentNodeId)
              ? resolvePairDistanceMinutes(currentNodeId, townId, townMap, townPricesById, distEngine)
              : 600;
        }
        const travelHours = distMin > 0 ? (distMin / 60) / effSpeed : 0;
        const vsHereTotal = roundCents(toCents(q.total) - toCents(sellHereTotal));

        destinations.push({
          townId,
          townName: town.name,
          isCurrent: townId === currentNodeId,
          sellAvg: q.average,
          sellFirst: q.unitFirst,
          discountDelta: q.delta,
          demandedHere: Boolean(row.demanded_here),
          maxSellQty,
          totalSale: q.total,
          vsHereTotal,
          travelHours,
          extraGph: travelHours > 0 ? vsHereTotal / travelHours : 0,
          demandPct: town.demandInfo.pct,
          underSiege: town.under_siege,
          isHostile: town.isHostileTown
        });
      }

      destinations.sort((a, b) => b.totalSale - a.totalSale);

      results.push({
        inventoryId: item.inventory_id,
        goodId,
        goodName: String(item.good_name || "").replace(/\s*—\s*Local export$/i, ""),
        originTownId: item.origin_node_id,
        originName: item.origin_name,
        quantity: qty,
        isLocalExport: Boolean(item.is_local_export),
        sellHereQty,
        sellHereAvg,
        sellHereTotal,
        topDestinations: destinations.slice(0, 5)
      });
    }

    return results;
  }

  /**
   * Count all clan combat parties and soldiers stationed in (or marching toward) every town/settlement.
   * Resolves `attached_to_army_id` so attached clan parties inherit their host's node without double-counting,
   * and excludes chartered caravans (`is_caravan`) & bandits (`is_bandit`).
   */
  function computeClanForcesByNode({ snapshot, myFactionId, currentNodeId = null, myArmyId = null }) {
    if (!myFactionId || !Array.isArray(snapshot?.armies)) {
      return {
        hasClan: Boolean(myFactionId),
        totalSquads: 0,
        totalSoldiers: 0,
        currentTown: null,
        towns: []
      };
    }

    const armyById = new Map();
    for (const a of snapshot.armies) {
      if (a?.id) armyById.set(a.id, a);
    }

    const nodeById = new Map();
    for (const n of snapshot.nodes || []) {
      if (n?.id) nodeById.set(n.id, n);
    }

    const resolveCarrier = (army) => {
      let cur = army;
      let hop = 0;
      while (
        cur &&
        !cur.current_node_id &&
        !cur.current_road_id &&
        cur.attached_to_army_id &&
        armyById.has(cur.attached_to_army_id) &&
        hop++ < 4
      ) {
        cur = armyById.get(cur.attached_to_army_id);
      }
      return cur || army;
    };

    const byNode = new Map();
    const ensureBucket = (nodeId) => {
      if (!byNode.has(nodeId)) {
        const node = nodeById.get(nodeId) || {};
        const garrison =
          node.owner_faction_id === myFactionId
            ? Math.max(0, Math.floor(toNum(node.garrison ?? node.garrison_troops, 0)))
            : 0;
        byNode.set(nodeId, {
          nodeId,
          nodeName: node.name || "—",
          nodeType: node.node_type || "town",
          underSiege: Boolean(node.under_siege),
          isCurrent: nodeId === currentNodeId,
          squadCount: 0,
          soldierCount: 0,
          incomingSquads: 0,
          incomingSoldiers: 0,
          garrisonTroops: garrison,
          squads: [],
          incomingList: []
        });
      }
      return byNode.get(nodeId);
    };

    let totalSquads = 0;
    let totalSoldiers = 0;

    for (const a of snapshot.armies) {
      if (!a || a.is_bandit || a.is_caravan || a.merged_into_army_id) continue;
      if (a.faction_id !== myFactionId) continue;

      const troops = Math.max(0, Math.floor(toNum(a.troop_count, 0)));
      totalSquads += 1;
      totalSoldiers += troops;

      const carrier = resolveCarrier(a);
      const isMoving = Boolean(carrier.current_road_id || carrier.status === "moving");

      if (!isMoving && carrier.current_node_id && nodeById.has(carrier.current_node_id)) {
        const b = ensureBucket(carrier.current_node_id);
        b.squadCount += 1;
        b.soldierCount += troops;
        b.squads.push({
          id: a.id,
          name: a.name || "—",
          troops,
          isYou: a.id === myArmyId,
          status: carrier.status || "idle"
        });
      } else if (isMoving) {
        const destId = carrier.route_destination_id || carrier.to_node_id;
        if (destId && nodeById.has(destId)) {
          const b = ensureBucket(destId);
          b.incomingSquads += 1;
          b.incomingSoldiers += troops;
          b.incomingList.push({
            id: a.id,
            name: a.name || "—",
            troops,
            isYou: a.id === myArmyId,
            arrivalAt: carrier.arrival_at || null
          });
        }
      }
    }

    const towns = [...byNode.values()].filter((b) => b.squadCount > 0 || b.incomingSquads > 0);
    for (const t of towns) {
      t.squads.sort((x, y) => (x.isYou !== y.isYou ? (x.isYou ? -1 : 1) : y.troops - x.troops));
      t.incomingList.sort((x, y) => y.troops - x.troops);
    }

    towns.sort((a, b) => {
      if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
      if (b.soldierCount !== a.soldierCount) return b.soldierCount - a.soldierCount;
      return b.incomingSoldiers - a.incomingSoldiers;
    });

    const currentTown = currentNodeId ? byNode.get(currentNodeId) || null : null;

    return {
      hasClan: true,
      totalSquads,
      totalSoldiers,
      currentTown,
      towns
    };
  }

  /**
   * Demand-Split Advisor: When the #1 export route from the current town caps quantity due to
   * destination Demand discount (`cappedByMargin`), checks if buying additional units on the SAME stock curve
   * and selling the excess at the #2 buyer town increases total profit by >= 12% and >= 8g.
   */
  function computeSplitTradeAdvice({
    currentRoutes,
    townMap,
    goodById,
    townPricesById,
    budget,
    dishonourPct = 0,
    goldPrecision2 = true,
    townPricingActive = true
  }) {
    if (!Array.isArray(currentRoutes) || currentRoutes.length < 2) return null;
    const r1 = currentRoutes[0];
    const r2 = currentRoutes[1];
    if (!r1 || !r2 || r1.fromId !== r2.fromId) return null;

    const fromTown = townMap.get(r1.fromId);
    const town2 = townMap.get(r2.toId);
    if (!fromTown || !town2) return null;

    const safeBudget = Math.max(0, toNum(budget, 0));
    if (r1.totalCost >= safeBudget * 0.92 || r1.qty >= fromTown.trade_stock) return null;

    const fromRows = townPricesById.get(fromTown.id);
    const exportRow = fromRows?.find((r) => r.trade_good_id === fromTown.trade_good_id || r.is_export);
    const rawExportBase = toNum(exportRow?.market_price ?? fromTown.export_price, 0);
    if (rawExportBase <= 0) return null;

    const baseBuy = applyDishonour(rawExportBase, dishonourPct);
    const goodMeta = goodById?.get(fromTown.trade_good_id);
    const isAdvanced = !goodMeta?.good_tier || goodMeta.good_tier === "advanced";
    const demandCost = Math.max(1, Math.floor(toNum(goodMeta?.demand_cost, 1)));
    const buyPool = townPricingActive && isAdvanced ? fromTown.stockPool : null;

    const maxTotalBuy = maxAffordableQty(baseBuy, fromTown.trade_stock, safeBudget, buyPool, goldPrecision2);
    if (maxTotalBuy <= r1.qty) return null;

    const dest2Row = townPricesById.get(town2.id)?.find((r) => r.trade_good_id === fromTown.trade_good_id);
    if (!dest2Row || dest2Row.is_export) return null;
    const baseSell2 = toNum(dest2Row.current_price, 0);
    if (baseSell2 <= 0) return null;

    const sellPool2 =
      townPricingActive && isAdvanced
        ? makePool(town2.demandInfo.demand, town2.demandInfo.capacity, demandCost)
        : null;
    const maxSell2 = sellPool2
      ? Math.floor(sellPool2.remaining / sellPool2.pointsPerUnit)
      : town2.demandInfo.demand;

    const maxExtra = Math.min(maxTotalBuy - r1.qty, maxSell2);
    if (maxExtra <= 0) return null;

    let bestExtra = 0;
    let bestCombinedProfit = r1.totalProfit;
    let bestCombinedCost = r1.totalCost;

    // Sample candidate extra quantities (exact step for small caps, strided + fine search for large caps)
    const step = maxExtra > 80 ? Math.ceil(maxExtra / 40) : 1;
    for (let q2 = 1; q2 <= maxExtra; q2 += step) {
      const totalBuyCost = quoteTradeRaw("buy", baseBuy, r1.qty + q2, buyPool, goldPrecision2).total;
      if (totalBuyCost > safeBudget + 1e-6) break;
      const rev2 = quoteTradeRaw("sell", baseSell2, q2, sellPool2, goldPrecision2).total;
      const combProfit = roundCents(toCents(r1.totalRevenue + rev2) - toCents(totalBuyCost));
      if (combProfit > bestCombinedProfit) {
        bestCombinedProfit = combProfit;
        bestExtra = q2;
        bestCombinedCost = totalBuyCost;
      }
    }

    if (step > 1 && bestExtra > 0) {
      const lo = Math.max(1, bestExtra - step);
      const hi = Math.min(maxExtra, bestExtra + step);
      for (let q2 = lo; q2 <= hi; q2++) {
        const totalBuyCost = quoteTradeRaw("buy", baseBuy, r1.qty + q2, buyPool, goldPrecision2).total;
        if (totalBuyCost > safeBudget + 1e-6) continue;
        const rev2 = quoteTradeRaw("sell", baseSell2, q2, sellPool2, goldPrecision2).total;
        const combProfit = roundCents(toCents(r1.totalRevenue + rev2) - toCents(totalBuyCost));
        if (combProfit > bestCombinedProfit) {
          bestCombinedProfit = combProfit;
          bestExtra = q2;
          bestCombinedCost = totalBuyCost;
        }
      }
    }

    const extraProfit = roundCents(toCents(bestCombinedProfit) - toCents(r1.totalProfit));
    if (bestExtra <= 0 || extraProfit < Math.max(8, r1.totalProfit * 0.1)) return null;

    return {
      totalQty: r1.qty + bestExtra,
      q1: r1.qty,
      town1Id: r1.toId,
      town1Name: r1.toName,
      q2: bestExtra,
      town2Id: r2.toId,
      town2Name: r2.toName,
      combinedCost: bestCombinedCost,
      combinedProfit: bestCombinedProfit,
      extraProfit
    };
  }

  /**
   * Pack-Animal Logistics Optimizer: calculates speed boost and real minutes saved by adding donkeys.
   */
  function analyzePackAnimalUpgrade({ route, speedState, refSettings, donkeyPrice = 15 }) {
    if (!route || !speedState || speedState.horse_allocation_version !== 1) return null;
    if (route.loadedSpeedPct >= 93 || !(route.extraHorsesNeeded > 0) || !(route.distMin > 0)) return null;

    const addDonkeys = Math.max(1, Math.min(route.extraHorsesNeeded, 15));
    const simState = {
      ...speedState,
      horses: Math.max(0, Math.floor(toNum(speedState.horses, 0))) + addDonkeys
    };
    const upgraded = estimateSpeedWithCargo(simState, route.qty, refSettings, !route.isFromCurrent);
    const newSpeedPct = Math.round(upgraded.speed * 100);
    const gainPct = newSpeedPct - route.loadedSpeedPct;
    if (gainPct < 6) return null;

    const oldRealMin = Math.round(route.distMin / Math.max(0.2, route.loadedSpeedPct / 100));
    const newRealMin = Math.round(route.distMin / Math.max(0.2, upgraded.speed));
    const savedMin = oldRealMin - newRealMin;
    if (savedMin < 4) return null;

    return {
      donkeys: addDonkeys,
      cost: Math.round(addDonkeys * Math.max(1, toNum(donkeyPrice, 15))),
      oldSpeedPct: route.loadedSpeedPct,
      newSpeedPct,
      savedMin
    };
  }

  /**
   * Step-by-Step Autopilot State Machine (and architectural foundation for future route automation).
   */
  function computeAutopilotState({
    myArmy,
    snapshotNodes,
    currentNodeId,
    inventoryAdvice,
    currentRoutes,
    routes
  }) {
    const nodes = snapshotNodes || [];
    if (myArmy && (myArmy.status === "moving" || myArmy.current_road_id)) {
      const destId = myArmy.route_destination_id || myArmy.to_node_id || null;
      const destNode = nodes.find((n) => n.id === destId);
      const arrivalMs = myArmy.arrival_at ? Date.parse(myArmy.arrival_at) : NaN;
      const etaMs = Number.isFinite(arrivalMs) ? Math.max(0, arrivalMs - Date.now()) : null;
      return {
        phase: "TRANSIT",
        destId,
        destName: destNode?.name || "—",
        etaMs,
        arrivalAt: myArmy.arrival_at || null
      };
    }

    if (Array.isArray(inventoryAdvice) && inventoryAdvice.length > 0) {
      const first = inventoryAdvice[0];
      const bestDest = first.topDestinations?.[0];
      if (bestDest) {
        if (bestDest.isCurrent && first.sellHereQty > 0) {
          return {
            phase: "SELL_HERE",
            goodName: first.goodName,
            qty: first.sellHereQty,
            townId: bestDest.townId,
            townName: bestDest.townName,
            amount: first.sellHereTotal
          };
        }
        return {
          phase: "MOVE_TO_SELL",
          goodName: first.goodName,
          qty: first.quantity,
          townId: bestDest.townId,
          townName: bestDest.townName,
          amount: bestDest.totalSale,
          hours: bestDest.travelHours
        };
      }
    }

    if (Array.isArray(currentRoutes) && currentRoutes.length > 0) {
      const r = currentRoutes[0];
      return {
        phase: "BUY_HERE",
        goodName: r.goodName,
        qty: r.qty,
        fromId: r.fromId,
        fromName: r.fromName,
        toId: r.toId,
        toName: r.toName,
        profit: r.totalProfit
      };
    }

    if (Array.isArray(routes) && routes.length > 0) {
      const r = routes[0];
      return {
        phase: "MOVE_TO_BUY",
        goodName: r.goodName,
        qty: r.qty,
        fromId: r.fromId,
        fromName: r.fromName,
        toId: r.toId,
        toName: r.toName,
        profit: r.totalProfit
      };
    }

    return null;
  }

  /**
   * Radar Threat Detector: checks player's current node and 1-hop road neighbors for hostile clan forces.
   */
  function checkImmediateThreats({ currentNodeId, myArmy, roads, dangerByNode, snapshotNodes }) {
    if (!dangerByNode || dangerByNode.size === 0) return null;
    const watchIds = new Set();
    if (currentNodeId) watchIds.add(currentNodeId);
    if (myArmy?.to_node_id) watchIds.add(myArmy.to_node_id);
    if (myArmy?.from_node_id) watchIds.add(myArmy.from_node_id);

    const anchors = [...watchIds];
    for (const r of roads || []) {
      if (!r?.is_active || toNum(r.travel_minutes, 999) > 45) continue;
      if (anchors.includes(r.node_a_id)) watchIds.add(r.node_b_id);
      if (anchors.includes(r.node_b_id)) watchIds.add(r.node_a_id);
    }

    let worst = null;
    for (const nid of watchIds) {
      const d = dangerByNode.get(nid);
      if (d && d.hostileTroops > 0) {
        if (!worst || d.hostileTroops > worst.hostileTroops) {
          const node = (snapshotNodes || []).find((n) => n.id === nid);
          worst = {
            nodeId: nid,
            nodeName: node?.name || "—",
            hostileTroops: d.hostileTroops,
            hostileArmies: d.hostileArmies
          };
        }
      }
    }
    return worst;
  }

  /**
   * Direct A -> B Pair Checker (shows exact buy/sell prices even if the trip LOSES money!).
   */
  function evaluatePairRoute({
    fromId,
    toId,
    townMap,
    goodById,
    townPricesById,
    distEngine,
    budget,
    speedState,
    refSettings,
    dishonourPct = 0,
    goldPrecision2 = true,
    townPricingActive = true
  }) {
    const fromTown = townMap?.get(fromId);
    const toTown = townMap?.get(toId);
    if (!fromTown || !toTown) return null;
    if (fromId === toId) return { sameTown: true, fromName: fromTown.name };

    const fromRows = townPricesById?.get(fromId);
    const exportRow = fromRows?.find((r) => r.trade_good_id === fromTown.trade_good_id || r.is_export);
    const rawExportBase = toNum(exportRow?.market_price ?? fromTown.export_price, 0);
    const goodMeta = goodById?.get(fromTown.trade_good_id);
    const isAdvanced = !goodMeta?.good_tier || goodMeta.good_tier === "advanced";
    const demandCost = Math.max(1, Math.floor(toNum(goodMeta?.demand_cost, 1)));

    const destRows = townPricesById?.get(toId);
    const sellRow = destRows?.find((r) => r.trade_good_id === fromTown.trade_good_id);

    if (!fromTown.trade_good_id || rawExportBase <= 0 || !sellRow || sellRow.is_export) {
      return {
        unavailable: true,
        fromName: fromTown.name,
        toName: toTown.name,
        goodName: fromTown.trade_good_name || "—"
      };
    }

    const baseBuy = applyDishonour(rawExportBase, dishonourPct);
    const baseSell = toNum(sellRow.current_price, 0);
    const buyPool = townPricingActive && isAdvanced ? fromTown.stockPool : null;
    const sellPool =
      townPricingActive && isAdvanced
        ? makePool(toTown.demandInfo.demand, toTown.demandInfo.capacity, demandCost)
        : null;

    const buy1 = quoteTrade("buy", baseBuy, 1, buyPool, goldPrecision2);
    const sell1 = quoteTrade("sell", baseSell, 1, sellPool, goldPrecision2);
    const net1 = roundCents(toCents(sell1.unitFirst) - toCents(buy1.unitFirst));

    const maxBuyByGold = maxAffordableQty(baseBuy, fromTown.trade_stock, Math.max(0, toNum(budget, 0)), buyPool, goldPrecision2);
    const maxSellByDemand = sellPool
      ? Math.floor(sellPool.remaining / sellPool.pointsPerUnit)
      : toTown.demandInfo.demand;
    const maxFeasible = Math.min(maxBuyByGold, maxSellByDemand);

    const opt =
      maxFeasible > 0
        ? findOptimalTradeQty(baseBuy, buyPool, baseSell, sellPool, maxFeasible, goldPrecision2)
        : { qty: 0, buyQuote: null, sellQuote: null, profit: 0 };

    const distMin = resolvePairDistanceMinutes(fromId, toId, townMap, townPricesById, distEngine);
    const loadEst = estimateSpeedWithCargo(speedState, Math.max(0, opt.qty), refSettings, true);
    const travelHours = Math.max(0.15, (distMin / 60) / Math.max(0.2, loadEst.speed));

    return {
      fromId,
      fromName: fromTown.name,
      toId,
      toName: toTown.name,
      goodName: fromTown.trade_good_name,
      stock: fromTown.trade_stock,
      stockCap: fromTown.trade_capacity,
      surchargePct: fromTown.surchargePct,
      toDemand: toTown.demandInfo.demand,
      toDemandCap: toTown.demandInfo.capacity,
      toDemandPct: toTown.demandInfo.pct,
      discountPct: toTown.demandInfo.discountPct,
      demandedHere: Boolean(sellRow.demanded_here),
      buyUnitFirst: buy1.unitFirst,
      sellUnitFirst: sell1.unitFirst,
      netPerUnit: net1,
      profitable: opt.qty > 0 && opt.profit > 0,
      qty: opt.qty,
      totalCost: opt.buyQuote?.total || 0,
      totalRevenue: opt.sellQuote?.total || 0,
      totalProfit: opt.profit || 0,
      distMin,
      travelHours,
      goldPerHour: opt.profit > 0 ? opt.profit / travelHours : 0,
      toSiege: toTown.under_siege,
      toHostile: toTown.isHostileTown
    };
  }

  root.STRAT_OPTIMIZER = Object.freeze({
    getDishonourSurchargePct,
    makePool,
    poolModifierFraction,
    quoteTrade,
    maxAffordableQty,
    findOptimalTradeQty,
    estimateSpeedWithCargo,
    buildDistanceEngine,
    resolveClanStances,
    buildDangerByNode,
    getDemandInfo,
    buildTownMap,
    computeRoutes,
    computeChains,
    computeVillageRawRoutes,
    analyzeInventory,
    computeClanForcesByNode,
    computeSplitTradeAdvice,
    analyzePackAnimalUpgrade,
    computeAutopilotState,
    checkImmediateThreats,
    evaluatePairRoute
  });
})(globalThis);
