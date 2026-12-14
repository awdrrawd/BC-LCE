// ════════════════════════════════════════════════════════════════════════════
// Profile 舊式 UI（BC R134+ 資料頁 InformationSheet 重新排版）
//
//   profileLegacyUI（ui 分類，預設關閉）開啟後，原生資料頁改成兩欄：
//     左：身分 + 主人（+ 權限下拉，僅本人）
//     右：分頁列（關係／技能／名聲／特質，圖示＋名稱）+ 一次只顯示一個原生區塊
//         分頁按鈕只有一顆顯示圖示＋文字：預設是選取中的；滑鼠移到別顆時，文字讓給那一顆（.lce-is-hot），
//         選取中的收成純圖示（仍保留亮起底色與底線）。展開狀態由 JS 判定（見 trackHot），不直接用 :hover，
//         避免展開／收合造成按鈕位移、游標在邊緣來回觸發而抖動。所以不管哪個語系的名稱多長，都不會把按鈕撐變形。
//         profileAddonQuery 開啟時，分頁列最後多一個「插件」分頁（features/social/addon-query.js）；
//         查看別人時，對方不在同一個聊天室就不顯示這個分頁。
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
import { buildAddonsPanel, canShowAddonsTab } from './addon-query.js';

const STYLE_ID = 'lce-info-sheet-layout';
const FLAG = 'lceLegacy';           // body.dataset.lceLegacy → data-lce-legacy
const TAB_ORDER = ['lovers', 'skills', 'reputation', 'traits'];

// 分頁圖示（BC 的 Icons/ 資料夾，相對於遊戲頁面）。沒列在這裡、或圖片載入失敗的分頁，會固定顯示文字。
// 圖示寬高用 em（跟著資料頁字級走，畫面放大縮小時圖示與文字同比例）。1.8em ≈ 資料頁預設字級下的 30px。
const ICON_EM = 1.8;
const TAB_ICONS = {
    lovers: 'Icons/Lover.png',
    skills: 'Icons/Admin.png',
    reputation: 'Icons/WhiteList.png',
    addons: 'Icons/Extensions.png',
};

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
   沒開主題時就是 BC 原本的青色懸停。底線取 BC 按鈕的黑色內框，主題下改用強調色。
   每顆分頁是「圖示＋名稱」：名稱預設收起（寬度 0），同一時間只有一顆展開：
   預設是選取中的；滑鼠移到（或鍵盤聚焦）別顆時，展開權交給那一顆（.lce-is-hot），選取中的收回純圖示。 */
