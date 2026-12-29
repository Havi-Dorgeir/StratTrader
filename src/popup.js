/* global globalThis, STRAT_EXT, STRAT_I18N */
(function initStratTraderPopup() {
  "use strict";

  const ext =
    typeof globalThis.browser !== "undefined" && globalThis.browser?.tabs
      ? globalThis.browser
      : globalThis.chrome;

  const POPUP_COPY = {
    ru: {
      desc: "Откройте StratLords и нажмите кнопку <strong>StratTrader</strong> справа внизу (или <strong>Alt+T</strong>):",
      bullets: "• <strong>💰 Торговля</strong> — маршруты, ослы и автопилот.<br/>• <strong>⚔ Армия</strong> — силы клана в городах, культуры и Vig.",
      market: "Рынок (Market)",
      play: "Карта (Play)",
      sup: "❤️ Поддержать Havi:"
    },
    uk: {
      desc: "Відкрийте StratLords і натисніть кнопку <strong>StratTrader</strong> праворуч унизу (або <strong>Alt+T</strong>):",
      bullets: "• <strong>💰 Торгівля</strong> — маршрути, віслюки та автопілот.<br/>• <strong>⚔ Армія</strong> — сили клану по містах, культури та Vig.",
      market: "Ринок (Market)",
      play: "Мапа (Play)",
      sup: "❤️ Підтримати Havi:"
    },
    tr: {
      desc: "StratLords'u açın ve sağ alttaki <strong>StratTrader</strong> düğmesine tıklayın (veya <strong>Alt+T</strong>):",
      bullets: "• <strong>💰 Ticaret</strong> — en kârlı rotalar, eşekler ve otopilot.<br/>• <strong>⚔ Ordu</strong> — şehirdeki klan güçleri, kültür ve Vig.",
      market: "Pazar (Market)",
      play: "Harita (Play)",
      sup: "❤️ Havi'yi Destekle:"
    },
    de: {
      desc: "Öffne StratLords und klicke unten rechts auf <strong>StratTrader</strong> (oder <strong>Alt+T</strong>):",
      bullets: "• <strong>💰 Handel</strong> — beste Routen, Packesel &amp; Autopilot.<br/>• <strong>⚔ Armee</strong> — Clan-Truppen je Stadt, Kulturen &amp; Vig.",
      market: "Markt (Market)",
      play: "Karte (Play)",
      sup: "❤️ Havi unterstützen:"
    },
    pl: {
      desc: "Otwórz StratLords i kliknij <strong>StratTrader</strong> w prawym dolnym rogu (lub <strong>Alt+T</strong>):",
      bullets: "• <strong>💰 Handel</strong> — najlepsze trasy, osły i autopilot.<br/>• <strong>⚔ Armia</strong> — siły klanu w miastach, kultury i Vig.",
      market: "Rynek (Market)",
      play: "Mapa (Play)",
      sup: "❤️ Wesprzyj Havi:"
    },
    fr: {
      desc: "Ouvrez StratLords et cliquez sur <strong>StratTrader</strong> en bas à droite (ou <strong>Alt+T</strong>) :",
      bullets: "• <strong>💰 Commerce</strong> — routes, ânes de bât &amp; pilote auto.<br/>• <strong>⚔ Armée</strong> — forces du clan par ville, cultures &amp; Vig.",
      market: "Marché (Market)",
      play: "Carte (Play)",
      sup: "❤️ Soutenir Havi :"
    },
    en: {
      desc: "Open StratLords and click <strong>StratTrader</strong> at bottom-right (or press <strong>Alt+T</strong>):",
      bullets: "• <strong>💰 Trade</strong> — best routes, pack donkeys &amp; autopilot.<br/>• <strong>⚔ Army</strong> — clan forces by town, culture &amp; Vigor builds.",
      market: "Market",
      play: "Map (Play)",
      sup: "❤️ Support Havi:"
    }
  };

  function applyPopupLang(pref) {
    const lang = globalThis.STRAT_I18N ? STRAT_I18N.resolveLanguage(pref) : "en";
    const c = POPUP_COPY[lang] || POPUP_COPY.en;
    const dEl = document.getElementById("p-desc");
    const bEl = document.getElementById("p-bullets");
    const mEl = document.getElementById("open-market");
    const pEl = document.getElementById("open-play");
    const sEl = document.getElementById("p-sup");
    if (dEl) dEl.innerHTML = c.desc;
    if (bEl) bEl.innerHTML = c.bullets;
    if (mEl) mEl.textContent = c.market;
    if (pEl) pEl.textContent = c.play;
    if (sEl) sEl.textContent = c.sup;
  }

  if (globalThis.STRAT_EXT?.storage) {
    STRAT_EXT.storage.get(["stratTraderSettings"], (res) => {
      applyPopupLang(res?.stratTraderSettings?.language || "auto");
    });
  } else {
    applyPopupLang("auto");
  }

  function openUrl(url) {
    if (ext?.tabs?.create) {
      ext.tabs.create({ url });
    } else {
      window.open(url, "_blank");
    }
    window.close();
  }

  document.getElementById("open-market")?.addEventListener("click", () => {
    openUrl("https://stratlords.online/app/trade");
  });

  document.getElementById("open-play")?.addEventListener("click", () => {
    openUrl("https://stratlords.online/app/play");
  });
})();
