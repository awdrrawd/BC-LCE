import { createHook } from '../../core/hooks.js';
import { parseJSON } from '../../core/serialization.js';
// ════════════════════════════════════════════════════════════════════════════
// 圖層隱藏（BETA）—— 移植 WCE layeringMenu.ts 的 layeringHide 功能
//
// 在 BC 原生的「分層(Layering)」選單裡，替「本來就會遮住其他部位」的物品加一組勾選框，
// 讓你自訂它到底要遮住哪些部位（例如讓外套不要遮住脖子）。設定存在物品的
// Property.wceOverrideHide —— 沿用 WCE 的欄位名與 ExtensionSettings.WCEOverrides 鍵，
// 裝過 WCE 的存檔可直接相容互通。
//
// 為什麼要把 wceOverrideHide 抽出來另存：這個私有欄位不該被寫進 BC 的外觀資料庫，
// 所以送出外觀前先從 appearance 抽走、改存到 ExtensionSettings.WCEOverrides（同 WCE），
// 載入外觀後再貼回 item.Property。呈現端靠 CharacterAppearanceVisible 的 patch ——
// 只有裝了 WCE 或 LCE（且開啟本功能）的人看得到效果，所以只對「宣告 layeringHide 能力」
// 的角色顯示設定框（能力經由打招呼協定互換，見 hello.js）。
//
// 只移植 layeringHide 這一項；WCE 同檔案的 copyColor（Paint）與 preventLayeringByOthers
// 不在本次規格內，未搬。
// ════════════════════════════════════════════════════════════════════════════

import modApi from '../../modsdk.js';
import { getFeature } from '../../core/feature-settings.js';
import { SETTING_CHANGED_EVENT, LOG } from '../../core/constants.js';
import { injectStyle, removeStyle } from '../../core/util.js';
import { T } from '../../core/i18n.js';
import { isWceFeatureEnabled, shouldLceHandle } from '../../core/wce-compat.js';
import { reportOnce } from '../../core/diagnostics.js';

const CAP = 'layeringHide';            // 能力名（沿用 WCE 的字串，才能與 WCE 使用者互通）
const OVERRIDE_KEY = 'WCEOverrides';   // ExtensionSettings 鍵（與 WCE 相同，勿改）
const HIDE_PROP = 'wceOverrideHide';   // item.Property 欄位（與 WCE 相同，勿改）
const STYLE_ID = 'lce-layering-hide';
let hideTabContents = null;

/** WCE 的圖層隱藏已開啟，因此由 WCE 接管。 */
function wceOwnsLayeringHide() {
    return isWceFeatureEnabled(CAP);
}

/** LCE 只在自己開啟、且 WCE 沒有開啟時接管上層行為。 */
function lceOwnsLayeringHide() {
    return shouldLceHandle(CAP);
}

// ⚠ 只適用於「舊版 R129」的 #layering（它是自訂 CSS grid，grid-template 裡沒有隱藏設定用的兩列）。
// R130 起 BC 把 #layering 改成 Screen 元件框架（.screen > .screen-main-container > main.screen-main），
// 版面由框架自己管；若在新版還去覆寫 #layering 的 grid-template，整個選單會被擠爆（＝UI變形）。
// 所以這段 CSS 只在 R129 注入（見 applyLayeringStyle），新版一律不注入、改把設定框塞進 .screen-main。
const HIDE_CONTENT_CSS = `
#layering-wce-hide-div,
#layering-wce-hide-div fieldset {
    min-inline-size: 0;
    max-inline-size: 100%;
    box-sizing: border-box;
}
#layering-wce-hide-div .layering-layer-inner-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
}
#layering-wce-hide-div .layering-pair {
    min-width: 0;
    grid-template-columns: max-content minmax(0, 1fr);
    justify-content: start;
}
#layering-wce-hide-div .layering-pair-text {
    min-width: 0;
    white-space: normal;
    overflow-wrap: anywhere;
}`;

