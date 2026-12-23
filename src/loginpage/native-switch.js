// ════════════════════════════════════════════════════════════════════════════
// BC 原生登入頁上的「切回 LCE」按鈕（圖示 + LCE），貼在語系選單右側。
// 浮在 body 上、不插進 BC 的 #login-footer：不動原生排版，也不影響其他插件。
// ════════════════════════════════════════════════════════════════════════════

import { ICON_CARDS } from '../assets/icons.js';
import { i18nTitle } from '../core/i18n.js';
import { mk } from '../core/util.js';

const ID = 'lce-btn-native-switch';

export function removeNativeSwitch() {
    document.getElementById(ID)?.remove();
}

/**
 * 每幀呼叫：依語系選單目前的位置建立 / 對齊按鈕。
 * 選單不存在或沒有顯示時移除按鈕。
 */
export function syncNativeSwitch(onClick) {
    const rect = document.getElementById('LanguageDropdown')?.getBoundingClientRect();
    if (!rect?.width) { removeNativeSwitch(); return; }

    let btn = document.getElementById(ID);
    if (!btn) {
        btn = mk('button', '', { id: ID, type: 'button', innerHTML: `${ICON_CARDS}<span>LCE</span>` });
        i18nTitle(btn, 'tip_lce_enable');
        btn.addEventListener('click', onClick);
        document.body.appendChild(btn);
    }

    const left = `${rect.right + rect.height * 0.25}px`, top = `${rect.top}px`, height = `${rect.height}px`;
    if (btn.style.left === left && btn.style.top === top && btn.style.height === height) return;
    Object.assign(btn.style, { left, top, height, fontSize: `${rect.height * 0.5}px` });
}
