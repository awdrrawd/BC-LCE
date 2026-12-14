// ════════════════════════════════════════════════════════════════════════════
// 混合區／女區快速切換按鈕（regionSwitch）—— 移植自 Liko - Region switch
//
// 在聊天搜尋畫面（ChatSearch）的房間導覽列加一顆按鈕，一鍵在「混合區(X)」與
// 「女區(空字串)」之間切換並重新搜尋，省去打開搜尋選單再選區域的來回。
//
// 實作方式（R134）：BC 搜尋選單本來就有「大廳」單選群組（女／混合／男），選擇時 BC 自己
// 會寫入 Player.ChatSearchSettings.Space、同步伺服器並更新單選狀態。所以這顆按鈕不再自己
// 存一份區域偏好（舊版存 Player.ExtensionSettings.RegionSwitch，而且進畫面時其實又被當下
// 區域覆寫，等於沒作用），而是直接點原生單選按鈕，再重新搜尋 —— 狀態只有 BC 那一份。
// 找不到原生單選鈕時（BC 改版）退回直接寫 BC 的區域變數，仍可使用。
// 舊版 ExtensionSettings.RegionSwitch / localStorage 殘值不再讀寫，也不再清理，留著無害。
//
// 無條件掛 hook，執行時才看 getFeature('regionSwitch') —— 與其他 LCE 功能一致，
// 切換設定即時生效、免重整。預設關閉。
// ════════════════════════════════════════════════════════════════════════════

import { playerHasMaleGender, getCurrentSpace, getToggleTargetSpace, applySpace } from '../game/room-search.js';
import modApi from '../modsdk.js';
import { getFeature } from '../core/feature-settings.js';
import { T } from '../core/i18n.js';
import { LOG } from '../core/constants.js';

const BTN_ID = 'lce-region-switch-button';
const RADIO_SELECTOR = '#chat-search-search-menu-room-lobby-radio-group button[role="radio"]';
const ICONS = {
    mixed: 'Icons/Gender.png',
    female: 'Screens/Online/ChatSelect/Female.png',
};

let switchButton = null;

const enabled = () => !!getFeature('regionSwitch');

const inMixedZone = () => getCurrentSpace() === 'X';

/** 原生「大廳」單選群組裡對應區域的按鈕（空字串 = 女區）。 */
function nativeRadio(space) {
    try {
        return [...document.querySelectorAll(RADIO_SELECTOR)].find(b => b.getAttribute('value') === space) ?? null;
    } catch { return null; }
}

function switchZone() {
    if (typeof CurrentScreen === 'undefined' || CurrentScreen !== 'ChatSearch'
        || !document.getElementById('InputSearch')) return;
    const space = getToggleTargetSpace();
    const radio = nativeRadio(space);
    if (radio) {
        // 原生處理：寫入 BC 區域變數、排入伺服器同步、更新單選狀態
        try { radio.click(); } catch (e) { console.warn(LOG, 'Region switch 原生單選點擊失敗:', e?.message ?? e); }
    }
    updateButtonAppearance();
    // 原生單選只改設定、不會搜尋；沒有原生按鈕時由 applySpace 自己寫區域變數
    void applySpace(space, typeof ChatSearchQueryString === 'string' ? ChatSearchQueryString : '');
}

/** 按鈕永遠顯示「按下去會切到哪一區」：目前在混合區 → 顯示女性區圖示/提示。 */
function buttonTooltip() {
    if (playerHasMaleGender()) return T('v_csh_space_male');
    return inMixedZone() ? T('regionSwitch_toFemale') : T('regionSwitch_toMixed');
}
function buttonIcon() { return playerHasMaleGender() ? ICONS.mixed : (inMixedZone() ? ICONS.female : ICONS.mixed); }

function updateButtonAppearance() {
    if (!switchButton) return;
    const img = switchButton.querySelector('img');
    if (img) img.src = buttonIcon();
    const tooltipEl = switchButton.querySelector('.button-tooltip');
    if (tooltipEl) tooltipEl.textContent = buttonTooltip();
}

function removeButton() {
    const old = document.getElementById(BTN_ID);
    if (old) old.remove();
    switchButton = null;
}

function createSwitchButton() {
    if (!enabled()) return;
    if (typeof CurrentScreen === 'undefined' || CurrentScreen !== 'ChatSearch') return;

    const navSection = document.getElementById('chat-search-room-navigation-section');
    if (!navSection) return;

    removeButton();
    if (typeof ElementButton === 'undefined' || !ElementButton.Create) return;

    switchButton = ElementButton.Create(
        BTN_ID,
        switchZone,
        { tooltip: buttonTooltip(), tooltipPosition: 'bottom', image: buttonIcon() },
        { button: { classList: ['chat-search-room-button'] } },
    );

    const firstButton = navSection.querySelector('button');
    if (firstButton) navSection.insertBefore(switchButton, firstButton);
    else navSection.appendChild(switchButton);
}

let installed = false;

export function installRegionSwitch() {
    if (installed) return;
    installed = true;

    try {
        // BC 的 ChatSearchLoad 是 async（內部有 await）；必須等它完成才能動畫面，
        // 否則後處理會搶在 BC 建好輸入框／搜尋選單之前執行。
        modApi.hookFunction('ChatSearchLoad', 1, async (args, next) => {
            const result = await next(args);
            if (!enabled()) { removeButton(); return result; }
            try { createSwitchButton(); }
            catch (e) { console.error(LOG, 'Region switch ChatSearchLoad hook 錯誤:', e); }
            return result;
        });

        modApi.hookFunction('ChatSearchRun', 1, (args, next) => {
            const result = next(args);
            if (!enabled()) { removeButton(); return result; }
            if (!document.getElementById(BTN_ID)) createSwitchButton();
            else updateButtonAppearance();
            return result;
        });
    } catch (e) {
        console.warn(LOG, 'Region switch hook 未掛上:', e?.message ?? e);
    }
}
