/* global chrome */
document.getElementById("open-market").addEventListener("click", () => {
  chrome.tabs.create({ url: "https://stratlords.online/app/trade" });
  window.close();
});
