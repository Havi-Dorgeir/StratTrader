/* global globalThis */
(function initStratTraderArmyBuilder(root) {
  "use strict";

  function toNum(v, fallback = 0) {
    if (v === null || v === undefined || v === "") return fallback;
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  // Exact Vigor thresholds from StratLords `EquipmentDrawer.js` (`Hn` & `Qn`)
  const VIGOR_THRESHOLDS = {
    body: [13, 18, 27, 36, 46],
    head: [14, 22, 30, 36, 41],
    hands: [7, 12, 15, 18, 21],
    feet: [7, 12, 16, 19, 21]
  };

  const VIGOR_OVERRIDES = new Map([
    ["bb_plate_gauntlets", 4],
    ["bb_plate_gauntlets_trim", 4],
    ["bb_bascinet_visor", 4],
    ["bb_bascinet_klappvisor_1", 4],
    ["bb_bascinet_klappvisor_2", 4],
    ["bb_bascinet_klappvisor_2_torse", 4],
    ["bb_bascinet_klappvisor_2_strapless", 4],
    ["bb_bascinet_klappvisor_3", 4],
    ["bb_bascinet_spoleto_1", 5]
  ]);

  const ARMOR_STAT_BY_GROUP = {
    body: "body_armor",
    head: "head_armor",
    shoulders: "body_armor",
    hands: "arm_armor",
    feet: "leg_armor",
    horse_armour: "body_armor"
  };

  /**
   * Clean Bannerlord localization tags (`{=xyz}`, `{@Plural}`) from item names.
   */
  function cleanItemName(name) {
    return String(name ?? "")
      .replace(/\{@Plural\}[\s\S]*$/, "")
      .replace(/^\{=[^}]*\}/, "")
      .trim();
  }

  /**
   * Compute exact StratLords Vigor requirement (1..6) for full movement speed on foot.
   * Each missing Vigor point costs -10% foot speed!
   */
  function computeVigor(item) {
    const gk = item?.group_key;
    const thresholds = VIGOR_THRESHOLDS[gk];
    if (!thresholds && gk !== "shoulders") return null;

    if (item.bannerlord_item_id && VIGOR_OVERRIDES.has(item.bannerlord_item_id)) {
      return VIGOR_OVERRIDES.get(item.bannerlord_item_id);
    }

    const stats = item.bannerlord_stats || {};
    const statKey = ARMOR_STAT_BY_GROUP[gk];
    const mainVal = statKey ? toNum(stats[statKey], -1) : -1;
    if (mainVal < 0) return null;

    if (thresholds) {
      let vig = 1;
      for (const t of thresholds) {
        if (mainVal < t) break;
        vig += 1;
      }
      return vig;
    }

    // Shoulders formula from EquipmentDrawer.js
    const head = toNum(stats.head_armor, 0);
    const arm = toNum(stats.arm_armor, 0);
    const leg = toNum(stats.leg_armor, 0);
    const raw = (head * 1.2 + mainVal + leg + arm) * 0.216 - 0.4;
    return clamp(Math.round(raw), 1, 6);
  }

  /**
   * Classify melee weapon into `"one_handed"` | `"two_handed"` | `"polearm"`.
   * Mirrors `EquipmentDrawer.js` `tn()`.
   */
  function classifyMeleeSubType(item) {
    const stats = item.bannerlord_stats || {};
    for (const src of [stats.crafting_template, stats.weapon_class, item.bannerlord_item_type]) {
      const s = String(src ?? "")
        .replace(/[^a-z]/gi, "")
        .toLowerCase()
        .replace(/^wl/, "");
      if (!s) continue;
      if (s.includes("polearm") || ["spear", "lance", "pike", "staff"].includes(s)) {
        return "polearm";
      }
      if (s.startsWith("twohanded")) return "two_handed";
      if (s.startsWith("onehanded") || ["mace", "axe", "sword", "dagger", "pick"].includes(s)) {
        return "one_handed";
      }
    }
    if (/\b(spear|lance|pike|halberd|glaive|bill|voulge|menavlion|kontos)\b/i.test(item.name || "")) {
      return "polearm";
    }
    return "one_handed";
  }

  /**
   * Normalize and enrich all ~1,017 military items with resolved crafted weapon stats (`meleeDamageMap`).
   */
  function normalizeCatalog(rawItems, meleeDamageMap = null) {
    const out = [];
    for (const item of rawItems || []) {
      if (!item || !item.item_key) continue;
      const price =
        item.buy_price != null && Number.isFinite(Number(item.buy_price)) && Number(item.buy_price) > 0
          ? Number(item.buy_price)
          : Number(item.base_buy_price ?? 0);
      const purchasable = item.available_for_purchase !== false && price > 0;

      const rawStats = item.bannerlord_stats && typeof item.bannerlord_stats === "object" ? item.bannerlord_stats : {};
      const craftedExtra =
        item.bannerlord_item_id && meleeDamageMap && meleeDamageMap[item.bannerlord_item_id]
          ? meleeDamageMap[item.bannerlord_item_id]
          : null;
      const extraStats = craftedExtra?.stats || {};

      const swingDmg = toNum(rawStats.swing_damage ?? extraStats.swing_damage, 0);
      const thrustDmg = toNum(rawStats.thrust_damage ?? extraStats.thrust_damage, 0);
      const swingType = String(rawStats.swing_damage_type ?? extraStats.swing_damage_type ?? "").toLowerCase();
      const thrustType = String(rawStats.thrust_damage_type ?? extraStats.thrust_damage_type ?? "").toLowerCase();
      const speedRating = toNum(rawStats.swing_speed ?? rawStats.speed_rating ?? extraStats.speed_rating, 0);
      const thrustSpeed = toNum(rawStats.thrust_speed ?? extraStats.thrust_speed, 0);
      const weaponLength = toNum(rawStats.weapon_length ?? extraStats.weapon_length, 0);
      const weight = toNum(rawStats.weight, 0);

      let slotCategory = item.group_key || "";
      const bType = item.bannerlord_item_type || "";

      if (bType === "Shield" || item.item_key === "shield") {
        slotCategory = "shield";
      } else if (bType === "Bow" || item.item_key === "bow" || item.item_key === "longbow") {
        slotCategory = "bow";
      } else if (bType === "Crossbow" || item.item_key === "crossbow") {
        slotCategory = "crossbow";
      } else if (bType === "Arrows" || item.item_key === "arrow") {
        slotCategory = "arrows";
      } else if (bType === "Bolts" || item.item_key === "bolt") {
        slotCategory = "bolts";
      } else if (bType === "Thrown") {
        slotCategory = "thrown";
      } else if (item.group_key === "melee") {
        slotCategory = classifyMeleeSubType(item);
      }

      const dmgTypes = new Set();
      if (swingDmg > 0 && swingType) dmgTypes.add(swingType);
      if (thrustDmg > 0 && thrustType) dmgTypes.add(thrustType);
      if (Array.isArray(craftedExtra?.types)) {
        for (const t of craftedExtra.types) dmgTypes.add(String(t).toLowerCase());
      }
      if (["bow", "crossbow", "arrows", "bolts"].includes(slotCategory)) {
        dmgTypes.add("pierce");
      }

      const vigor = computeVigor(item);
      const headArmor = toNum(rawStats.head_armor, 0);
      const bodyArmor = toNum(rawStats.body_armor, 0);
      const armArmor = toNum(rawStats.arm_armor, 0);
      const legArmor = toNum(rawStats.leg_armor, 0);
      const shieldHp = toNum(rawStats.hit_points, 0);
      const stackAmount = toNum(rawStats.stack_amount, 0);
      const accuracy = toNum(rawStats.accuracy, 0);
      const missileSpeed = toNum(rawStats.missile_speed, 0);
      const mountSpeed = toNum(rawStats.speed, 0);
      const mountManeuver = toNum(rawStats.maneuver, 0);
      const mountCharge = toNum(rawStats.charge_damage, 0);
      const mountExtraHp = toNum(rawStats.extra_health, 0);
      const familyType = toNum(rawStats.family_type, 1); // 1 = horse, 2 = camel
      const isDonkey = item.item_key === "stratlords_donkey" || /donkey/i.test(item.name || "");
      const isLightCrossbow = String(rawStats.item_usage || "") === "crossbow_light";

      out.push({
        itemKey: item.item_key,
        bannerlordId: item.bannerlord_item_id || "",
        name: cleanItemName(item.name || item.bannerlord_name || item.item_key),
        groupKey: item.group_key,
        slotCategory,
        style: item.style || null,
        price,
        usingFallbackPrice: !(item.buy_price != null && Number(item.buy_price) > 0),
        sellPrice: toNum(item.sell_price, 0),
        ownedQty: Math.max(0, Math.floor(toNum(item.quantity, 0))),
        stockAvailable: item.stock_available != null ? Math.max(0, Math.floor(toNum(item.stock_available, 0))) : null,
        purchasable,
        vigor,
        weight,
        swingDmg,
        thrustDmg,
        swingType: swingType || (dmgTypes.has("blunt") ? "blunt" : dmgTypes.has("cut") ? "cut" : ""),
        thrustType: thrustType || (dmgTypes.has("pierce") ? "pierce" : ""),
        dmgTypes,
        speedRating,
        thrustSpeed,
        weaponLength,
        headArmor,
        bodyArmor,
        armArmor,
        legArmor,
        shieldHp,
        stackAmount,
        accuracy,
        missileSpeed,
        mountSpeed,
        mountManeuver,
        mountCharge,
        mountExtraHp,
        familyType,
        isDonkey,
        isLightCrossbow,
        deployable: rawStats.deployable || null
      });
    }
    return out;
  }

  /**
   * Score an item's combat effectiveness for a specific slot and combat focus.
   * Grounded in real Bannerlord / Warlords multiplayer mechanics:
   * - Blunt damage ignores heavy armor soak far better than Cut; Pierce excels on thrusts/lances/bolts.
   * - Weapon speed & reach determine initiative in group melee.
   * - Head & Body armor carry the highest hit-probability weight.
   */
  function scoreItem(it, focus = "balanced", roleHint = "") {
    const antiArmor = focus === "antiArmor";
    const dmgMult = (dType) => {
      if (dType === "blunt") return antiArmor ? 1.55 : 1.24;
      if (dType === "pierce") return antiArmor ? 1.32 : 1.14;
      return 1.0;
    };

    switch (it.slotCategory) {
      case "head":
        return it.headArmor * 1.3 - it.weight * 0.15;
      case "body":
        return it.bodyArmor * 1.2 + it.armArmor * 0.65 + it.legArmor * 0.65 - it.weight * 0.08;
      case "shoulders":
        return it.bodyArmor * 1.15 + it.headArmor * 0.8 + it.armArmor * 0.6 - it.weight * 0.1;
      case "hands":
        return it.armArmor * 1.15 - it.weight * 0.1;
      case "feet":
        return it.legArmor * 1.15 - it.weight * 0.1;
      case "shield":
        return it.shieldHp * 0.22 + it.weaponLength * 0.22 + it.speedRating * 0.18 + it.bodyArmor * 0.8;
      case "one_handed": {
        const sw = it.swingDmg * dmgMult(it.swingType);
        const th = it.thrustDmg * dmgMult(it.thrustType);
        const bestHit = Math.max(sw, th * 1.05);
        if (bestHit <= 0) return 0;
        const versatility = sw > 0 && th > 0 ? 4 : 0;
        return bestHit * 1.05 + it.speedRating * 0.42 + it.weaponLength * 0.18 + versatility;
      }
      case "two_handed": {
        const sw = it.swingDmg * dmgMult(it.swingType);
        const th = it.thrustDmg * dmgMult(it.thrustType);
        const bestHit = Math.max(sw, th);
        if (bestHit <= 0) return 0;
        return bestHit * 1.15 + it.speedRating * 0.45 + it.weaponLength * 0.22;
      }
      case "polearm": {
        if (roleHint === "cavalry") {
          // Cavalry lance: reach (150..240) + pierce thrust damage
          if (it.thrustDmg <= 0 || it.weaponLength < 135) return 0;
          return it.thrustDmg * dmgMult(it.thrustType || "pierce") * 1.2 + it.weaponLength * 0.35 + it.thrustSpeed * 0.25;
        }
        if (roleHint === "pikemen") {
          // Anti-cav pike / halberd: long reach >= 145
          if (it.weaponLength < 140) return 0;
          const th = it.thrustDmg * dmgMult(it.thrustType || "pierce") * 1.25;
          const sw = it.swingDmg * dmgMult(it.swingType) * 0.95;
          const best = Math.max(th, sw);
          if (best <= 0) return 0;
          return best + it.weaponLength * 0.38 + Math.max(it.thrustSpeed, it.speedRating) * 0.25;
        }
        const best = Math.max(
          it.swingDmg * dmgMult(it.swingType),
          it.thrustDmg * dmgMult(it.thrustType || "pierce") * 1.1
        );
        if (best <= 0) return 0;
        return best + it.weaponLength * 0.28 + Math.max(it.speedRating, it.thrustSpeed) * 0.3;
      }
      case "bow": {
        if (it.thrustDmg <= 0) return 0;
        return it.thrustDmg * 1.35 + it.missileSpeed * 0.55 + it.accuracy * 0.45 + it.speedRating * 0.22;
      }
      case "arrows": {
        return (it.thrustDmg + 1) * 9 + it.stackAmount * 1.4;
      }
      case "crossbow": {
        if (it.thrustDmg <= 0) return 0;
        const dmgW = antiArmor ? 1.5 : 1.25;
        return it.thrustDmg * dmgW + it.missileSpeed * 0.5 + it.accuracy * 0.45 + it.speedRating * 0.2;
      }
      case "bolts": {
        return (it.thrustDmg + 1) * 9.5 + it.stackAmount * 1.5;
      }
      case "thrown": {
        if (it.thrustDmg <= 0) return 0;
        return it.thrustDmg * 0.8 + it.stackAmount * 5 + it.missileSpeed * 0.35;
      }
      case "mounts": {
        if (it.isDonkey) return roleHint === "pack" ? 100 : 0; // never put combat cavalry on a Donkey!
        return it.mountSpeed * 1.2 + Math.max(0, it.mountExtraHp) * 0.65 + it.mountCharge * 3.2 + it.mountManeuver * 0.45;
      }
      case "horse_armour": {
        return it.bodyArmor * 2.2 + 5; // +5 baseline because mount REQUIRES a saddle/barding to deploy!
      }
      default:
        return 0;
    }
  }

  /**
   * Short human-readable stat summary string for UI cards.
   */
  function summarizeItemStats(it) {
    const parts = [];
    if (["head", "body", "shoulders", "hands", "feet"].includes(it.slotCategory)) {
      if (it.headArmor > 0) parts.push(`Гол. ${it.headArmor}`);
      if (it.bodyArmor > 0) parts.push(`Тело ${it.slotCategory === "shoulders" ? "+" : ""}${it.bodyArmor}`);
      if (it.armArmor > 0) parts.push(`Руки ${it.armArmor}`);
      if (it.legArmor > 0) parts.push(`Ноги ${it.legArmor}`);
      if (it.vigor != null) parts.push(`Vig ${it.vigor}`);
    } else if (it.slotCategory === "shield") {
      parts.push(`${it.shieldHp} HP`);
      if (it.weaponLength) parts.push(`разм. ${it.weaponLength}`);
      if (it.speedRating) parts.push(`скор. ${it.speedRating}`);
    } else if (["one_handed", "two_handed", "polearm"].includes(it.slotCategory)) {
      if (it.swingDmg > 0) parts.push(`Руб/Дроб ${it.swingDmg} (${it.swingType || "cut"})`);
      if (it.thrustDmg > 0) parts.push(`Укол ${it.thrustDmg} (${it.thrustType || "pierce"})`);
      if (it.speedRating > 0) parts.push(`ск. ${it.speedRating}`);
      if (it.weaponLength > 0) parts.push(`дл. ${it.weaponLength}`);
    } else if (it.slotCategory === "bow" || it.slotCategory === "crossbow") {
      parts.push(`Урон ${it.thrustDmg}`);
      if (it.accuracy) parts.push(`точн. ${it.accuracy}`);
      if (it.missileSpeed) parts.push(`полёт ${it.missileSpeed}`);
    } else if (it.slotCategory === "arrows" || it.slotCategory === "bolts") {
      parts.push(`+${it.thrustDmg} ур.`);
      if (it.stackAmount) parts.push(`${it.stackAmount} шт.`);
    } else if (it.slotCategory === "mounts") {
      parts.push(`Скор. ${it.mountSpeed}`);
      parts.push(`Таран ${it.mountCharge}`);
      if (it.mountExtraHp) parts.push(`HP ${it.mountExtraHp > 0 ? "+" : ""}${it.mountExtraHp}`);
    } else if (it.slotCategory === "horse_armour") {
      parts.push(`Броня коня ${it.bodyArmor}`);
      if (it.familyType === 2) parts.push("Верблюд");
    }
    return parts.join(" · ");
  }

  /**
   * Build Pareto-efficient frontier `(increasing price, strictly increasing combat score)`
   * for a slot candidate pool. Dominated items (more expensive AND worse/equal stats) are pruned!
   */
  function buildParetoFrontier(candidates, focus, roleHint) {
    const scored = [];
    for (const it of candidates) {
      const sc = scoreItem(it, focus, roleHint);
      if (sc > 0) scored.push({ item: it, price: it.price, score: sc });
    }
    // Sort by price ascending, then by score descending
    scored.sort((a, b) => (a.price !== b.price ? a.price - b.price : b.score - a.score));

    const frontier = [];
    let bestScoreSoFar = -Infinity;
    for (const entry of scored) {
      if (entry.score > bestScoreSoFar + 1e-6) {
        // If same price as last entry, first one already had highest score
        if (frontier.length && Math.abs(frontier[frontier.length - 1].price - entry.price) < 1e-6) {
          continue;
        }
        frontier.push(entry);
        bestScoreSoFar = entry.score;
      }
    }
    return frontier;
  }

  /**
   * Build composite `Mount + Compatible Saddle/Barding` pairs (respecting `family_type` 1=horse vs 2=camel!)
   * so cavalry NEVER gets an unrideable horse without a saddle or mismatched camel barding!
   */
  function buildMountPairFrontier(catalog, focus) {
    const mounts = catalog.filter((i) => i.purchasable && i.slotCategory === "mounts" && !i.isDonkey);
    const harnesses = catalog.filter((i) => i.purchasable && i.slotCategory === "horse_armour");
    const pairs = [];

    for (const m of mounts) {
      const mScore = scoreItem(m, focus, "cavalry");
      if (mScore <= 0) continue;
      for (const h of harnesses) {
        if (h.familyType !== m.familyType) continue;
        const hScore = scoreItem(h, focus, "cavalry");
        pairs.push({
          isPair: true,
          mount: m,
          harness: h,
          price: m.price + h.price,
          score: mScore + hScore
        });
      }
    }

    pairs.sort((a, b) => (a.price !== b.price ? a.price - b.price : b.score - a.score));
    const frontier = [];
    let best = -Infinity;
    for (const p of pairs) {
      if (p.score > best + 1e-6) {
        if (frontier.length && Math.abs(frontier[frontier.length - 1].price - p.price) < 1e-6) continue;
        frontier.push(p);
        best = p.score;
      }
    }
    return frontier;
  }

  const ROLE_DEFS = Object.freeze({
    infantryShield: {
      id: "infantryShield",
      title: "🛡 Пехота со щитом",
      slots: [
        { key: "one_handed", label: "Оружие 1H", weight: 1.35, optional: false },
        { key: "shield", label: "Щит", weight: 1.15, optional: false },
        { key: "body", label: "Корпус", weight: 1.3, optional: false },
        { key: "head", label: "Шлем", weight: 1.25, optional: false },
        { key: "hands", label: "Перчатки", weight: 0.65, optional: true },
        { key: "feet", label: "Обувь", weight: 0.65, optional: true },
        { key: "shoulders", label: "Наплечники", weight: 0.75, optional: true }
      ]
    },
    shock2H: {
      id: "shock2H",
      title: "🪓 Ударная пехота (2H)",
      slots: [
        { key: "two_handed", label: "Двуручное", weight: 1.5, optional: false },
        { key: "body", label: "Корпус", weight: 1.35, optional: false },
        { key: "head", label: "Шлем", weight: 1.3, optional: false },
        { key: "hands", label: "Перчатки", weight: 0.75, optional: true },
        { key: "feet", label: "Обувь", weight: 0.7, optional: true },
        { key: "shoulders", label: "Наплечники", weight: 0.85, optional: true }
      ]
    },
    pikemen: {
      id: "pikemen",
      title: "🔱 Пикинёры / Анти-кава",
      slots: [
        { key: "polearm", label: "Пика / Алебарда", weight: 1.45, optional: false, roleHint: "pikemen" },
        { key: "body", label: "Корпус", weight: 1.25, optional: false },
        { key: "head", label: "Шлем", weight: 1.2, optional: false },
        { key: "one_handed", label: "Запасное 1H", weight: 0.7, optional: true },
        { key: "hands", label: "Перчатки", weight: 0.6, optional: true },
        { key: "feet", label: "Обувь", weight: 0.6, optional: true }
      ]
    },
    archers: {
      id: "archers",
      title: "🏹 Лучники",
      slots: [
        { key: "bow", label: "Лук", weight: 1.55, optional: false },
        { key: "arrows", label: "Стрелы", weight: 1.15, optional: false },
        { key: "body", label: "Корпус", weight: 0.95, optional: false },
        { key: "head", label: "Шлем", weight: 0.9, optional: false },
        { key: "one_handed", label: "Запасное 1H", weight: 0.65, optional: true },
        { key: "hands", label: "Перчатки", weight: 0.5, optional: true },
        { key: "feet", label: "Обувь", weight: 0.5, optional: true }
      ]
    },
    crossbowmen: {
      id: "crossbowmen",
      title: "🎯 Арбалетчики",
      slots: [
        { key: "crossbow", label: "Арбалет", weight: 1.55, optional: false },
        { key: "bolts", label: "Болты", weight: 1.15, optional: false },
        { key: "body", label: "Корпус", weight: 1.05, optional: false },
        { key: "head", label: "Шлем", weight: 1.0, optional: false },
        { key: "shield", label: "Павеза / Щит", weight: 0.75, optional: true },
        { key: "one_handed", label: "Запасное 1H", weight: 0.65, optional: true },
        { key: "hands", label: "Перчатки", weight: 0.5, optional: true },
        { key: "feet", label: "Обувь", weight: 0.5, optional: true }
      ]
    },
    cavalry: {
      id: "cavalry",
      title: "🐎 Кавалерия",
      slots: [
        { key: "mount_pair", label: "Конь + Седло/Бард", weight: 1.55, optional: false },
        { key: "polearm", label: "Кав. пика", weight: 1.35, optional: false, roleHint: "cavalry" },
        { key: "shield", label: "Щит", weight: 1.0, optional: false },
        { key: "body", label: "Корпус", weight: 1.25, optional: false },
        { key: "head", label: "Шлем", weight: 1.2, optional: false },
        { key: "one_handed", label: "Оружие 1H", weight: 0.85, optional: true },
        { key: "shoulders", label: "Наплечники", weight: 0.75, optional: true },
        { key: "hands", label: "Перчатки", weight: 0.6, optional: true },
        { key: "feet", label: "Сапоги", weight: 0.6, optional: true }
      ]
    }
  });

  /**
   * Solve the multi-role army equipment optimization problem under `budget`!
   * Uses Pareto-frontier Multiple-Choice Knapsack marginal efficiency (`ΔUtility / ΔCost`).
   */
  function optimizeArmyPlan({
    catalog,
    plan,
    liveBudget = 0,
    currentSoldiers = 0,
    soldierBuyPrice = 30,
    horseStock = null
  }) {
    const rawBudget =
      plan.budget !== "" && Number.isFinite(Number(plan.budget)) && Number(plan.budget) >= 0
        ? Number(plan.budget)
        : Math.max(0, toNum(liveBudget, 0));

    const focus = plan.combatFocus || "balanced";
    const mountPairFrontier = buildMountPairFrontier(catalog, focus);

    let totalFighters = 0;
    const activeRoles = [];
    for (const [roleId, def] of Object.entries(ROLE_DEFS)) {
      const cfg = plan.roles?.[roleId];
      const count = Math.max(0, Math.floor(toNum(cfg?.count, 0)));
      if (count <= 0) continue;
      const maxVigor = clamp(Math.floor(toNum(cfg?.maxVigor, 6)), 1, 6);
      totalFighters += count;
      activeRoles.push({ def, count, maxVigor });
    }

    if (totalFighters <= 0) {
      return {
        empty: true,
        budget: rawBudget,
        message: "Укажите хотя бы 1 бойца в составе отряда."
      };
    }

    // Reserve gold for missing recruits + optional siege kits first
    const soldiersToHire = plan.includeRecruits ? Math.max(0, totalFighters - Math.floor(toNum(currentSoldiers, 0))) : 0;
    const unitRecruitPrice = toNum(soldierBuyPrice, 30) > 0 ? toNum(soldierBuyPrice, 30) : 30;
    const recruitCost = soldiersToHire * unitRecruitPrice;

    const siegeLines = [];
    let siegeCost = 0;
    if (plan.addTent) {
      const tent = catalog.find((i) => i.deployable === "tent" && i.purchasable);
      if (tent) {
        const need = plan.useOwnedGear ? Math.max(0, 1 - tent.ownedQty) : 1;
        siegeLines.push({ item: tent, totalQty: 1, buyQty: need, cost: need * tent.price });
        siegeCost += need * tent.price;
      }
    }
    if (plan.addCart) {
      const cart = catalog.find((i) => i.deployable === "cart" && i.purchasable);
      if (cart) {
        const need = plan.useOwnedGear ? Math.max(0, 1 - cart.ownedQty) : 1;
        siegeLines.push({ item: cart, totalQty: 1, buyQty: need, cost: need * cart.price });
        siegeCost += need * cart.price;
      }
    }

    const gearBudget = Math.max(0, rawBudget - recruitCost - siegeCost);

    // Build slot nodes across all active roles
    const slotNodes = [];
    for (const r of activeRoles) {
      for (const slot of r.def.slots) {
        let frontier;
        if (slot.key === "mount_pair") {
          frontier = mountPairFrontier;
        } else {
          const pool = catalog.filter(
            (i) =>
              i.purchasable &&
              i.slotCategory === slot.key &&
              (i.vigor == null || i.vigor <= r.maxVigor)
          );
          frontier = buildParetoFrontier(pool, focus, slot.roleHint || r.def.id);
        }
        if (!frontier.length) continue;

        slotNodes.push({
          roleId: r.def.id,
          roleTitle: r.def.title,
          count: r.count,
          maxVigor: r.maxVigor,
          slotKey: slot.key,
          slotLabel: slot.label,
          weight: slot.weight,
          optional: slot.optional,
          frontier,
          idx: slot.optional ? -1 : 0 // mandatory slots start at cheapest valid item (idx 0)
        });
      }
    }

    // Helper: compute exact net purchase cost (accounting for shared `ownedQty` across roles if `useOwnedGear`)
    function computeAllocationCost(nodes) {
      const totalsByKey = new Map();
      const itemByKey = new Map();

      const addItem = (it, qty) => {
        totalsByKey.set(it.itemKey, (totalsByKey.get(it.itemKey) || 0) + qty);
        itemByKey.set(it.itemKey, it);
      };

      for (const n of nodes) {
        if (n.idx < 0) continue;
        const choice = n.frontier[n.idx];
        if (choice.isPair) {
          addItem(choice.mount, n.count);
          addItem(choice.harness, n.count);
        } else {
          addItem(choice.item, n.count);
        }
      }

      let buyCost = 0;
      let fullValue = 0;
      for (const [key, totalQty] of totalsByKey.entries()) {
        const it = itemByKey.get(key);
        fullValue += totalQty * it.price;
        const owned = plan.useOwnedGear ? it.ownedQty : 0;
        const toBuy = Math.max(0, totalQty - owned);
        buyCost += toBuy * it.price;
      }
      return { buyCost, fullValue, totalsByKey, itemByKey };
    }

    const baseEval = computeAllocationCost(slotNodes);
    const overBudgetMin = baseEval.buyCost > gearBudget;

    // In "budgetMass" mode, stop upgrading once optional basic slots are filled at tier 0-1 so gold stays saved!
    const priceAversion =
      focus === "budgetMass" ? 2.4 : focus === "elite" ? 0.55 : 1.0;

    // Greedy Pareto upgrade loop (bounded by total frontier steps, < 2ms)
    if (!overBudgetMin) {
      let guard = 0;
      while (guard++ < 1500) {
        const curCost = computeAllocationCost(slotNodes).buyCost;
        const remGold = gearBudget - curCost;
        if (remGold <= 0.01) break;

        let bestNode = null;
        let bestNextIdx = -1;
        let bestEfficiency = -Infinity;

        for (const n of slotNodes) {
          const nextIdx = n.idx + 1;
          if (nextIdx >= n.frontier.length) continue;

          // In budgetMass mode, don't climb above tier 1 on any slot
          if (focus === "budgetMass" && nextIdx > 1) continue;

          const curScore = n.idx >= 0 ? n.frontier[n.idx].score : 0;
          const nextChoice = n.frontier[n.idx + 1];
          const prevIdx = n.idx;
          n.idx = nextIdx;
          const trialCost = computeAllocationCost(slotNodes).buyCost;
          n.idx = prevIdx;

          const deltaCost = trialCost - curCost;
          if (deltaCost > remGold + 1e-6) continue;

          const deltaScore = (nextChoice.score - curScore) * n.weight * n.count;
          if (deltaScore <= 0) continue;

          // Efficiency: marginal utility per gold raised to priceAversion
          const eff = deltaCost <= 0.01 ? deltaScore * 1000 : deltaScore / Math.pow(deltaCost, priceAversion);

          // Slight boost to unlocking optional protection slots (gloves/boots) once core armor exists
          const unlockBonus = prevIdx === -1 ? 1.15 : 1.0;
          if (eff * unlockBonus > bestEfficiency) {
            bestEfficiency = eff * unlockBonus;
            bestNode = n;
            bestNextIdx = nextIdx;
          }
        }

        if (!bestNode) break;
        bestNode.idx = bestNextIdx;
      }
    }

    const finalAlloc = computeAllocationCost(slotNodes);

    // Group results by role for clear display
    const roleResults = activeRoles.map((r) => {
      const rNodes = slotNodes.filter((n) => n.roleId === r.def.id && n.idx >= 0);
      let kitUnitCost = 0;
      let maxUsedVigor = 1;
      const items = [];

      for (const n of rNodes) {
        const ch = n.frontier[n.idx];
        if (ch.isPair) {
          kitUnitCost += ch.price;
          items.push({ slotLabel: "Конь", item: ch.mount, summary: summarizeItemStats(ch.mount) });
          items.push({ slotLabel: "Сбруя", item: ch.harness, summary: summarizeItemStats(ch.harness) });
        } else {
          kitUnitCost += ch.price;
          if (ch.item.vigor != null && ch.item.vigor > maxUsedVigor) maxUsedVigor = ch.item.vigor;
          items.push({ slotLabel: n.slotLabel, item: ch.item, summary: summarizeItemStats(ch.item) });
        }
      }

      return {
        roleId: r.def.id,
        roleTitle: r.def.title,
        count: r.count,
        maxVigorCap: r.maxVigor,
        actualVigor: maxUsedVigor,
        kitUnitCost,
        roleFullCost: kitUnitCost * r.count,
        items
      };
    });

    // Build consolidated shopping list (`toBuy > 0` + `ownedUsed`)
    const shoppingList = [];
    let totalGearPieces = 0;
    let totalMountsNeeded = 0;

    for (const [key, totalQty] of finalAlloc.totalsByKey.entries()) {
      const it = finalAlloc.itemByKey.get(key);
      if (it.groupKey !== "siege_engines") totalGearPieces += totalQty;
      if (it.slotCategory === "mounts") totalMountsNeeded += totalQty;

      const ownedUsed = plan.useOwnedGear ? Math.min(totalQty, it.ownedQty) : 0;
      const buyQty = Math.max(0, totalQty - ownedUsed);
      shoppingList.push({
        itemKey: key,
        name: it.name,
        price: it.price,
        totalQty,
        ownedUsed,
        buyQty,
        buyCost: buyQty * it.price,
        stockWarning:
          it.slotCategory === "mounts" && horseStock != null && buyQty > horseStock
            ? `В конюшне города только ${horseStock} лош.`
            : it.stockAvailable != null && buyQty > it.stockAvailable
            ? `В наличии ${it.stockAvailable}`
            : null
      });
    }

    for (const s of siegeLines) {
      shoppingList.push({
        itemKey: s.item.itemKey,
        name: s.item.name,
        price: s.item.price,
        totalQty: s.totalQty,
        ownedUsed: s.totalQty - s.buyQty,
        buyQty: s.buyQty,
        buyCost: s.cost,
        stockWarning: null
      });
    }

    shoppingList.sort((a, b) => b.buyCost - a.buyCost || b.totalQty - a.totalQty);

    const totalSpend = finalAlloc.buyCost + recruitCost + siegeCost;
    const effectivePartySize = Math.max(Math.floor(toNum(currentSoldiers, 0)) + soldiersToHire, totalFighters);
    const minGearForAttack = Math.ceil(effectivePartySize / 10);
    const paidUpkeepSoldiers = Math.max(0, effectivePartySize - 50);
    const dailyUpkeepGold = Math.round(paidUpkeepSoldiers * 0.5);

    const warnings = [];
    if (overBudgetMin) {
      const affordableRatio = finalAlloc.buyCost > 0 ? Math.floor((gearBudget / finalAlloc.buyCost) * totalFighters) : 0;
      warnings.push(
        `Даже минимальный комплект на ${totalFighters} бойцов стоит ${Math.round(finalAlloc.buyCost)}g (не хватает ${Math.round(finalAlloc.buyCost - gearBudget)}g). Текущего бюджета хватит примерно на ${affordableRatio} бойцов.`
      );
    }
    if (horseStock != null && totalMountsNeeded > 0) {
      const buyMounts = shoppingList
        .filter((l) => catalog.find((c) => c.itemKey === l.itemKey)?.slotCategory === "mounts")
        .reduce((acc, l) => acc + l.buyQty, 0);
      if (buyMounts > horseStock) {
        warnings.push(`В текущем городе доступно ${horseStock} коней в конюшне, а к закупке нужно ${buyMounts}.`);
      }
    }
    if (effectivePartySize < 20) {
      warnings.push(`Для инициации атаки/осады отряду нужно минимум 20 солдат (сейчас с учётом плана: ${effectivePartySize}).`);
    } else if (totalGearPieces < minGearForAttack) {
      warnings.push(`Для атаки нужно минимум ${minGearForAttack} ед. снаряжения (1 на 10 солдат).`);
    }

    return {
      empty: false,
      totalFighters,
      budget: rawBudget,
      gearBuyCost: finalAlloc.buyCost,
      fullKitValue: finalAlloc.fullValue,
      recruitCount: soldiersToHire,
      recruitUnitPrice: unitRecruitPrice,
      recruitCost,
      siegeCost,
      totalSpend,
      remainingGold: rawBudget - totalSpend,
      overBudget: totalSpend > rawBudget + 0.01,
      dailyUpkeepGold,
      roleResults,
      shoppingList,
      presetLines: shoppingList.filter((l) => l.buyQty > 0).map((l) => [l.itemKey, l.buyQty]),
      fullPresetLines: shoppingList.filter((l) => l.totalQty > 0).map((l) => [l.itemKey, l.totalQty]),
      warnings
    };
  }

  /**
   * Mode B: Find best single weapons / armor pieces within `maxPrice`, `damageType`, and `maxVigor`.
   * Marks Pareto-optimal ("★ Топ за свою цену") items!
   */
  function rankCatalogForBudget(catalog, filter, focus = "balanced") {
    const cat = filter.category || "one_handed";
    const maxP = toNum(filter.maxPrice, 9999);
    const dmgFilter = filter.damageType || "all";
    const maxVig = clamp(toNum(filter.maxVigor, 6), 1, 6);

    const pool = catalog.filter((it) => {
      if (!it.purchasable) return false;
      if (maxP > 0 && it.price > maxP) return false;
      if (cat === "armor_other") {
        if (!["hands", "feet", "shoulders"].includes(it.slotCategory)) return false;
      } else if (it.slotCategory !== cat) {
        return false;
      }
      if (cat === "mounts" && it.isDonkey) return false;
      if (it.vigor != null && it.vigor > maxVig) return false;
      if (dmgFilter !== "all" && ["one_handed", "two_handed", "polearm", "bow", "crossbow", "thrown"].includes(it.slotCategory)) {
        if (!it.dmgTypes.has(dmgFilter)) return false;
      }
      return true;
    });

    const frontierKeys = new Set(
      buildParetoFrontier(pool, focus, cat === "polearm" ? "pikemen" : "").map((e) => e.item.itemKey)
    );

    const ranked = pool
      .map((it) => {
        const score = scoreItem(it, focus, cat === "polearm" ? "pikemen" : "");
        const valueRatio = it.price > 0 ? score / Math.pow(it.price, 0.45) : 0;
        return {
          item: it,
          score,
          valueRatio,
          isPareto: frontierKeys.has(it.itemKey),
          summary: summarizeItemStats(it)
        };
      })
      .filter((r) => r.score > 0);

    // Sort: Pareto items & highest combat score / value balance within the user's budget cap
    ranked.sort((a, b) => {
      if (a.isPareto !== b.isPareto) return a.isPareto ? -1 : 1;
      return b.score - a.score || a.item.price - b.item.price;
    });

    return ranked.slice(0, 14);
  }

  const ARMY_TEMPLATES = Object.freeze([
    {
      id: "solo",
      label: "Соло (1 боец)",
      roles: { infantryShield: 1, shock2H: 0, pikemen: 0, archers: 0, crossbowmen: 0, cavalry: 0 }
    },
    {
      id: "line20",
      label: "Строй (20: щиты+пики+луки)",
      roles: { infantryShield: 10, shock2H: 2, pikemen: 3, archers: 5, crossbowmen: 0, cavalry: 0 }
    },
    {
      id: "antiPlate20",
      label: "Анти-броня (20: булавы+арбал.)",
      focus: "antiArmor",
      roles: { infantryShield: 8, shock2H: 4, pikemen: 2, archers: 0, crossbowmen: 6, cavalry: 0 }
    },
    {
      id: "cav10",
      label: "Конный отряд (10 кав.)",
      roles: { infantryShield: 0, shock2H: 0, pikemen: 0, archers: 0, crossbowmen: 0, cavalry: 10 }
    }
  ]);

  /**
   * Analyze how many soldiers in the party are currently FULLY equipped (helmet + body armor + full class weapon kit)
   * using already-owned company inventory (`item.ownedQty`), broken down by combat class WITHOUT double-counting items!
   * Also detects critical bottlenecks (bows without arrows, crossbows without bolts, warhorses without saddles, armor without weapons).
   */
  function analyzePartyReadiness(catalog, totalSoldiers = 0, partyEquipState = null) {
    const soldiers = Math.max(0, Math.floor(toNum(totalSoldiers || partyEquipState?.soldiers, 0)));

    const countBy = (pred) =>
      (catalog || []).reduce((sum, it) => (it.ownedQty > 0 && pred(it) ? sum + it.ownedQty : sum), 0);

    const pools = {
      head: countBy((i) => i.slotCategory === "head"),
      bodyHeavy: countBy((i) => i.slotCategory === "body" && i.bodyArmor >= 45),
      bodyMedium: countBy((i) => i.slotCategory === "body" && i.bodyArmor >= 25 && i.bodyArmor < 45),
      bodyLight: countBy((i) => i.slotCategory === "body" && i.bodyArmor < 25),
      hands: countBy((i) => i.slotCategory === "hands"),
      feet: countBy((i) => i.slotCategory === "feet"),
      shoulders: countBy((i) => i.slotCategory === "shoulders"),
      shield: countBy((i) => i.slotCategory === "shield"),
      one_handed: countBy((i) => i.slotCategory === "one_handed"),
      two_handed: countBy((i) => i.slotCategory === "two_handed"),
      polearm: countBy((i) => i.slotCategory === "polearm"),
      polearmCav: countBy((i) => i.slotCategory === "polearm" && i.thrustDmg > 0 && i.weaponLength >= 135),
      bow: countBy((i) => i.slotCategory === "bow"),
      arrows: countBy((i) => i.slotCategory === "arrows"),
      crossbow: countBy((i) => i.slotCategory === "crossbow"),
      bolts: countBy((i) => i.slotCategory === "bolts"),
      thrown: countBy((i) => i.slotCategory === "thrown"),
      horseMount: countBy((i) => i.slotCategory === "mounts" && !i.isDonkey && i.familyType !== 2),
      camelMount: countBy((i) => i.slotCategory === "mounts" && !i.isDonkey && i.familyType === 2),
      packDonkey: countBy((i) => i.slotCategory === "mounts" && i.isDonkey),
      horseHarness: countBy((i) => i.slotCategory === "horse_armour" && i.familyType !== 2),
      camelHarness: countBy((i) => i.slotCategory === "horse_armour" && i.familyType === 2),
      siege: countBy((i) => i.groupKey === "siege_engines")
    };

    const totalBody = pools.bodyHeavy + pools.bodyMedium + pools.bodyLight;
    const totalGearPieces =
      pools.head +
      totalBody +
      pools.hands +
      pools.feet +
      pools.shoulders +
      pools.shield +
      pools.one_handed +
      pools.two_handed +
      pools.polearm +
      pools.bow +
      pools.arrows +
      pools.crossbow +
      pools.bolts +
      pools.thrown +
      pools.horseMount +
      pools.camelMount +
      pools.packDonkey +
      pools.horseHarness +
      pools.camelHarness;

    // Mutable working pools so no helmet/armor/weapon is ever counted twice across classes!
    let remHead = pools.head;
    let remBody = totalBody;
    let remShield = pools.shield;
    let rem1H = pools.one_handed;
    let rem2H = pools.two_handed;
    let remPole = pools.polearm;
    let remBow = pools.bow;
    let remArrows = pools.arrows;
    let remXbow = pools.crossbow;
    let remBolts = pools.bolts;

    const validHorsePairs = Math.min(pools.horseMount, pools.horseHarness);
    const validCamelPairs = Math.min(pools.camelMount, pools.camelHarness);
    let remMountPairs = validHorsePairs + validCamelPairs;

    // Helper to consume `n` armor sets (1 head + 1 body)
    const takeArmor = (maxWanted) => {
      const n = Math.max(0, Math.min(maxWanted, remHead, remBody));
      remHead -= n;
      remBody -= n;
      return n;
    };

    // 1. Cavalry: Mount+Harness + Armor(Head+Body) + Weapon(Polearm preferred, else 1H)
    const cavWeaponCap = remPole + rem1H;
    const cavReady = takeArmor(Math.min(remMountPairs, cavWeaponCap));
    remMountPairs -= cavReady;
    const cavPoleUsed = Math.min(cavReady, remPole);
    remPole -= cavPoleUsed;
    rem1H -= cavReady - cavPoleUsed;
    // Cavalry also takes shields if available
    const cavShieldUsed = Math.min(cavReady, remShield);
    remShield -= cavShieldUsed;

    // 2. Archers: Bow + Arrows + Armor(Head+Body)
    const archReady = takeArmor(Math.min(remBow, remArrows));
    remBow -= archReady;
    remArrows -= archReady;

    // 3. Crossbowmen: Crossbow + Bolts + Armor(Head+Body)
    const xbowReady = takeArmor(Math.min(remXbow, remBolts));
    remXbow -= xbowReady;
    remBolts -= xbowReady;

    // 4. Shield Infantry: Shield + 1H + Armor(Head+Body)
    const shieldInfReady = takeArmor(Math.min(remShield, rem1H));
    remShield -= shieldInfReady;
    rem1H -= shieldInfReady;

    // 5. Pikemen / Polearm Infantry: Polearm + Armor(Head+Body)
    const pikeReady = takeArmor(remPole);
    remPole -= pikeReady;

    // 6. Shock 2H Infantry: 2H Weapon + Armor(Head+Body)
    const shockReady = takeArmor(rem2H);
    rem2H -= shockReady;

    // 7. Light Skirmishers (1H weapon without shield, still has Head+Body armor)
    const skirmisherReady = takeArmor(rem1H);
    rem1H -= skirmisherReady;

    const totalFullyEquippedSets =
      cavReady + archReady + xbowReady + shieldInfReady + pikeReady + shockReady + skirmisherReady;

    // Cap against actual headcount (`soldiers`) to report active armed fighters vs spare reserve kits
    const armedSoldiers = soldiers > 0 ? Math.min(soldiers, totalFullyEquippedSets) : totalFullyEquippedSets;
    const spareFullKits = soldiers > 0 ? Math.max(0, totalFullyEquippedSets - soldiers) : 0;

    // Partial soldiers: among remaining unequipped soldiers, how many at least have some weapon OR body armor?
    const leftoverWeapons =
      rem1H + rem2H + remPole + Math.min(remBow, remArrows) + Math.min(remXbow, remBolts);
    const remainingSoldiers = Math.max(0, soldiers - armedSoldiers);
    const partiallyArmedSoldiers = Math.min(remainingSoldiers, Math.max(remBody, leftoverWeapons));
    const nakedSoldiers = Math.max(0, remainingSoldiers - partiallyArmedSoldiers);

    // Bottleneck diagnostics
    const bottlenecks = [];
    const rawWarMounts = pools.horseMount + pools.camelMount;
    const rawHarnesses = pools.horseHarness + pools.camelHarness;
    if (pools.horseMount > pools.horseHarness) {
      bottlenecks.push(`Коней без седла/барда: ${pools.horseMount - pools.horseHarness} (нельзя вывести в бой без сбруи)`);
    }
    if (pools.camelMount > pools.camelHarness) {
      bottlenecks.push(`Верблюдов без верблюжьего седла: ${pools.camelMount - pools.camelHarness}`);
    }
    if (pools.bow > pools.arrows) {
      bottlenecks.push(`Луков без колчанов стрел: ${pools.bow - pools.arrows}`);
    }
    if (pools.crossbow > pools.bolts) {
      bottlenecks.push(`Арбалетов без болтов: ${pools.crossbow - pools.bolts}`);
    }
    if (soldiers > totalBody) {
      bottlenecks.push(`Не хватает нагрудной брони: ${soldiers - totalBody} шт. на ${soldiers} солд.`);
    }
    if (soldiers > pools.head) {
      bottlenecks.push(`Не хватает шлемов: ${soldiers - pools.head} шт. на ${soldiers} солд.`);
    }
    const totalPrimaryWeapons =
      pools.one_handed +
      pools.two_handed +
      pools.polearm +
      Math.min(pools.bow, pools.arrows) +
      Math.min(pools.crossbow, pools.bolts);
    if (soldiers > totalPrimaryWeapons) {
      bottlenecks.push(`Не хватает основного оружия: ${soldiers - totalPrimaryWeapons} шт.`);
    }

    const byClass = [
      { id: "infantryShield", label: "🛡 Пехота со щитом", count: shieldInfReady },
      { id: "shock2H", label: "🪓 Ударная пехота (2H)", count: shockReady },
      { id: "pikemen", label: "🔱 Пикинёры / Древковое", count: pikeReady },
      { id: "archers", label: "🏹 Лучники (лук+стрелы)", count: archReady },
      { id: "crossbowmen", label: "🎯 Арбалетчики (арб.+болты)", count: xbowReady },
      { id: "cavalry", label: "🐎 Кавалерия (конь+седло)", count: cavReady },
      ...(skirmisherReady > 0
        ? [{ id: "skirmisher", label: "⚔ Лёгкая пехота (1H без щита)", count: skirmisherReady }]
        : [])
    ];

    const minAttackGear = Math.ceil(Math.max(soldiers, 1) / 10);
    const canAttack = soldiers >= 20 && totalGearPieces >= minAttackGear;

    return {
      soldiers,
      armedSoldiers,
      readinessPct: soldiers > 0 ? Math.round((armedSoldiers / soldiers) * 100) : 0,
      spareFullKits,
      partiallyArmedSoldiers,
      nakedSoldiers,
      totalFullyEquippedSets,
      totalGearPieces,
      minAttackGear,
      canAttack,
      rawWarMounts,
      rawHarnesses,
      pools,
      byClass,
      bottlenecks
    };
  }

  root.STRAT_ARMY = Object.freeze({
    ROLE_DEFS,
    ARMY_TEMPLATES,
    computeVigor,
    normalizeCatalog,
    scoreItem,
    summarizeItemStats,
    optimizeArmyPlan,
    rankCatalogForBudget,
    analyzePartyReadiness
  });
})(globalThis);