const LAYERING_CSS = `
#layering {
    grid-template:
        "asset-header button-grid" min-content
        "asset-grid asset-grid" min-content
        "layer-header layer-header" min-content
        "layer-grid layer-grid" auto
        "layer-hide-header layer-hide-header" min-content
        "layer-hide-grid layer-hide-grid" auto
        / auto min-content;
}
#layering-button-grid { top: 0; position: sticky; }
#layering-hide-header { grid-area: layer-hide-header; }
#layering-wce-hide-div {
    box-sizing: border-box;
    grid-area: layer-hide-grid;
    width: 100%;
    height: calc(100% - min(2vh, 1vw));
    padding-left: min(2vh, 1vw);
    padding-right: min(2vh, 1vw);
    align-self: self-start;
}`;

/** 依設定注入/移除分層選單的版面 CSS（只有舊版 R129 需要；R130+ 交給 Screen 框架）。 */
function applyLayeringStyle() {
    if (lceOwnsLayeringHide()) {
        const legacyLayout = typeof GameVersion !== 'undefined' && GameVersion === 'R129';
        injectStyle(STYLE_ID, HIDE_CONTENT_CSS + (legacyLayout ? LAYERING_CSS : ''));
    } else {
        removeStyle(STYLE_ID);
    }
}

let installed = false;

/** wceOverrideHide 的合法值：長度有上限的陣列，且每個元素都是真實存在的部位名。 */
function isValidHideOverride(v) {
    if (!Array.isArray(v) || v.length > 128) return false;
    return v.every(g => typeof g === 'string' && !!AssetGroupGet('Female3DCG', g));
}


const hook = createHook('layering-hide');

function patch(name, patches, hint) {
    try { modApi.patchFunction(name, patches); }
    catch (e) { console.warn(LOG, 'layeringHide patch 未套用:', name, hint ?? '', e?.message ?? e); }
}

/**
 * 依設定把 layeringHide 能力寫進 Player.BCECapabilities。
 * 有這個能力，設定框才會在「自己的物品」上顯示（UI 的能力判斷對象是 Layering.Character，
 * 編輯自己時就是 Player）。切換設定時也要即時更新並重新對房間報名，別人才會同步顯示效果。
 */
function refreshLayeringCapability() {
    if (typeof Player === 'undefined' || !Player) return;
    // WCE 接管時不觸碰共用的 BCECapabilities，避免 LCE 把 WCE 的能力宣告移除。
    if (wceOwnsLayeringHide()) return;
    if (!Array.isArray(Player.BCECapabilities)) Player.BCECapabilities = [];
    const has = Player.BCECapabilities.includes(CAP);
    const want = !!getFeature(CAP);
    if (want && !has) Player.BCECapabilities.push(CAP);
    else if (!want && has) Player.BCECapabilities = Player.BCECapabilities.filter(c => c !== CAP);
}

/** 送出外觀前把 wceOverrideHide 從 appearance 抽出、改存 ExtensionSettings（同 WCE serverAppearance）。 */
function stripOverridesForServer(appearance) {
    try {
        if (!Array.isArray(appearance)) return appearance;
        const overrides = { Hide: {} };
        for (const a of appearance) {
            if (Array.isArray(a?.Property?.[HIDE_PROP])) {
                const { [HIDE_PROP]: hide, ...property } = a.Property;
                overrides.Hide[a.Group] = hide;
                a.Property = property;
            }
        }
        if (typeof LZString !== 'undefined' && Player?.ExtensionSettings) {
            Player.ExtensionSettings[OVERRIDE_KEY] = LZString.compressToUTF16(JSON.stringify(overrides));
            if (typeof ServerPlayerExtensionSettingsSync === 'function') ServerPlayerExtensionSettingsSync(OVERRIDE_KEY);
        }
    } catch (e) { console.warn(LOG, 'layeringHide 外觀送出處理失敗:', e); }
    return appearance;
}