#information-sheet-screen .lce-is-tabbar { display: flex; flex-wrap: nowrap; align-items: center; gap: .35em; min-width: 0; }
#information-sheet-screen .lce-is-tab {
    flex: 0 0 auto; display: inline-flex; align-items: center; justify-content: center;
    min-width: 0; max-width: 100%; overflow: hidden; white-space: nowrap;
    font: inherit; font-weight: 700; color: inherit; text-align: center;
    padding: .3em .45em; border: 0; border-radius: .3em; background-color: transparent;
}
#information-sheet-screen .lce-is-tab-icon {
    width: ${ICON_EM}em; height: ${ICON_EM}em; flex: 0 0 auto; object-fit: contain; pointer-events: none;
}
#information-sheet-screen .lce-is-tab > .button-label {
    position: static; display: block; width: auto; background: none;
    max-height: none; max-width: 0; margin-left: 0; opacity: 0;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    transition: max-width .18s ease, margin-left .18s ease, opacity .18s ease;
}
#information-sheet-screen .lce-is-tab[aria-checked="true"],
#information-sheet-screen .lce-is-tab.lce-is-hot,
#information-sheet-screen .lce-is-tab[data-no-icon] { flex-shrink: 1; }
#information-sheet-screen .lce-is-tab[aria-checked="true"] > .button-label,
#information-sheet-screen .lce-is-tab.lce-is-hot > .button-label,
#information-sheet-screen .lce-is-tab[data-no-icon] > .button-label {
    max-width: 10em; margin-left: .4em; opacity: 1;
}
#information-sheet-screen .lce-is-tab[data-no-icon] > .button-label { margin-left: 0; }
/* 有別顆被懸停／聚焦時，選取中的那顆收回純圖示（無圖示的分頁不收，否則會變空白） */
#information-sheet-screen .lce-is-tabbar:has(.lce-is-hot)
    .lce-is-tab[aria-checked="true"]:not(.lce-is-hot):not([data-no-icon]) > .button-label {
    max-width: 0; margin-left: 0; opacity: 0;
}
#information-sheet-screen .lce-is-tab:hover { background-color: var(--hover-color); }
#information-sheet-screen .lce-is-tab:active { background-color: var(--active-color); }
#information-sheet-screen .lce-is-tab[aria-checked="true"] {
    background-color: var(--checked-color);
    box-shadow: inset 0 calc(var(--border-width, 2px) * -2) 0 var(--lce-accent, #000);
}
/* 「插件」分頁的內容區：標題列（數量＋重新查詢）固定，清單自己捲動 */
#information-sheet-screen .lce-is-right > .lce-is-addons { display: flex; flex-direction: column; }
#information-sheet-screen .lce-is-addons-body { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: .4em .6em; user-select: text; }
#information-sheet-screen .lce-is-addons-head { display: flex; align-items: center; justify-content: space-between; gap: .6em; margin-bottom: .4em; font-weight: 700; }
/* 重新查詢：右上角的「↻」字元鈕，大小與「插件數量」那行文字同高（字體、行高都繼承），顏色跟著文字走所以隨主題染色；
   懸停時向左延展成「↻ 重新查詢」（標題列 space-between，鈕貼右所以往左長） */
