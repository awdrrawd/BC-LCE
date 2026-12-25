// ==UserScript==
// @name         本地測試 - LCE
// @namespace    https://github.com/awdrrawd/BC-LCE
// @version      0.2
// @description  Liko Club Extensions (local dev loader)
// @supportURL   https://github.com/awdrrawd/BC-LCE/issues
// @author       Likolisu
// @include      /^https:\/\/(www\.)?(bondage(projects\.elementfx|-(europe|asia))\.com|bondageeurope\.com)\/R*/
// @icon         https://cdn.jsdelivr.net/gh/awdrrawd/liko-Plugin-Repository@main/Images/PCM_ICON.png
// @grant        none
// @run-at       document-end
// @downloadURL  https://awdrrawd.github.io/BC-LCE/loader.local.user.js
// @updateURL    https://awdrrawd.github.io/BC-LCE/loader.local.user.js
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
