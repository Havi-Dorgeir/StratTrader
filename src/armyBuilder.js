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

  const SUPPORT_SPECS = Object.freeze([
    {
      key: "tent",
      label: "⛺ Палатка лечения",
      hint: "2 слота · лечит 1 HP/с в 6м (до 90% HP)",
      slotsUsed: 2,
      match: (it) => it.deployable === "tent" || it.bannerlordId === "strategus_tent_kit"
    },
    {
      key: "cart",
      label: "🛒 Телега спавна",
      hint: "2 слота · передовая точка возрождения (1000 HP)",
      slotsUsed: 2,
      match: (it) => it.deployable === "cart" || it.bannerlordId === "strategus_cart_kit"
    },
    {
      key: "barricade",
      label: "🪵 Баррикада",
      hint: "1 слот · укрытие от стрел (200 HP, до 15 шт.)",
      slotsUsed: 1,
      match: (it) => it.deployable === "barricade" || it.bannerlordId === "strategus_barricade_kit"
    },
    {
      key: "stakes",
      label: "🚧 Колья анти-кава",
      hint: "1 слот · останавливает кавалерию (200 HP)",
      slotsUsed: 1,
      match: (it) => it.deployable === "stakes" || it.bannerlordId === "strategus_stakes_kit"
    },
    {
      key: "ladder6",
      label: "🪜 Лестница 6 м",
      hint: "2 слота · лёгкий штурмовой трап",
      slotsUsed: 2,
      match: (it) => it.bannerlordId === "strategus_portable_ladder_6m" || it.lengthMetres === 6
    },
    {
      key: "ladder12",
      label: "🪜 Лестница 12 м",
      hint: "2 слота · высокий крепостной трап",
      slotsUsed: 2,
      match: (it) => it.bannerlordId === "strategus_portable_ladder_12m" || it.lengthMetres === 12
    },
    {
      key: "donkey",
      label: "🫏 Вьючный осёл (карта)",
      hint: "Не для боя · несёт 3 ед. груза или 1 пехотинца на карте",
      slotsUsed: 0,
      match: (it) => it.isDonkey
    }
  ]);

  function cleanItemName(name) {
    return String(name ?? "")
      .replace(/\{@Plural\}[\s\S]*$/, "")
      .replace(/^\{=[^}]*\}/, "")
      .trim();
  }

  const CULTURE_STYLE_MAP = new Map([
    ["vlandia", "vlandian"],
    ["vlandian", "vlandian"],
    ["european", "european"],
    ["western", "european"],
    ["sturgia", "sturgian"],
    ["sturgian", "sturgian"],
    ["rus", "rus"],
    ["vaegir", "rus"],
    ["empire", "imperial"],
    ["imperial", "imperial"],
    ["byzantine", "imperial"],
    ["battania", "battanian"],
    ["battanian", "battanian"],
    ["celtic", "battanian"],
    ["highland", "battanian"],
    ["aserai", "aserai"],
    ["saracen", "saracen"],
    ["arab", "saracen"],
    ["arabian", "saracen"],
    ["middle eastern", "saracen"],
    ["middle_eastern", "saracen"],
    ["khuzait", "khuzait"],
    ["steppe", "steppe"],
    ["eastern", "eastern"],
    ["northern", "northern"],
    ["nordic", "northern"]
  ]);

  function detectItemCulture(item) {
    const rawStyle = String(item?.style || item?.bannerlord_stats?.culture || "")
      .trim()
      .toLowerCase()
      .replace(/^culture\./, "");
    if (rawStyle) {
      if (CULTURE_STYLE_MAP.has(rawStyle)) return CULTURE_STYLE_MAP.get(rawStyle);
      return rawStyle;
    }

    const probe = `${item?.bannerlord_item_id || ""} ${item?.icon_key || ""} ${item?.name || ""}`.toLowerCase();
    if (/(?:^|[\s_])(vlandia|vlandian|swadian|frankish|norman)(?:$|[\s_0-9])|^vl_/.test(probe)) return "vlandian";
    if (/(?:^|[\s_])(rus|vaegir)(?:$|[\s_0-9])/.test(probe)) return "rus";
    if (/(?:^|[\s_])(sturgia|sturgian|norse|viking|huscarl|saxon|nordic)(?:$|[\s_0-9])|^stu_/.test(probe)) return "sturgian";
    if (/(?:^|[\s_])(empire|imperial|cataphract|menavlion|spatha|paramerion|plumbata)(?:$|[\s_0-9])|^emp_|_emp_/.test(probe)) return "imperial";
    if (/(?:^|[\s_])(battania|battanian|highland|falx|rhomphaia|fian|celtic|skaen)(?:$|[\s_0-9])|^bat_/.test(probe)) return "battanian";
    if (/(?:^|[\s_])(aserai|mamluke|kaskara|flyssa|adarga)(?:$|[\s_0-9])|^ase_/.test(probe)) return "aserai";
    if (/(?:^|[\s_])(saracen|arab|turban|bedouin|kufiya)(?:$|[\s_0-9])/.test(probe)) return "saracen";
    if (/(?:^|[\s_])(khuzait|glaive|kontos)(?:$|[\s_0-9])|^khu_/.test(probe)) return "khuzait";
    if (/(?:^|[\s_])(steppe|nomad|cuman)(?:$|[\s_0-9])/.test(probe)) return "steppe";
    if (/(?:^|[\s_])(armet|bascinet|sugarloaf|pothelm|brigandine|klappvisor|spoleto|sallet|european|western)(?:$|[\s_0-9])/.test(probe)) return "european";
    if (/(?:^|[\s_])(eastern|lamellar)(?:$|[\s_0-9])/.test(probe)) return "eastern";
    return null;
  }

  function listAvailableCultures(catalog) {
    const counts = new Map();
    for (const it of catalog || []) {
      if (!it?.purchasable || !it.culture) continue;
      counts.set(it.culture, (counts.get(it.culture) || 0) + 1);
    }
    const order = [
      "vlandian",
      "european",
      "sturgian",
      "rus",
      "imperial",
      "battanian",
      "aserai",
      "saracen",
      "khuzait",
      "steppe",
      "eastern",
      "northern"
    ];
    return [...counts.entries()]
      .map(([key, count]) => ({ key, count }))
      .sort((a, b) => {
        const ia = order.indexOf(a.key);
        const ib = order.indexOf(b.key);
        if (ia !== -1 && ib !== -1) return ia - ib;
        if (ia !== -1) return -1;
        if (ib !== -1) return 1;
        return b.count - a.count || a.key.localeCompare(b.key);
      });
  }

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

    const head = toNum(stats.head_armor, 0);
    const arm = toNum(stats.arm_armor, 0);
    const leg = toNum(stats.leg_armor, 0);
    const raw = (head * 1.2 + mainVal + leg + arm) * 0.216 - 0.4;
    return clamp(Math.round(raw), 1, 6);
  }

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
   * Normalize all ~1,017 military items and precompute explicit combat metrics:
   * - Multiplicative `estDps` (accounting for attack/reload cadence, accuracy, missile velocity, and armor pen)
   * - Projectile `shotDmg`, `quiverTotalDmg`, `dmgPerGold`, `shotsPerGold`
   * - Armor `effectiveArmor` and `armorPerGold`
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

      if (item.group_key === "siege_engines") {
        slotCategory = "siege_engines";
      } else if (bType === "Shield" || item.item_key === "shield") {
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
      const familyType = toNum(rawStats.family_type, 1);
      const isDonkey = item.item_key === "stratlords_donkey" || /donkey/i.test(item.name || "");
      const isLightCrossbow = String(rawStats.item_usage || "") === "crossbow_light";
      const deployable = rawStats.deployable || null;
      const lengthMetres = toNum(rawStats.length_metres, 0);
      const inventorySlots = toNum(rawStats.inventory_slots, deployable || lengthMetres ? 2 : 1);

      // Compute explicit DPS / Ammo / Armor metrics for transparent comparison
      const penFactor = (dt) => (dt === "blunt" ? 1.28 : dt === "pierce" ? 1.15 : 1.0);
      let estDps = 0;
      if (["one_handed", "two_handed", "polearm"].includes(slotCategory)) {
        const swDps =
          swingDmg > 0
            ? swingDmg * penFactor(swingType) * Math.pow(Math.max(40, speedRating || 75) / 80, 1.12)
            : 0;
        const thDps =
          thrustDmg > 0
            ? thrustDmg * penFactor(thrustType || "pierce") * Math.pow(Math.max(40, thrustSpeed || speedRating || 78) / 80, 1.12)
            : 0;
        estDps = Math.round(Math.max(swDps, thDps) * 10) / 10;
      } else if (slotCategory === "bow") {
        // Bow cycle rate scales with speedRating; effective hit rate scales with accuracy & missileSpeed
        const cycle = Math.pow(Math.max(35, speedRating || 70) / 75, 0.55);
        const hitProb = Math.pow(Math.max(50, accuracy || 88) / 92, 1.35) * Math.pow(Math.max(45, missileSpeed || 72) / 75, 0.45);
        estDps = Math.round(thrustDmg * 1.12 * cycle * hitProb * 10) / 10;
      } else if (slotCategory === "crossbow") {
        const cycle = Math.pow(Math.max(30, speedRating || 50) / 60, 0.5);
        const hitProb = Math.pow(Math.max(55, accuracy || 85) / 92, 1.3) * Math.pow(Math.max(55, missileSpeed || 90) / 85, 0.45);
        estDps = Math.round(thrustDmg * 1.18 * cycle * hitProb * 10) / 10;
      } else if (slotCategory === "thrown") {
        const hitProb = Math.pow(Math.max(50, accuracy || 80) / 90, 1.1) * Math.pow(Math.max(35, missileSpeed || 45) / 45, 0.4);
        estDps = Math.round(thrustDmg * penFactor(thrustType || "pierce") * hitProb * 10) / 10;
      }

      // Projectile bundle economics (reference launcher: 58 dmg bow / 82 dmg crossbow)
      let shotDmg = 0;
      let quiverTotalDmg = 0;
      let dmgPerGold = 0;
      let shotsPerGold = 0;
      if (slotCategory === "arrows" || slotCategory === "bolts") {
        const refLauncher = slotCategory === "arrows" ? 58 : 82;
        shotDmg = refLauncher + thrustDmg;
        const shots = Math.max(1, stackAmount || (slotCategory === "arrows" ? 20 : 15));
        quiverTotalDmg = shotDmg * shots;
        dmgPerGold = price > 0 ? Math.round(quiverTotalDmg / price) : 0;
        shotsPerGold = price > 0 ? Math.round((shots / price) * 10) / 10 : 0;
      } else if (slotCategory === "thrown") {
        shotDmg = thrustDmg;
        const shots = Math.max(1, stackAmount || 3);
        quiverTotalDmg = shotDmg * shots;
        dmgPerGold = price > 0 ? Math.round(quiverTotalDmg / price) : 0;
        shotsPerGold = price > 0 ? Math.round((shots / price) * 10) / 10 : 0;
      }

      const effectiveArmor =
        slotCategory === "head"
          ? headArmor * 1.3
          : slotCategory === "body"
          ? bodyArmor * 1.2 + armArmor * 0.65 + legArmor * 0.65
          : slotCategory === "shoulders"
          ? bodyArmor * 1.15 + headArmor * 0.8 + armArmor * 0.6
          : slotCategory === "hands"
          ? armArmor * 1.15
          : slotCategory === "feet"
          ? legArmor * 1.15
          : slotCategory === "horse_armour"
          ? bodyArmor * 1.2
          : 0;

      out.push({
        itemKey: item.item_key,
        bannerlordId: item.bannerlord_item_id || "",
        name: cleanItemName(item.name || item.bannerlord_name || item.item_key),
        groupKey: item.group_key,
        slotCategory,
        style: item.style || null,
        culture: detectItemCulture(item),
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
        deployable,
        lengthMetres,
        inventorySlots,
        estDps,
        dpsPerGold: price > 0 && estDps > 0 ? Math.round((estDps / price) * 10) / 10 : 0,
        shotDmg,
        quiverTotalDmg,
        dmgPerGold,
        shotsPerGold,
        effectiveArmor: Math.round(effectiveArmor * 10) / 10,
        armorPerGold: price > 0 && effectiveArmor > 0 ? Math.round((effectiveArmor / price) * 10) / 10 : 0
      });
    }
    return out;
  }

  function resolveWeights(customWeights) {
    return {
      dps: clamp(toNum(customWeights?.dps, 100), 25, 250) / 100,
      speedReach: clamp(toNum(customWeights?.speedReach, 100), 25, 250) / 100,
      accuracyAmmo: clamp(toNum(customWeights?.accuracyAmmo, 100), 25, 250) / 100,
      armor: clamp(toNum(customWeights?.armor, 100), 25, 250) / 100
    };
  }

  /**
   * Multiplicative & customizable combat effectiveness score!
   * Combines true DPS, weapon cadence & reach, accuracy & projectile sustainability, and armor protection,
   * scaled by user's custom calculator sliders (`weights`).
   */
  function scoreItem(it, focus = "balanced", roleHint = "", customWeights = null) {
    const w = resolveWeights(customWeights);
    const antiArmor = focus === "antiArmor";
    const dmgMult = (dType) => {
      if (dType === "blunt") return antiArmor ? 1.58 : 1.26;
      if (dType === "pierce") return antiArmor ? 1.34 : 1.15;
      return antiArmor ? 0.86 : 1.0;
    };

    switch (it.slotCategory) {
      case "head":
      case "body":
      case "shoulders":
      case "hands":
      case "feet":
        return Math.max(0, (it.effectiveArmor - it.weight * 0.08) * w.armor);

      case "shield":
        return (
          (it.shieldHp * 0.22 + it.bodyArmor * 0.9) * w.armor +
          (it.weaponLength * 0.22 + it.speedRating * 0.2) * w.speedReach
        );

      case "one_handed": {
        const sw = it.swingDmg * dmgMult(it.swingType) * Math.pow(Math.max(40, it.speedRating || 75) / 80, 0.85 * w.speedReach);
        const th = it.thrustDmg * dmgMult(it.thrustType) * Math.pow(Math.max(40, it.thrustSpeed || it.speedRating || 78) / 80, 0.85 * w.speedReach);
        const coreDps = Math.max(sw, th * 1.04);
        if (coreDps <= 0) return 0;
        const reachBonus = it.weaponLength * 0.22 * w.speedReach;
        const versatility = sw > 0 && th > 0 ? 3.5 : 0;
        return coreDps * 1.15 * w.dps + reachBonus + versatility;
      }

      case "two_handed": {
        const sw = it.swingDmg * dmgMult(it.swingType) * Math.pow(Math.max(40, it.speedRating || 72) / 78, 0.9 * w.speedReach);
        const th = it.thrustDmg * dmgMult(it.thrustType) * Math.pow(Math.max(40, it.thrustSpeed || it.speedRating || 75) / 78, 0.9 * w.speedReach);
        const coreDps = Math.max(sw, th);
        if (coreDps <= 0) return 0;
        return coreDps * 1.2 * w.dps + it.weaponLength * 0.26 * w.speedReach;
      }

      case "polearm": {
        if (roleHint === "cavalry") {
          if (it.thrustDmg <= 0 || it.weaponLength < 135) return 0;
          const thrustPower = it.thrustDmg * dmgMult(it.thrustType || "pierce") * w.dps;
          const couchReach = (it.weaponLength * 0.38 + it.thrustSpeed * 0.25) * w.speedReach;
          return thrustPower * 1.25 + couchReach;
        }
        if (roleHint === "pikemen") {
          if (it.weaponLength < 140) return 0;
          const th = it.thrustDmg * dmgMult(it.thrustType || "pierce") * 1.25;
          const sw = it.swingDmg * dmgMult(it.swingType) * 0.98;
          const best = Math.max(th, sw);
          if (best <= 0) return 0;
          return best * w.dps + (it.weaponLength * 0.4 + Math.max(it.thrustSpeed, it.speedRating) * 0.25) * w.speedReach;
        }
        const best = Math.max(
          it.swingDmg * dmgMult(it.swingType),
          it.thrustDmg * dmgMult(it.thrustType || "pierce") * 1.1
        );
        if (best <= 0) return 0;
        return best * w.dps + (it.weaponLength * 0.3 + Math.max(it.speedRating, it.thrustSpeed) * 0.28) * w.speedReach;
      }

      case "bow": {
        if (it.thrustDmg <= 0) return 0;
        const cadence = Math.pow(Math.max(35, it.speedRating || 70) / 75, 0.55 * w.speedReach);
        const precision =
          Math.pow(Math.max(50, it.accuracy || 88) / 92, 1.45 * w.accuracyAmmo) *
          Math.pow(Math.max(45, it.missileSpeed || 72) / 75, 0.5 * w.accuracyAmmo);
        return it.thrustDmg * 1.55 * w.dps * cadence * precision;
      }

      case "crossbow": {
        if (it.thrustDmg <= 0) return 0;
        const penBoost = antiArmor ? 1.22 : 1.05;
        const cadence = Math.pow(Math.max(30, it.speedRating || 50) / 58, 0.5 * w.speedReach);
        const precision =
          Math.pow(Math.max(55, it.accuracy || 85) / 92, 1.4 * w.accuracyAmmo) *
          Math.pow(Math.max(55, it.missileSpeed || 90) / 85, 0.45 * w.accuracyAmmo);
        return it.thrustDmg * 1.4 * penBoost * w.dps * cadence * precision;
      }

      case "arrows":
      case "bolts": {
        // Balance per-shot Pierce damage (`thrustDmg`) AND total quiver capacity (`stackAmount`)!
        // `w.dps` boosts high +damage piercing arrows/bolts; `w.accuracyAmmo` boosts large quiver stack_amount!
        const bonusDmgTerm = (it.thrustDmg + 1.5) * 9.5 * (antiArmor ? 1.3 : 1.0) * w.dps;
        const quiverSustTerm = Math.pow(Math.max(1, it.stackAmount), 0.85) * 3.1 * w.accuracyAmmo;
        return bonusDmgTerm + quiverSustTerm;
      }

      case "thrown": {
        if (it.thrustDmg <= 0) return 0;
        const perHit = it.thrustDmg * dmgMult(it.thrustType || "pierce") * 0.75 * w.dps;
        const countFactor = Math.pow(Math.max(1, it.stackAmount || 2), 0.75) * 8 * w.accuracyAmmo;
        return perHit + countFactor + it.missileSpeed * 0.25 * w.speedReach;
      }

      case "mounts": {
        if (it.isDonkey) return roleHint === "pack" ? 100 : 0;
        return (
          (it.mountSpeed * 1.2 + it.mountManeuver * 0.45) * w.speedReach +
          Math.max(0, it.mountExtraHp) * 0.7 * w.armor +
          it.mountCharge * 3.4 * w.dps
        );
      }

      case "horse_armour":
        return (it.bodyArmor * 2.3 + 5) * w.armor;

      case "siege_engines": {
        if (it.deployable === "cart") return 95;
        if (it.deployable === "tent") return 88;
        if (it.deployable === "stakes" || it.deployable === "barricade") return 65;
        return 45 + it.lengthMetres * 2;
      }

      default:
        return 0;
    }
  }

  /**
   * Rich stat summary showing DPS, Accuracy, Quiver Total Damage, Shots/Gold, Armor/Gold, and Vigor!
   */
  function summarizeItemStats(it) {
    const parts = [];
    if (["head", "body", "shoulders", "hands", "feet"].includes(it.slotCategory)) {
      if (it.headArmor > 0) parts.push(`Гол. ${it.headArmor}`);
      if (it.bodyArmor > 0) parts.push(`Тело ${it.slotCategory === "shoulders" ? "+" : ""}${it.bodyArmor}`);
      if (it.armArmor > 0) parts.push(`Руки ${it.armArmor}`);
      if (it.legArmor > 0) parts.push(`Ноги ${it.legArmor}`);
      if (it.vigor != null) parts.push(`Vig ${it.vigor}`);
      if (it.armorPerGold > 0) parts.push(`${it.armorPerGold} бр/g`);
    } else if (it.slotCategory === "shield") {
      parts.push(`${it.shieldHp} HP`);
      if (it.weaponLength) parts.push(`разм. ${it.weaponLength}`);
      if (it.speedRating) parts.push(`ск. ${it.speedRating}`);
    } else if (["one_handed", "two_handed", "polearm"].includes(it.slotCategory)) {
      if (it.estDps > 0) parts.push(`ДПС ~${it.estDps}`);
      if (it.swingDmg > 0) parts.push(`Удар ${it.swingDmg} ${it.swingType || "cut"}`);
      if (it.thrustDmg > 0) parts.push(`Укол ${it.thrustDmg} ${it.thrustType || "pierce"}`);
      if (it.speedRating > 0) parts.push(`ск. ${it.speedRating}`);
      if (it.weaponLength > 0) parts.push(`дл. ${it.weaponLength}`);
    } else if (it.slotCategory === "bow" || it.slotCategory === "crossbow") {
      if (it.estDps > 0) parts.push(`ДПС ~${it.estDps}`);
      parts.push(`Ур. ${it.thrustDmg}`);
      if (it.accuracy) parts.push(`Точн. ${it.accuracy}`);
      if (it.missileSpeed) parts.push(`Полёт ${it.missileSpeed}`);
      if (it.speedRating) parts.push(`Темп ${it.speedRating}`);
    } else if (it.slotCategory === "arrows" || it.slotCategory === "bolts") {
      parts.push(`+${it.thrustDmg} ур.`);
      parts.push(`${it.stackAmount} шт.`);
      parts.push(`Колчан ~${it.quiverTotalDmg} ур.`);
      if (it.dmgPerGold > 0) parts.push(`${it.dmgPerGold} ур/g (${it.shotsPerGold} шт/g)`);
    } else if (it.slotCategory === "thrown") {
      parts.push(`Ур. ${it.thrustDmg} × ${it.stackAmount || 1} шт.`);
      parts.push(`Сумма ${it.quiverTotalDmg} ур. (${it.dmgPerGold} ур/g)`);
      if (it.missileSpeed) parts.push(`полёт ${it.missileSpeed}`);
    } else if (it.slotCategory === "mounts") {
      if (it.isDonkey) {
        parts.push("Вьючный (3 груза / 1 пех. на карте)");
      } else {
        parts.push(`Скор. ${it.mountSpeed}`);
        parts.push(`Таран ${it.mountCharge}`);
        if (it.mountExtraHp) parts.push(`HP ${it.mountExtraHp > 0 ? "+" : ""}${it.mountExtraHp}`);
        parts.push(`Манёвр ${it.mountManeuver}`);
      }
    } else if (it.slotCategory === "horse_armour") {
      parts.push(`Броня ${it.bodyArmor}`);
      parts.push(it.familyType === 2 ? "Для верблюда" : "Для коня");
    } else if (it.slotCategory === "siege_engines") {
      const sp = SUPPORT_SPECS.find((s) => s.match(it));
      parts.push(sp ? sp.hint : `${it.inventorySlots} слота`);
    }
    return parts.join(" · ");
  }

  function buildParetoFrontier(candidates, focus, roleHint, customWeights, needQty = 1, useOwnedGear = false) {
    const qty = Math.max(1, Math.floor(toNum(needQty, 1)));
    const scored = [];
    for (const it of candidates) {
      const sc = scoreItem(it, focus, roleHint, customWeights);
      if (sc <= 0) continue;
      const owned = useOwnedGear ? Math.min(qty, it.ownedQty) : 0;
      const effPrice = ((qty - owned) * it.price) / qty;
      scored.push({ item: it, price: it.price, effPrice, score: sc });
    }
    scored.sort((a, b) => (a.effPrice !== b.effPrice ? a.effPrice - b.effPrice : b.score - a.score));

    const frontier = [];
    let bestScoreSoFar = -Infinity;
    for (const entry of scored) {
      if (entry.score > bestScoreSoFar + 1e-6) {
        if (frontier.length && Math.abs(frontier[frontier.length - 1].effPrice - entry.effPrice) < 1e-6) {
          continue;
        }
        frontier.push(entry);
        bestScoreSoFar = entry.score;
      }
    }
    return frontier;
  }

  function buildMountPairFrontier(catalog, focus, customWeights, needQty = 1, useOwnedGear = false, allowedCultures = null) {
    const qty = Math.max(1, Math.floor(toNum(needQty, 1)));
    const allMounts = catalog.filter((i) => i.purchasable && i.slotCategory === "mounts" && !i.isDonkey);
    const allHarnesses = catalog.filter((i) => i.purchasable && i.slotCategory === "horse_armour");

    let mounts = allMounts;
    let harnesses = allHarnesses;
    let usedFallback = false;

    if (allowedCultures && allowedCultures.size > 0) {
      const cMounts = allMounts.filter((m) => m.culture && allowedCultures.has(m.culture));
      const cHarnesses = allHarnesses.filter((h) => h.culture && allowedCultures.has(h.culture));
      if (cMounts.length > 0) {
        mounts = cMounts;
      } else {
        usedFallback = true;
      }
      if (cHarnesses.length > 0) {
        // Keep matching familyType compatibility; fallback only if no harness matches mount's familyType
        const mountFamilies = new Set(mounts.map((m) => m.familyType));
        const compatHarnesses = cHarnesses.filter((h) => mountFamilies.has(h.familyType));
        if (compatHarnesses.length > 0) {
          harnesses = compatHarnesses;
        } else {
          usedFallback = true;
        }
      } else {
        usedFallback = true;
      }
    }

    const pairs = [];

    for (const m of mounts) {
      const mScore = scoreItem(m, focus, "cavalry", customWeights);
      if (mScore <= 0) continue;
      const mOwned = useOwnedGear ? Math.min(qty, m.ownedQty) : 0;
      const mEff = ((qty - mOwned) * m.price) / qty;
      for (const h of harnesses) {
        if (h.familyType !== m.familyType) continue;
        const hScore = scoreItem(h, focus, "cavalry", customWeights);
        const hOwned = useOwnedGear ? Math.min(qty, h.ownedQty) : 0;
        const hEff = ((qty - hOwned) * h.price) / qty;
        pairs.push({
          isPair: true,
          mount: m,
          harness: h,
          price: m.price + h.price,
          effPrice: mEff + hEff,
          score: mScore + hScore,
          usedFallback
        });
      }
    }

    pairs.sort((a, b) => (a.effPrice !== b.effPrice ? a.effPrice - b.effPrice : b.score - a.score));
    const frontier = [];
    let best = -Infinity;
    for (const p of pairs) {
      if (p.score > best + 1e-6) {
        if (frontier.length && Math.abs(frontier[frontier.length - 1].effPrice - p.effPrice) < 1e-6) continue;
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
        { key: "thrown", label: "Метательное", weight: 0.8, optional: true, flagOnly: "infantryThrown" },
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
        { key: "thrown", label: "Метательное", weight: 0.8, optional: true, flagOnly: "infantryThrown" },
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
        { key: "arrows", label: "Стрелы", weight: 1.2, optional: false, ammoMultiplierFlag: "doubleAmmo" },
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
        { key: "bolts", label: "Болты", weight: 1.2, optional: false, ammoMultiplierFlag: "doubleAmmo" },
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
   * Resolve support items requested in `plan.support` (plus legacy `addTent`/`addCart` flags).
   */
  function resolveSupportSelection(catalog, plan) {
    const sup = plan.support || {};
    const lines = [];
    let buyCost = 0;
    let fullValue = 0;
    let weaponSlotsNeeded = 0;

    for (const spec of SUPPORT_SPECS) {
      let qty = Math.max(0, Math.floor(toNum(sup[spec.key], 0)));
      if (spec.key === "tent" && qty === 0 && plan.addTent) qty = 1;
      if (spec.key === "cart" && qty === 0 && plan.addCart) qty = 1;
      if (qty <= 0) continue;

      const item = catalog.find((it) => it.purchasable && spec.match(it));
      if (!item) continue;

      const ownedUsed = plan.useOwnedGear ? Math.min(qty, item.ownedQty) : 0;
      const buyQty = Math.max(0, qty - ownedUsed);
      const lineCost = buyQty * item.price;

      buyCost += lineCost;
      fullValue += qty * item.price;
      weaponSlotsNeeded += qty * spec.slotsUsed;

      lines.push({
        specKey: spec.key,
        label: spec.label,
        item,
        totalQty: qty,
        ownedUsed,
        buyQty,
        buyCost: lineCost
      });
    }

    return { lines, buyCost, fullValue, weaponSlotsNeeded };
  }

  /**
   * Core Pareto MCKP Army Optimizer!
   * If `plan.autoScaleToBudget` is true and requested troop counts exceed `gearBudget` even at Tier 0,
   * automatically scales down troop counts proportionally so the player ALWAYS gets a 100% affordable,
   * ready-to-buy build for their exact wallet!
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
    const customWeights = plan.weights || null;
    const allowedCultures =
      Array.isArray(plan.cultures) && plan.cultures.length > 0
        ? new Set(plan.cultures.map((c) => String(c).toLowerCase()))
        : null;
    const cultureFallbackSlots = new Set();

    let requestedTotalFighters = 0;
    const requestedRoles = [];
    for (const [roleId, def] of Object.entries(ROLE_DEFS)) {
      const cfg = plan.roles?.[roleId];
      const count = Math.max(0, Math.floor(toNum(cfg?.count, 0)));
      if (count <= 0) continue;
      const maxVigor = clamp(Math.floor(toNum(cfg?.maxVigor, 6)), 1, 6);
      requestedTotalFighters += count;
      requestedRoles.push({ def, count, requestedCount: count, maxVigor });
    }

    const supportSel = resolveSupportSelection(catalog, plan);

    if (requestedTotalFighters <= 0 && supportSel.lines.length === 0) {
      return {
        empty: true,
        budget: rawBudget,
        message: "Укажите хотя бы 1 бойца или саппорт-предмет в составе отряда."
      };
    }

    const unitRecruitPrice = toNum(soldierBuyPrice, 30) > 0 ? toNum(soldierBuyPrice, 30) : 30;

    // Build slot nodes for a given role count array
    function buildNodesForRoles(rolesList) {
      const nodes = [];
      for (const r of rolesList) {
        if (r.count <= 0) continue;
        for (const slot of r.def.slots) {
          if (slot.flagOnly && !plan[slot.flagOnly]) continue;
          const mult = slot.ammoMultiplierFlag && plan[slot.ammoMultiplierFlag] ? 2 : 1;

          const needQty = r.count * mult;
          const startMandatory = !slot.optional || Boolean(slot.flagOnly && plan[slot.flagOnly]);
          let frontier;
          if (slot.key === "mount_pair") {
            frontier = buildMountPairFrontier(
              catalog,
              focus,
              customWeights,
              needQty,
              Boolean(plan.useOwnedGear),
              allowedCultures
            );
            if (frontier.some((f) => f.usedFallback)) {
              cultureFallbackSlots.add(slot.label);
            }
          } else {
            const fullPool = catalog.filter(
              (i) =>
                i.purchasable &&
                i.slotCategory === slot.key &&
                (i.vigor == null || i.vigor <= r.maxVigor)
            );
            let activePool = fullPool;
            if (allowedCultures) {
              const cultPool = fullPool.filter((i) => i.culture && allowedCultures.has(i.culture));
              const cultFrontier = buildParetoFrontier(
                cultPool,
                focus,
                slot.roleHint || r.def.id,
                customWeights,
                needQty,
                Boolean(plan.useOwnedGear)
              );
              if (cultFrontier.length > 0) {
                frontier = cultFrontier;
              } else if (startMandatory) {
                // Mandatory weapon/ammo/armor slot has 0 items in chosen culture -> fallback so soldier stays armed
                frontier = buildParetoFrontier(
                  fullPool,
                  focus,
                  slot.roleHint || r.def.id,
                  customWeights,
                  needQty,
                  Boolean(plan.useOwnedGear)
                );
                if (frontier.length > 0) cultureFallbackSlots.add(slot.label);
              } else {
                // Optional slot with 0 matching cultural items -> keep pure culture by skipping
                frontier = [];
              }
            } else {
              frontier = buildParetoFrontier(
                activePool,
                focus,
                slot.roleHint || r.def.id,
                customWeights,
                needQty,
                Boolean(plan.useOwnedGear)
              );
            }
          }
          if (!frontier.length) continue;

          nodes.push({
            roleId: r.def.id,
            roleTitle: r.def.title,
            count: r.count,
            mult,
            maxVigor: r.maxVigor,
            slotKey: slot.key,
            slotLabel: mult > 1 ? `${slot.label} ×${mult}` : slot.label,
            weight: slot.weight,
            optional: !startMandatory,
            frontier,
            idx: startMandatory ? 0 : -1
          });
        }
      }
      return nodes;
    }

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
        const qty = n.count * n.mult;
        if (choice.isPair) {
          addItem(choice.mount, qty);
          addItem(choice.harness, qty);
        } else {
          addItem(choice.item, qty);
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

    function totalPlanMinCost(rolesList) {
      const sumFighters = rolesList.reduce((s, r) => s + r.count, 0);
      const hires = plan.includeRecruits ? Math.max(0, sumFighters - Math.floor(toNum(currentSoldiers, 0))) : 0;
      const recCost = hires * unitRecruitPrice;
      const nodes = buildNodesForRoles(rolesList);
      const gearMin = computeAllocationCost(nodes).buyCost;
      return recCost + supportSel.buyCost + gearMin;
    }

    let activeRoles = requestedRoles.map((r) => ({ ...r }));
    let scaledDownNote = null;

    // Auto-scale troop counts down to exact wallet affordability if enabled and over budget at Tier 0!
    if (plan.autoScaleToBudget && activeRoles.length > 0 && rawBudget > 0 && totalPlanMinCost(activeRoles) > rawBudget) {
      // Binary/step downscale preserving role proportions
      let bestScaled = null;
      for (let targetTotal = requestedTotalFighters - 1; targetTotal >= 1; targetTotal--) {
        const ratio = targetTotal / requestedTotalFighters;
        const trial = activeRoles.map((r) => ({
          ...r,
          count: Math.floor(r.requestedCount * ratio)
        }));
        // Distribute remaining rounding slots to largest requested roles
        let curSum = trial.reduce((s, r) => s + r.count, 0);
        const byRemainder = [...trial].sort(
          (a, b) => (b.requestedCount * ratio - b.count) - (a.requestedCount * ratio - a.count)
        );
        for (const r of byRemainder) {
          if (curSum >= targetTotal) break;
          r.count += 1;
          curSum += 1;
        }
        if (totalPlanMinCost(trial) <= rawBudget) {
          bestScaled = trial.filter((r) => r.count > 0);
          break;
        }
      }

      if (bestScaled && bestScaled.length > 0) {
        const newSum = bestScaled.reduce((s, r) => s + r.count, 0);
        scaledDownNote = `Авто-масштаб по средствам (${Math.round(rawBudget)}g): укомплектовано ${newSum} из ${requestedTotalFighters} запрошенных бойцов без выхода за бюджет.`;
        activeRoles = bestScaled;
      }
    }

    const totalFighters = activeRoles.reduce((s, r) => s + r.count, 0);
    const soldiersToHire = plan.includeRecruits
      ? Math.max(0, totalFighters - Math.floor(toNum(currentSoldiers, 0)))
      : 0;
    const recruitCost = soldiersToHire * unitRecruitPrice;
    const gearBudget = Math.max(0, rawBudget - recruitCost - supportSel.buyCost);

    const slotNodes = buildNodesForRoles(activeRoles);
    const baseEval = computeAllocationCost(slotNodes);
    const overBudgetMin = baseEval.buyCost > gearBudget;

    const priceAversion =
      focus === "budgetMass" ? 2.35 : focus === "elite" ? 0.55 : 1.0;

    if (!overBudgetMin && slotNodes.length > 0) {
      let guard = 0;
      while (guard++ < 1600) {
        const curCost = computeAllocationCost(slotNodes).buyCost;
        const remGold = gearBudget - curCost;
        if (remGold <= 0.01) break;

        let bestNode = null;
        let bestNextIdx = -1;
        let bestEfficiency = -Infinity;

        for (const n of slotNodes) {
          const nextIdx = n.idx + 1;
          if (nextIdx >= n.frontier.length) continue;
          if (focus === "budgetMass" && nextIdx > 1) continue;

          const curScore = n.idx >= 0 ? n.frontier[n.idx].score : 0;
          const nextChoice = n.frontier[nextIdx];
          const prevIdx = n.idx;
          n.idx = nextIdx;
          const trialCost = computeAllocationCost(slotNodes).buyCost;
          n.idx = prevIdx;

          const deltaCost = trialCost - curCost;
          if (deltaCost > remGold + 1e-6) continue;

          const unitCount = Math.max(1, n.count * n.mult);
          const perUnitDeltaScore = (nextChoice.score - curScore) * n.weight;
          if (perUnitDeltaScore <= 0) continue;

          const perUnitDeltaCost = deltaCost / unitCount;
          const eff =
            perUnitDeltaCost <= 0.005
              ? perUnitDeltaScore * 2000
              : perUnitDeltaScore / Math.pow(perUnitDeltaCost, priceAversion);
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

    const roleResults = activeRoles.map((r) => {
      const rNodes = slotNodes.filter((n) => n.roleId === r.def.id && n.idx >= 0);
      let kitUnitCost = 0;
      let maxUsedVigor = 1;
      const items = [];

      for (const n of rNodes) {
        const ch = n.frontier[n.idx];
        if (ch.isPair) {
          kitUnitCost += ch.price * n.mult;
          items.push({ slotLabel: "Конь", item: ch.mount, mult: n.mult, summary: summarizeItemStats(ch.mount) });
          items.push({ slotLabel: "Сбруя", item: ch.harness, mult: n.mult, summary: summarizeItemStats(ch.harness) });
        } else {
          kitUnitCost += ch.price * n.mult;
          if (ch.item.vigor != null && ch.item.vigor > maxUsedVigor) maxUsedVigor = ch.item.vigor;
          items.push({ slotLabel: n.slotLabel, item: ch.item, mult: n.mult, summary: summarizeItemStats(ch.item) });
        }
      }

      return {
        roleId: r.def.id,
        roleTitle: r.def.title,
        count: r.count,
        requestedCount: r.requestedCount,
        maxVigorCap: r.maxVigor,
        actualVigor: maxUsedVigor,
        kitUnitCost,
        roleFullCost: kitUnitCost * r.count,
        items
      };
    });

    // Consolidate gear + support items into one unified shopping list
    const mergedMap = new Map();
    const pushShop = (it, totalQty) => {
      const prev = mergedMap.get(it.itemKey);
      if (prev) {
        prev.totalQty += totalQty;
      } else {
        mergedMap.set(it.itemKey, { item: it, totalQty });
      }
    };

    for (const [key, totalQty] of finalAlloc.totalsByKey.entries()) {
      pushShop(finalAlloc.itemByKey.get(key), totalQty);
    }
    for (const s of supportSel.lines) {
      pushShop(s.item, s.totalQty);
    }

    const shoppingList = [];
    let totalGearPieces = 0;
    let totalMountsToBuy = 0;

    for (const { item: it, totalQty } of mergedMap.values()) {
      if (it.groupKey !== "siege_engines") totalGearPieces += totalQty;
      const ownedUsed = plan.useOwnedGear ? Math.min(totalQty, it.ownedQty) : 0;
      const buyQty = Math.max(0, totalQty - ownedUsed);
      if (it.slotCategory === "mounts") totalMountsToBuy += buyQty;

      shoppingList.push({
        itemKey: it.itemKey,
        name: it.name,
        price: it.price,
        totalQty,
        ownedUsed,
        buyQty,
        buyCost: buyQty * it.price,
        stockWarning:
          it.slotCategory === "mounts" && horseStock != null && buyQty > horseStock
            ? `В конюшне города ${horseStock}`
            : it.stockAvailable != null && buyQty > it.stockAvailable
            ? `В наличии ${it.stockAvailable}`
            : null
      });
    }

    shoppingList.sort((a, b) => b.buyCost - a.buyCost || b.totalQty - a.totalQty);

    const actualGearAndSupportBuyCost = shoppingList.reduce((s, l) => s + l.buyCost, 0);
    const fullKitAndSupportValue = shoppingList.reduce((s, l) => s + l.totalQty * l.price, 0);
    const totalSpend = actualGearAndSupportBuyCost + recruitCost;
    const effectivePartySize = Math.max(Math.floor(toNum(currentSoldiers, 0)) + soldiersToHire, totalFighters);
    const minGearForAttack = Math.ceil(Math.max(1, effectivePartySize) / 10);
    const paidUpkeepSoldiers = Math.max(0, effectivePartySize - 50);
    const dailyUpkeepGold = Math.round(paidUpkeepSoldiers * 0.5);

    const warnings = [];
    if (overBudgetMin) {
      const affordableRatio =
        actualGearAndSupportBuyCost > 0
          ? Math.floor((Math.max(0, rawBudget - recruitCost) / actualGearAndSupportBuyCost) * Math.max(1, totalFighters))
          : 0;
      warnings.push(
        `Минимальная закупка стоит ${Math.round(totalSpend)}g (не хватает ${Math.round(totalSpend - rawBudget)}g). Включите «Авто-масштаб под кошелёк» или уменьшите состав до ~${affordableRatio} бойцов.`
      );
    }
    if (horseStock != null && totalMountsToBuy > horseStock) {
      warnings.push(`В конюшне текущего города доступно ${horseStock} животных, а к закупке требуется ${totalMountsToBuy}.`);
    }
    // Check weapon-slot capacity for deployable support items (4 slots per fighter; core weapons take 1-2)
    if (supportSel.weaponSlotsNeeded > 0 && totalFighters > 0 && supportSel.weaponSlotsNeeded > totalFighters * 2) {
      warnings.push(
        `Инженерное снаряжение занимает ${supportSel.weaponSlotsNeeded} оружейных слотов — убедитесь, что в бою хватит бойцов-носителей (по 2 свободных слота на палатку/телегу/лестницу).`
      );
    }
    if (effectivePartySize < 20) {
      warnings.push(`Для начала атаки/осады отряду нужно минимум 20 солдат (сейчас: ${effectivePartySize}).`);
    } else if (totalGearPieces < minGearForAttack) {
      warnings.push(`Для атаки нужно минимум ${minGearForAttack} ед. боевого снаряжения (осадные орудия не считаются).`);
    }

    return {
      empty: false,
      totalFighters,
      requestedTotalFighters,
      scaledDownNote,
      budget: rawBudget,
      gearBuyCost: actualGearAndSupportBuyCost - supportSel.buyCost,
      supportBuyCost: supportSel.buyCost,
      supportLines: supportSel.lines,
      fullKitValue: fullKitAndSupportValue,
      recruitCount: soldiersToHire,
      recruitUnitPrice: unitRecruitPrice,
      recruitCost,
      totalSpend,
      remainingGold: rawBudget - totalSpend,
      overBudget: totalSpend > rawBudget + 0.01,
      dailyUpkeepGold,
      roleResults,
      shoppingList,
      presetLines: shoppingList.filter((l) => l.buyQty > 0).map((l) => [l.itemKey, l.buyQty]),
      fullPresetLines: shoppingList.filter((l) => l.totalQty > 0).map((l) => [l.itemKey, l.totalQty]),
      cultureFallbackSlots: [...cultureFallbackSlots],
      warnings
    };
  }

  /**
   * Mode B: Flexible Item Calculator across ALL 15 categories
   * Supports filtering by Culture, Vigor (`all`, `lte1..5`, `eq1..6`), Damage Type, Price,
   * and sorting by `pareto`, `rawPower`, `valuePerGold`, `cheapest`, or `culture`.
   */
  function rankCatalogForBudget(catalog, filter, focus = "balanced", customWeights = null, planCultures = null) {
    const cat = filter.category || "one_handed";
    const maxP = toNum(filter.maxPrice, 9999);
    const dmgFilter = filter.damageType || "all";
    const sortBy = filter.sortBy || "pareto";
    const vigFilter = String(filter.vigorFilter || "all");
    const legacyMaxVig = filter.maxVigor != null ? clamp(toNum(filter.maxVigor, 6), 1, 6) : 6;
    const cultFilter = filter.culture || "all";
    const planCultSet =
      cultFilter === "all" && Array.isArray(planCultures) && planCultures.length > 0
        ? new Set(planCultures.map((c) => String(c).toLowerCase()))
        : null;

    const pool = catalog.filter((it) => {
      if (!it.purchasable) return false;
      if (maxP > 0 && it.price > maxP) return false;
      if (cat === "armor_other") {
        if (!["hands", "feet", "shoulders"].includes(it.slotCategory)) return false;
      } else if (cat === "support_all") {
        if (it.slotCategory !== "siege_engines" && !it.isDonkey) return false;
      } else if (it.slotCategory !== cat) {
        return false;
      }
      if (cat === "mounts" && it.isDonkey) return false;

      // Culture filter (explicit dropdown overrides, else inherits active culture chips if selected)
      if (cultFilter && cultFilter !== "all") {
        if (it.culture !== cultFilter) return false;
      } else if (planCultSet) {
        if (!it.culture || !planCultSet.has(it.culture)) return false;
      }

      // Vigor filter (`all`, `lte1..lte5`, `eq1..eq6`)
      if (vigFilter.startsWith("lte")) {
        const lim = clamp(toNum(vigFilter.slice(3), 6), 1, 6);
        if (it.vigor != null && it.vigor > lim) return false;
      } else if (vigFilter.startsWith("eq")) {
        const exact = clamp(toNum(vigFilter.slice(2), 1), 1, 6);
        if (it.vigor !== exact) return false;
      } else if (legacyMaxVig < 6) {
        if (it.vigor != null && it.vigor > legacyMaxVig) return false;
      }

      if (
        dmgFilter !== "all" &&
        ["one_handed", "two_handed", "polearm", "bow", "crossbow", "thrown"].includes(it.slotCategory)
      ) {
        if (!it.dmgTypes.has(dmgFilter)) return false;
      }
      return true;
    });

    const roleHint = cat === "polearm" ? "pikemen" : cat === "support_all" ? "pack" : "";
    const frontierKeys = new Set(
      buildParetoFrontier(pool, focus, roleHint, customWeights).map((e) => e.item.itemKey)
    );

    const ranked = pool
      .map((it) => {
        const score = scoreItem(it, focus, roleHint, customWeights);
        const valuePerGold = it.price > 0 ? score / it.price : 0;
        return {
          item: it,
          score,
          valuePerGold,
          isPareto: frontierKeys.has(it.itemKey),
          summary: summarizeItemStats(it)
        };
      })
      .filter((r) => r.score > 0);

    ranked.sort((a, b) => {
      if (sortBy === "culture") {
        const ca = a.item.culture || "zzz";
        const cb = b.item.culture || "zzz";
        if (ca !== cb) return ca.localeCompare(cb);
        return b.score - a.score || a.item.price - b.item.price;
      }
      if (sortBy === "rawPower") return b.score - a.score || a.item.price - b.item.price;
      if (sortBy === "valuePerGold") return b.valuePerGold - a.valuePerGold || b.score - a.score;
      if (sortBy === "cheapest") return a.item.price - b.item.price || b.score - a.score;
      if (a.isPareto !== b.isPareto) return a.isPareto ? -1 : 1;
      return b.score - a.score || a.item.price - b.item.price;
    });

    return ranked.slice(0, 20);
  }

  /**
   * Compact clan build share code (`STRAT1:...`) for 1-click Discord sharing & import.
   */
  function encodeShareCode(plan) {
    const rolesCompact = {};
    for (const [k, v] of Object.entries(plan.roles || {})) {
      const cnt = Math.max(0, Math.floor(toNum(v?.count, 0)));
      const vig = clamp(Math.floor(toNum(v?.maxVigor, 4)), 1, 6);
      if (cnt > 0 || vig !== 4) rolesCompact[k] = [cnt, vig];
    }
    const supCompact = {};
    for (const [k, v] of Object.entries(plan.support || {})) {
      const q = Math.max(0, Math.floor(toNum(v, 0)));
      if (q > 0) supCompact[k] = q;
    }
    const payload = {
      v: 1,
      m: plan.subMode === "pro" ? "pro" : "pro",
      f: plan.combatFocus || "balanced",
      c: Array.isArray(plan.cultures) ? plan.cultures : [],
      da: plan.doubleAmmo ? 1 : 0,
      th: plan.infantryThrown ? 1 : 0,
      r: rolesCompact,
      s: supCompact,
      w: plan.weights || { dps: 100, speedReach: 100, accuracyAmmo: 100, armor: 100 }
    };
    const json = JSON.stringify(payload);
    const bytes = new TextEncoder().encode(json);
    let bin = "";
    for (const b of bytes) bin += String.fromCharCode(b);
    const b64 = btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    return `STRAT1:${b64}`;
  }

  function decodeShareCode(text) {
    const m = String(text || "").match(/STRAT1:([A-Za-z0-9+/=_-]+)/);
    if (!m) return null;
    try {
      let b64 = m[1].replace(/-/g, "+").replace(/_/g, "/");
      while (b64.length % 4 !== 0) b64 += "=";
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const parsed = JSON.parse(new TextDecoder().decode(bytes));
      if (!parsed || parsed.v !== 1 || typeof parsed.r !== "object") return null;

      const roles = {};
      for (const roleId of Object.keys(ROLE_DEFS)) {
        const pair = parsed.r?.[roleId];
        roles[roleId] = {
          count: Array.isArray(pair) ? Math.max(0, Math.min(500, Math.floor(toNum(pair[0], 0)))) : 0,
          maxVigor: Array.isArray(pair) ? clamp(Math.floor(toNum(pair[1], 4)), 1, 6) : 4
        };
      }
      const support = {};
      for (const sp of SUPPORT_SPECS) {
        support[sp.key] = Math.max(0, Math.min(50, Math.floor(toNum(parsed.s?.[sp.key], 0))));
      }
      return {
        subMode: "pro",
        combatFocus: ["balanced", "antiArmor", "budgetMass", "elite"].includes(parsed.f)
          ? parsed.f
          : "balanced",
        cultures: Array.isArray(parsed.c) ? parsed.c.map((x) => String(x).toLowerCase()).slice(0, 12) : [],
        doubleAmmo: Boolean(parsed.da),
        infantryThrown: Boolean(parsed.th),
        useOwnedGear: true,
        autoScaleToBudget: true,
        roles,
        support,
        weights: {
          dps: clamp(toNum(parsed.w?.dps, 100), 50, 200),
          speedReach: clamp(toNum(parsed.w?.speedReach, 100), 50, 200),
          accuracyAmmo: clamp(toNum(parsed.w?.accuracyAmmo, 100), 50, 200),
          armor: clamp(toNum(parsed.w?.armor, 100), 50, 200)
        }
      };
    } catch {
      return null;
    }
  }

  /**
   * Analyze how many soldiers in the party are currently FULLY equipped by class without double-counting.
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

    const takeArmor = (maxWanted) => {
      const n = Math.max(0, Math.min(maxWanted, remHead, remBody));
      remHead -= n;
      remBody -= n;
      return n;
    };

    const cavReady = takeArmor(Math.min(remMountPairs, remPole + rem1H));
    remMountPairs -= cavReady;
    const cavPoleUsed = Math.min(cavReady, remPole);
    remPole -= cavPoleUsed;
    rem1H -= cavReady - cavPoleUsed;
    remShield -= Math.min(cavReady, remShield);

    const archReady = takeArmor(Math.min(remBow, remArrows));
    remBow -= archReady;
    remArrows -= archReady;

    const xbowReady = takeArmor(Math.min(remXbow, remBolts));
    remXbow -= xbowReady;
    remBolts -= xbowReady;

    const shieldInfReady = takeArmor(Math.min(remShield, rem1H));
    remShield -= shieldInfReady;
    rem1H -= shieldInfReady;

    const pikeReady = takeArmor(remPole);
    remPole -= pikeReady;

    const shockReady = takeArmor(rem2H);
    rem2H -= shockReady;

    const skirmisherReady = takeArmor(rem1H);
    rem1H -= skirmisherReady;

    const totalFullyEquippedSets =
      cavReady + archReady + xbowReady + shieldInfReady + pikeReady + shockReady + skirmisherReady;

    const armedSoldiers = soldiers > 0 ? Math.min(soldiers, totalFullyEquippedSets) : totalFullyEquippedSets;
    const spareFullKits = soldiers > 0 ? Math.max(0, totalFullyEquippedSets - soldiers) : 0;

    const leftoverWeapons =
      rem1H + rem2H + remPole + Math.min(remBow, remArrows) + Math.min(remXbow, remBolts);
    const remainingSoldiers = Math.max(0, soldiers - armedSoldiers);
    const partiallyArmedSoldiers = Math.min(remainingSoldiers, Math.max(remBody, leftoverWeapons));
    const nakedSoldiers = Math.max(0, remainingSoldiers - partiallyArmedSoldiers);

    const bottlenecks = [];
    if (pools.horseMount > pools.horseHarness) {
      bottlenecks.push(`Коней без седла/барда: ${pools.horseMount - pools.horseHarness}`);
    }
    if (pools.camelMount > pools.camelHarness) {
      bottlenecks.push(`Верблюдов без седла: ${pools.camelMount - pools.camelHarness}`);
    }
    if (pools.bow > pools.arrows) {
      bottlenecks.push(`Луков без колчанов стрел: ${pools.bow - pools.arrows}`);
    }
    if (pools.crossbow > pools.bolts) {
      bottlenecks.push(`Арбалетов без болтов: ${pools.crossbow - pools.bolts}`);
    }
    if (soldiers > totalBody) {
      bottlenecks.push(`Не хватает нагрудников: ${soldiers - totalBody}`);
    }
    if (soldiers > pools.head) {
      bottlenecks.push(`Не хватает шлемов: ${soldiers - pools.head}`);
    }
    const totalPrimaryWeapons =
      pools.one_handed +
      pools.two_handed +
      pools.polearm +
      Math.min(pools.bow, pools.arrows) +
      Math.min(pools.crossbow, pools.bolts);
    if (soldiers > totalPrimaryWeapons) {
      bottlenecks.push(`Не хватает оружия: ${soldiers - totalPrimaryWeapons}`);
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
      rawWarMounts: pools.horseMount + pools.camelMount,
      rawHarnesses: pools.horseHarness + pools.camelHarness,
      pools,
      byClass,
      bottlenecks
    };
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
      id: "siege25",
      label: "Штурм + Саппорт (25 + палатка/телега)",
      focus: "antiArmor",
      support: { tent: 1, cart: 1, barricade: 2, stakes: 0, ladder6: 1, ladder12: 1, donkey: 0 },
      roles: { infantryShield: 12, shock2H: 5, pikemen: 2, archers: 0, crossbowmen: 6, cavalry: 0 }
    },
    {
      id: "cav10",
      label: "Конный отряд (10 кав.)",
      roles: { infantryShield: 0, shock2H: 0, pikemen: 0, archers: 0, crossbowmen: 0, cavalry: 10 }
    }
  ]);

  root.STRAT_ARMY = Object.freeze({
    ROLE_DEFS,
    SUPPORT_SPECS,
    ARMY_TEMPLATES,
    computeVigor,
    detectItemCulture,
    listAvailableCultures,
    normalizeCatalog,
    scoreItem,
    summarizeItemStats,
    optimizeArmyPlan,
    rankCatalogForBudget,
    analyzePartyReadiness,
    encodeShareCode,
    decodeShareCode
  });
})(globalThis);