#information-sheet-screen .lce-is-addons-refresh {
    flex: 0 0 auto; display: inline-flex; align-items: center; justify-content: center; margin-left: auto;
    font: inherit; font-weight: 700; line-height: inherit; color: inherit; padding: 0 .35em; border: 0; border-radius: .3em;
    background-color: transparent; overflow: hidden; white-space: nowrap;
}
#information-sheet-screen .lce-is-addons-refresh:hover:not(:disabled) { background-color: var(--hover-color); }
#information-sheet-screen .lce-is-addons-refresh:active:not(:disabled) { background-color: var(--active-color); }
#information-sheet-screen .lce-is-addons-refresh:disabled { opacity: .5; }
#information-sheet-screen .lce-is-addons-refresh > .button-label {
    position: static; display: block; width: auto; background: none; max-height: none;
    max-width: 0; margin-left: 0; opacity: 0; overflow: hidden; white-space: nowrap;
    transition: max-width .18s ease, margin-left .18s ease, opacity .18s ease;
}
#information-sheet-screen .lce-is-addons-refresh:hover:not(:disabled) > .button-label,
#information-sheet-screen .lce-is-addons-refresh:focus-visible > .button-label { max-width: 10em; margin-left: .4em; opacity: 1; }
#information-sheet-screen .lce-is-addons-row { padding: .15em 0; overflow-wrap: anywhere; }
#information-sheet-screen .lce-is-addons-row a { color: inherit; text-decoration: underline; }
#information-sheet-screen .lce-is-addons-note { opacity: .8; }
`;

let warned = false;
let cleanup = null;

const HOT_MARGIN_PX = 2;   // 已展開的分頁左右多 2px 的「黏滯」範圍，邊緣處不會一碰就換手

/**
 * 決定哪一顆分頁展開文字（加上 .lce-is-hot）。
 * 只用 :hover 會抖：展開／收合改變按鈕寬度 → 游標下的按鈕變了 → 又換手展開 → 循環。所以：
 *   A. 游標座標沒變就不重新判定（版面位移後瀏覽器補發的 pointermove 座標不變，直接忽略）。
 *   B. 已展開的那顆左右各擴 HOT_MARGIN_PX，游標要明確離開這個範圍才換給別顆。
 * 游標離開分頁列、或鍵盤聚焦離開，展開權交還給選取中的分頁。
 */
function trackHot(bar) {
    let hot = null, lastX = NaN, lastY = NaN;
    const set = el => {
        if (el === hot) return;
        hot?.classList.remove('lce-is-hot');
        hot = el;
        hot?.classList.add('lce-is-hot');
    };
    const tabOf = target => target?.closest?.('.lce-is-tab') ?? null;
    bar.addEventListener('pointermove', e => {
        if (e.clientX === lastX && e.clientY === lastY) return;   // A
        lastX = e.clientX; lastY = e.clientY;
        const tab = tabOf(e.target);
        if (!tab || tab === hot) return;                           // 在縫隙上：維持現狀
        const r = hot?.getBoundingClientRect?.();
        if (r && e.clientX >= r.left - HOT_MARGIN_PX && e.clientX <= r.right + HOT_MARGIN_PX
            && e.clientY >= r.top && e.clientY <= r.bottom) return;   // B
        set(tab);
    });
    bar.addEventListener('pointerleave', () => { lastX = lastY = NaN; set(null); });
    bar.addEventListener('focusin', e => {
        const tab = tabOf(e.target);
        let visible = false;
        try { visible = !!tab?.matches(':focus-visible'); } catch { /* 舊瀏覽器沒有 :focus-visible：不處理鍵盤展開 */ }
        if (visible) set(tab);
    });
    bar.addEventListener('focusout', () => set(null));
}

/**
 * 把原生節點搬進新容器；先查完、確認必要節點都在才動 DOM。
 * opts.addons：是否加「插件」分頁（預設看 profileAddonQuery）；opts.character：資料頁上的角色（預設 InformationSheetSelection）。
 */
export function relayoutInfoSheet(doc = document, opts = {}) {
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

    // 「插件」分頁：多一個我們自己建的區塊，排在原生分頁之後
    const character = opts.character ?? globalThis.InformationSheetSelection;
    // 不在同一個聊天室就不顯示按鈕（自己除外）；顯示後對方才離開，點下去由面板回報「對象不在同一房間」
    const addonsOn = (opts.addons ?? getFeature('profileAddonQuery') === true) && canShowAddonsTab(character);
    const addons = addonsOn ? buildAddonsPanel(doc, character) : null;
    if (addons) tabs.push(['addons', addons.section]);

    const show = key => {
        for (const [k, el] of tabs) el.classList.toggle('lce-is-off', k !== key);
        for (const b of bar.children) b.setAttribute('aria-checked', String(b.dataset.tab === key));
    };
    for (const [k, el] of tabs) {
        const name = k === 'addons' ? addons.label : (el.querySelector('h3')?.textContent || k);   // 原生區塊用原生標題，語言自動跟著走
        const b = doc.createElement('button');
        b.type = 'button';
        b.className = 'button lce-is-tab';
        b.setAttribute('role', 'tab');
        b.setAttribute('title', name);          // 只剩圖示時靠它知道這顆是什麼
        b.setAttribute('aria-label', name);
        b.dataset.tab = k;
        const icon = TAB_ICONS[k];
        if (icon) {
            const img = doc.createElement('img');
            img.className = 'lce-is-tab-icon';
            img.alt = '';
            img.draggable = false;
            img.src = icon;
            // 圖載不到就退回固定顯示文字，不留一顆空白按鈕
            img.addEventListener('error', () => { b.dataset.noIcon = '1'; img.remove(); });
            b.append(img);
        } else {
            b.dataset.noIcon = '1';
        }
        const label = doc.createElement('span');
        label.className = 'button-label';
        label.textContent = name;
        b.append(label);
        b.addEventListener('click', () => { show(k); if (k === 'addons') addons.activate(); });
        bar.append(b);
        right.append(el);
    }
    bar.classList.toggle('lce-is-off', tabs.length < 2);
    trackHot(bar);

    body.dataset[FLAG] = '1';
    body.append(left, right);               // 必須留在 .information-sheet-body 內，否則 pointer-events 為 none
    relSlot?.classList.add('lce-is-off');   // 搬空後的外殼
    show(tabs[0][0]);   // 不記憶分頁：每次開啟資料頁一律從第一個（關係）開始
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
