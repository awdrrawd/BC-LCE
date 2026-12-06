// ════════════════════════════════════════════════════════════════════════════
// Profile 舊式 UI（BC R134+ 資料頁 InformationSheet 重新排版）
//
//   profileLegacyUI（ui 分類，預設關閉）開啟後，原生資料頁改成兩欄：
//     左：身分 + 主人（+ 權限下拉，僅本人）
//     右：分頁列（關係／技能／名聲／特質）+ 一次只顯示一個原生區塊
//
// 作法：只搬移原生節點，不重建內容 —— 原生的複製、tooltip、技能即時更新
// 都綁在節點上，搬動後照常運作。必要節點缺一就整個放棄、保留原生版面。
// 掛在 InformationSheetLoad 之後（原生與其他插件都跑完再動）。
// 關閉設定後需重新開啟資料頁才會還原（DOM 已搬動，無法就地還原）。
// ════════════════════════════════════════════════════════════════════════════

import { LOG } from '../../core/constants.js';
import { createHook } from '../../core/hooks.js';
import { getFeature } from '../../core/feature-settings.js';
import { injectStyle, removeStyle } from '../../core/util.js';

const STYLE_ID = 'lce-info-sheet-layout';
const FLAG = 'lceLegacy';           // body.dataset.lceLegacy → data-lce-legacy
const TAB_ORDER = ['lovers', 'skills', 'reputation', 'traits'];

// 選擇器集中在這裡，BC 改版時只改這一段。
const SEL = {
    body: '#information-sheet-screen .information-sheet-body',
    identity: '.information-sheet-identity-slot',
    owner: '.information-sheet-area-owner',
    permissions: '.information-sheet-permissions',
    relationsSlot: '.information-sheet-relations-slot',
    area: key => `.information-sheet-area-${key}`,
};

// 使用者指定的數值：整體字級 0.75em 再小 1pt；左右兩欄一起從原生位置往下 20px
//（正值 margin-top = 往下移，且左右同一個起點，所以頂端與底端都對齊）。
const FONT_BASE = '0.75em';
const FONT_SHRINK = '1pt';
const OFFSET_Y = '20px';
const LEFT_EXTRA = '100px';   // 左欄加寬、右欄等量變窄（兩欄原比例 1 : 1.2 = 5/11 : 6/11）

const CSS = `
#information-sheet-screen .information-sheet-body[data-lce-legacy] {
    /* max() 避免極小視窗時被減到 0 或負值 */
    font-size: max(calc(${FONT_BASE} - ${FONT_SHRINK}), 6px);
    grid-template-columns: calc((100% - .55em) * 5 / 11 + ${LEFT_EXTRA}) minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
    grid-template-areas: none;
}
#information-sheet-screen .lce-is-left,
#information-sheet-screen .lce-is-right {
    display: flex; flex-direction: column; gap: .55em; min-width: 0; min-height: 0;
    margin-top: ${OFFSET_Y};   /* 用 margin 而不是 transform：下方元素讓位，不會蓋住權限下拉或被裁掉 */
}
#information-sheet-screen .lce-is-right > .information-sheet-column { flex: 1 1 auto; min-height: 0; }
#information-sheet-screen .lce-is-right > .information-sheet-column > h3 { display: none; }
/* 有權限下拉時，主人欄吃掉剩餘高度，下拉就固定在左欄最下方（高度隨版面即時計算） */
#information-sheet-screen .lce-is-left[data-lce-perms] > .information-sheet-area-owner {
    flex: 1 1 auto; min-height: 0;
}
#information-sheet-screen .lce-is-left > .information-sheet-permissions {
    flex: 0 0 auto; margin-top: auto;
}
#information-sheet-screen .lce-is-off { display: none !important; }
/* 分頁不畫按鈕外框：透明底、文字沿用資料頁文字色（主題的 --lce-text 已套在 body 上）。
   懸停／按下／選取直接用 BC 按鈕的色彩變數（--hover-color／--active-color／--checked-color），
   LCE 主題本來就會覆寫 .button 上的這幾個變數，所以主題染色自動套用、不需另外處理；
   沒開主題時就是 BC 原本的青色懸停。底線取 BC 按鈕的黑色內框，主題下改用強調色。 */
#information-sheet-screen .lce-is-tabbar { display: flex; gap: .35em; }
#information-sheet-screen .lce-is-tab {
    flex: 1 1 0; font: inherit; font-weight: 700; color: inherit; text-align: center;
    padding: .35em .5em; border: 0; border-radius: .3em; background-color: transparent;
}
#information-sheet-screen .lce-is-tab > .button-label {
    position: static; display: block; width: auto; max-height: none; background: none;
}
#information-sheet-screen .lce-is-tab:hover { background-color: var(--hover-color); }
#information-sheet-screen .lce-is-tab:active { background-color: var(--active-color); }
#information-sheet-screen .lce-is-tab[aria-checked="true"] {
    background-color: var(--checked-color);
    box-shadow: inset 0 calc(var(--border-width, 2px) * -2) 0 var(--lce-accent, #000);
}
`;

