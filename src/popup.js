/* global globalThis */
(function initStratTraderPopup() {
  "use strict";

  const ext =
    typeof globalThis.browser !== "undefined" && globalThis.browser?.tabs
      ? globalThis.browser
      : globalThis.chrome;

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
