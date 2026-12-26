// ==UserScript==
// @name         本地測試 - LCE
// @namespace    https://github.com/awdrrawd/BC-LCE
// @version      0.3
// @description  Liko Club Extensions (local dev loader)
// @author       Likolisu
// @icon         https://cdn.jsdelivr.net/gh/awdrrawd/liko-Plugin-Repository@main/Images/PCM_ICON.png
// @supportURL   https://github.com/awdrrawd/BC-LCE/issues
// @downloadURL  https://awdrrawd.github.io/BC-LCE/loader.local.user.js
// @updateURL    https://awdrrawd.github.io/BC-LCE/loader.local.user.js
// @match        https://*.bondageprojects.elementfx.com/R*/BondageClub/
// @match        https://*.bondage-europe.com/R*/BondageClub/
// @match        https://*.bondageeurope.com/R*/BondageClub/
// @match        https://*.bondage-asia.com/club/R*/
// @exclude      *://*/*changelog.html*
// @run-at       document-end
// @grant        none
// ==/UserScript==

// 本地開發載入器：從本地 vite preview 伺服器讀取 bundle。
// 執行 ` npm run dev `（或雙擊 run_dev.bat），再重新整理 BC。
// ?v= 時間戳用來破除快取，讓每次重載都拿到最新 build。
window.Liko = window.Liko ?? {};
if (window.Liko.LCE && window.Liko.LCE.version) {
  console.warn('🐈‍⬛ [LCE] ⚠️ Already loaded, skipping duplicate import.');
} else {
  import(`http://localhost:5174/assets/main.js?v=` + new Date().getTime());
}