let preferredTab = null;  // 使用者最後「點選」的分頁；只在點擊時更新，見 show()
let warned = false;
let cleanup = null;

/** 把原生節點搬進新容器；先查完、確認必要節點都在才動 DOM。 */
export function relayoutInfoSheet(doc = document) {
    const body = doc.querySelector(SEL.body);
    if (!body) return { ok: false, reason: 'no body' };
    if (body.dataset[FLAG]) return { ok: true, reason: 'already applied' };

    const q = sel => body.querySelector(sel);
    const identity = q(SEL.identity);
    const owner = q(SEL.owner);
    const perms = q(SEL.permissions);
    const relSlot = q(SEL.relationsSlot);
    const tabs = TAB_ORDER.map(k => [k, q(SEL.area(k))]).filter(([, el]) => el);
    if (!identity) return { ok: false, reason: 'missing identity slot' };
    if (!tabs.length) return { ok: false, reason: 'no tab sections' };

    const left = doc.createElement('div');
    left.className = 'lce-is-left';
    if (perms) left.dataset.lcePerms = '1';
    left.append(identity, ...[owner, perms].filter(Boolean));

    const bar = doc.createElement('div');
    bar.className = 'lce-is-tabbar';
    const right = doc.createElement('div');
    right.className = 'lce-is-right';
    right.append(bar);

    // remember 只在使用者點擊時為 true。若載入時的備援也寫入，看過沒有該分頁的別人資料頁
    //（例如沒有技能）後，回到自己的資料頁就會被洗回第一個分頁。
    const show = (key, remember) => {
        if (remember) preferredTab = key;
        for (const [k, el] of tabs) el.classList.toggle('lce-is-off', k !== key);
        for (const b of bar.children) b.setAttribute('aria-checked', String(b.dataset.tab === key));
    };
    for (const [k, el] of tabs) {
        const b = doc.createElement('button');
        b.type = 'button';
        b.className = 'button lce-is-tab';
        b.setAttribute('role', 'tab');
        b.dataset.tab = k;
        const label = doc.createElement('span');
        label.className = 'button-label';
        label.textContent = el.querySelector('h3')?.textContent || k;   // 用原生標題，語言自動跟著走
        b.append(label);
        b.addEventListener('click', () => show(k, true));
        bar.append(b);
        right.append(el);
    }
    bar.classList.toggle('lce-is-off', tabs.length < 2);

    body.dataset[FLAG] = '1';
    body.append(left, right);               // 必須留在 .information-sheet-body 內，否則 pointer-events 為 none
    relSlot?.classList.add('lce-is-off');   // 搬空後的外殼
    show(tabs.some(([k]) => k === preferredTab) ? preferredTab : tabs[0][0], false);
    return { ok: true };
}

export function installInfoSheetLayout() {
    if (cleanup) return;
    injectStyle(STYLE_ID, CSS);
    const hook = createHook('info-sheet-layout', () => getFeature('profileLegacyUI') === true);
    const off = hook('InformationSheetLoad', 10, async function (args, next) {
        const result = await next(args);
        try {
            const r = relayoutInfoSheet();
            if (!r.ok && !warned) { warned = true; console.warn(LOG, '資料頁保留原生版面:', r.reason); }
        } catch (e) {
            console.warn(LOG, '資料頁重新排版失敗，保留原生版面:', e);
        }
        return result;
    });
    cleanup = () => { off(); removeStyle(STYLE_ID); cleanup = null; };
}

export function uninstallInfoSheetLayout() { cleanup?.(); }