export function installLayeringHide() {
    if (installed) return;
    installed = true;

    refreshLayeringCapability();
    applyLayeringStyle();
    window.addEventListener(SETTING_CHANGED_EVENT, (e) => {
        if (e.detail?.key !== CAP) return;
        refreshLayeringCapability();
        applyLayeringStyle();
        if (wceOwnsLayeringHide()) return;
        // 開/關後重新對房間報名，讓別人的 BCECapabilities 跟著更新（進而顯示/隱藏效果）。
        try {
            if (typeof ServerPlayerIsInChatRoom === 'function' && ServerPlayerIsInChatRoom()
                && typeof ChatRoomCharacterUpdate === 'function' && Player) {
                ChatRoomCharacterUpdate(Player);
            }
        } catch (e) { reportOnce('layering sync', e); }
    });

    // ── 分層選單：加上「設定要遮住哪些部位」的勾選框 ──
    hook('Layering.Load', 10, async (args, next) => {
        const ret = await next(args);
        try {
            // WCE 可能在 LCE 安裝後才開/關此設定；每次開選單都重新校正所有權與 CSS。
            applyLayeringStyle();
            if (!lceOwnsLayeringHide() || CurrentScreen === 'Crafting') return ret;
            if (!Layering?.Character?.IsPlayer?.() && !Layering?.Character?.BCECapabilities?.includes(CAP)) return ret;
            const defaultItemHide = [...new Set([...(Layering.Asset?.Hide || []), ...(Layering.Item?.Property?.Hide || [])])];
            if (defaultItemHide.length === 0) return ret;

            const root = document.getElementById(Layering.ID.root);
            if (!root) return ret;

            // 勾選框變動時的共用處理：把目前勾選的部位寫進 override；勾好勾滿(等於預設)就刪掉回歸原本 Hide。
            const onHideChange = () => {
                if (!Layering.Item) return;
                const checked = document.getElementById('layering-wce-hide-div')
                    ?.querySelectorAll("input[type='checkbox']:checked");
                Layering.Item.Property ??= {};
                Layering.Item.Property[HIDE_PROP] = Array.from(checked ?? []).map(inp => inp.value);
                if (defaultItemHide.length === Layering.Item.Property[HIDE_PROP].length) {
                    delete Layering.Item.Property[HIDE_PROP];
                }
                Layering._CharacterRefresh(Layering.Character, false, false);
            };
            const makePair = (h, overrideItemHide) => ({
                tag: 'div',
                classList: ['layering-pair'],
                children: [
                    ElementCheckbox.Create(
                        `layering-wce-hide-cb-${h}`,
                        onHideChange,
                        { value: h, disabled: Layering.Readonly, checked: overrideItemHide.includes(h) },
                        { checkbox: { attributes: { name: 'checkbox-hide' } } }
                    ),
                    { tag: 'label', classList: ['layering-pair-text'], children: [h], attributes: { for: `layering-wce-hide-cb-${h}` } },
                ],
            });

            const buildHideContent = () => {
                const container = root.querySelector('#layering-content-container');
                if (!container) return;
                container.innerHTML = '';
                container.appendChild(hideTabContents());
            };
            hideTabContents = () => {
                const overrideItemHide = Layering.Item?.Property?.[HIDE_PROP] || defaultItemHide;
                const content = ElementCreate({
                    tag: 'fieldset',
                    attributes: {
                        name: 'wce-hide', id: 'layering-wce-hide-div',
                        'aria-labelledby': 'layering-hide-header', disabled: Layering.Readonly,
                    },
                    children: [
                        { tag: 'h2', attributes: { id: 'layering-hide-header' }, children: [T('layeringHide_header')] },
                        {
                            tag: 'fieldset',
                            classList: ['layering-layer-inner-grid'],
                            children: [
                                { tag: 'legend', children: ['Layers'] },
                                ...defaultItemHide.map(h => makePair(h, overrideItemHide)),
                            ],
                        },
                    ],
                });
                return content;
            };

            const rotateTab = root.querySelector('#layering-tab-rotate');
            if (rotateTab && root.querySelector('#layering-content-container')) {
                // R131 changed Layering to a tabbed interface. Add an actual tab instead of
                // appending another fieldset to .screen-main, which now breaks the layout.
                if (root.querySelector('#layering-tab-lce-hide') || root.querySelector('#layering-tab-wce-hide')) return ret;
                const button = ElementButton.Create(
                    'layering-tab-lce-hide',
                    () => {
                        Layering.activeTab = 'lce-hide';
                        buildHideContent();
                        root.querySelectorAll('.layering-tab-button').forEach(tab => tab.setAttribute('aria-checked', String(tab === button)));
                    },
                    { ariaChecked: Layering.activeTab === 'lce-hide', role: 'menuitemradio' }
                );
                button.classList.add('layering-tab-button');
                button.innerText = 'Hide';
                rotateTab.after(button);
                if (Layering.activeTab === 'lce-hide') buildHideContent();
            } else {
                // ── 舊版 R129：#layering 是自訂 grid，沿用 root append + <h1> + <form>（配合 LAYERING_CSS）──
                if (root.querySelector('#layering-wce-hide-div')) return ret;
                const overrideItemHide = Layering.Item?.Property?.[HIDE_PROP] || defaultItemHide;
                root.classList.add('scroll-box');
                root.querySelector('#layering-layer-div')?.classList.remove('scroll-box');
                ElementCreate({ tag: 'h1', attributes: { id: 'layering-hide-header' }, parent: root, children: [T('layeringHide_header')] });
                ElementCreate({
                    tag: 'form',
                    attributes: { id: 'layering-wce-hide-div' },
                    classList: ['layering-layer-inner-grid'],
                    parent: root,
                    children: defaultItemHide.map(h => makePair(h, overrideItemHide)),
                });
            }
        } catch (e) { console.warn(LOG, 'layeringHide UI 建立失敗:', e); }
        return ret;
    });

    // Native visibility/reload controls rebuild the active tab through this entry point.
    hook('Layering._GetTabContents', 10, (args, next) => {
        if (args[0] === 'lce-hide' && lceOwnsLayeringHide() && hideTabContents) return [hideTabContents()];
        return next(args);
    });

    // 「重設」按鈕：清掉 override、把勾選框全部勾回（同 WCE _ResetClickListener）
    hook('Layering._ResetClickListener', 10, (args, next) => {
        try {
            if (lceOwnsLayeringHide() && CurrentScreen !== 'Crafting') {
                if (Layering?.Item?.Property) delete Layering.Item.Property[HIDE_PROP];
                document.querySelectorAll('input[name=checkbox-hide]').forEach((el) => { el.checked = true; });
            }
        } catch (e) { console.warn(LOG, 'layeringHide 重設失敗:', e); }
        return next(args);
    });

    // BC-R134-COMPAT：R134 起 ExtendedItemInit / ValidationSanitizeProperties 會以 ItemPropertiesValidate
    // 的回傳值覆寫 Item.Property，只保留 PropertyData 有條目的欄位；wceOverrideHide 沒有條目（只在上傳白名單），
    // 會在開物品對話框、穿上、收到外觀時被靜默刪除。這裡在驗證後把「合法的」值放回去。
    // 只還原陣列且元素都是真實存在的部位名，不信任其他來源的任意內容。
    // 可移除時機：PropertyData 補上 wceOverrideHide 條目後（R133 沒人呼叫 Validate，此 hook 無作用）。
    hook('ItemPropertiesValidate', 5, (args, next) => {
        const ret = next(args);
        try {
            if (!lceOwnsLayeringHide()) return ret;   // WCE 接管時由 WCE 自行處理
            const hide = args[0]?.[HIDE_PROP];
            if (ret?.value && ret.value[HIDE_PROP] === undefined && isValidHideOverride(hide)) {
                ret.value[HIDE_PROP] = hide.slice();
            }
        } catch (e) { console.warn(LOG, 'wceOverrideHide 還原失敗:', e); }
        return ret;
    });

    // ── 讓 wceOverrideHide 真的生效：覆蓋 CharacterAppearanceVisible 的遮蔽判斷 ──
    // BC 把 item.Asset.Hide 寫死在函式內，只能用 patch 換成「有 override 就用 override」。
    // 與 WCE 使用逐字相同的替換；ModSDK 可共用相同 patch，無關載入順序。
    patch('CharacterAppearanceVisible', {
        'if ((item.Asset.Hide != null) && (item.Asset.Hide.indexOf(GroupName) >= 0) && !Excluded) HidingItem = true;':
            `
        const hide = item.Property?.wceOverrideHide != null ? item.Property.wceOverrideHide : item.Asset.Hide;
        if ((hide != null) && (hide.indexOf(GroupName) >= 0) && !Excluded) HidingItem = true;`,
        '(item.Property.Hide.indexOf(GroupName) >= 0)':
            '((item.Property.wceOverrideHide ?? item.Property.Hide).indexOf(GroupName) >= 0)',
    }, 'override item hide');

    // 相同資料格式共用 WCE 的入口；尚未載入 WCE 時提供等價實作。
    // WCE 晚載入可替換此入口，不會有兩個不同的 patch 搶同一段原始碼。
    if (typeof globalThis.wceServerAppearance !== 'function') {
        globalThis.wceServerAppearance = stripOverridesForServer;
    }
    patch('ServerPlayerAppearanceSync', {
        'D.Appearance = ServerAppearanceBundle(Player.Appearance);':
            'D.Appearance = wceServerAppearance(ServerAppearanceBundle(Player.Appearance));',
    }, 'strip overrides before DB write');

    // ── 載入外觀後把 override 從 ExtensionSettings 貼回 item.Property ──
    hook('ServerAppearanceLoadFromBundle', 5, (args, next) => {
        const ret = next(args);
        try {
            if (wceOwnsLayeringHide()) return ret;
            const [C] = args;
            if (C?.IsPlayer?.() && Array.isArray(C.Appearance) && typeof LZString !== 'undefined') {
                let updated = false;
                const overrides = parseJSON(LZString.decompressFromUTF16(Player.ExtensionSettings?.[OVERRIDE_KEY] || ''), 'layering overrides parse');
                for (const [Group, Hide] of Object.entries(overrides?.Hide || {})) {
                    const item = InventoryGet(C, Group);
                    if (item && !Array.isArray(item.Property?.[HIDE_PROP])) {
                        item.Property ??= {};
                        item.Property[HIDE_PROP] = Hide;
                        updated = true;
                    }
                }
                if (updated && typeof ChatRoomCharacterUpdate === 'function') ChatRoomCharacterUpdate(C);
            }
        } catch (e) { console.warn(LOG, 'layeringHide 外觀載入還原失敗:', e); }
        return ret;
    });

    // 有人進房 / 離開偏好設定時，若自己身上有 override 就重送一次外觀，確保對方看得到效果（同 WCE）
    hook('ChatRoomSyncMemberJoin', 1, (args, next) => {
        const ret = next(args);
        try {
            if (!wceOwnsLayeringHide()
                && Player?.Appearance?.some(a => Array.isArray(a?.Property?.[HIDE_PROP]))
                && typeof ChatRoomCharacterUpdate === 'function') ChatRoomCharacterUpdate(Player);
        } catch (e) { reportOnce('layering sync', e); }
        return ret;
    });

    hook('PreferenceExit', 1, (args, next) => {
        const fromMain = typeof PreferenceSubscreen !== 'undefined' && PreferenceSubscreen?.name === 'Main';
        const ret = next(args);
        try {
            if (!wceOwnsLayeringHide()
                && fromMain && Player?.Appearance?.some(a => Array.isArray(a?.Property?.[HIDE_PROP]))
                && typeof ChatRoomCharacterUpdate === 'function') ChatRoomCharacterUpdate(Player);
        } catch (e) { reportOnce('layering sync', e); }
        return ret;
    });
}
