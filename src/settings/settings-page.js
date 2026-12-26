import { isCurseDialogOpen } from '../features/hotfix/bcx-curse-dialog.js';
// ════════════════════════════════════════════════════════════════════════════
// LCE 設定頁（Canvas，掛進 BC 偏好設定）
// 移植自 WCE src/functions/settingsPage.ts，改用 LCE 的 schema / i18n / 儲存層。
// 透過 PreferenceRegisterExtensionSetting 註冊，繪製走 BC 全域 DrawText/DrawButton/…。
// ════════════════════════════════════════════════════════════════════════════

import { CATEGORIES, DEFAULT_FEATURE_SETTINGS, IMMERSION_SECTIONS, clampBar, defaultValues } from '../core/settings-schema.js';
import { fSettings, saveFeatureSettings, setFeature, runSettingAction, updateSettings } from '../core/feature-settings.js';
import { T } from '../core/i18n.js';
import { langFlag, openLanguageDropdown, openFontPicker, promptInput, openColorPicker } from './pickers.js';
import { currentGameLanguage } from '../game/language.js';
import { openStorageManager, closeStorageManager, closeStorageManagerLayer, isStorageManagerOpen, positionStorageManager } from './storage-manager.js';
import { PANEL_X, PANEL_Y, PANEL_W, PANEL_H, PANEL_TAB_H, PANEL_ROWS, SIDE_TAB_W, ANIMAL_PANEL_W, ANIMAL_SIDE_X, ANIMAL_SIDE_W, ANIMAL_CHAR_H, ANIMAL_CHAR_ZOOM, ANIMAL_BTN_H } from './layout.js';
import { createAnimalPreview } from '../features/animal/preview.js';
import { ANIMAL_TYPES, ANIMAL_MODES, modeEnableKey, buildCopyPatch, buildBcarPatch } from '../features/animal/actions.js';
import { openLocalAsync, isLocalModalOpen } from '../core/modal-service.js';
import { closeTrustedDomainManager, isTrustedDomainManagerOpen, openTrustedDomainManager, positionTrustedDomainManager } from './trusted-domain-manager.js';
import iconUrl from '../assets/lce-icon.svg';
import { openSettingDropdown, closeSettingDropdown, isSettingDropdownOpen } from './setting-dropdown.js';

const SWATCH_W = 64;   // 色塊寬度（與十六進位欄位齊平）
const ACTION_W = 500;  // 動作鈕寬度（自 x=300 起）
const SOUND_W = 64;    // 音效開關寬度（接在控制項右側）
const SOUND_GAP = 10;

const SETTINGS_PER_PAGE = 8;
const Y_START = 225;
const ITEM_H = 65;
const Y_INC = 81;
const SEL_OFFSET = 900;   // select / input / bar / action 控制項起始 X
const SEL_WIDTH = 340;
const HOTFIX_BCX_SHIFT = 80;   // BCX 組沒有勾選箱，整組右移一個勾選箱的寬度（65）再多 15 讓文字對齊
// 「BCX 詛咒修復」文字列（點下去變紅、顯示說明）：與 BCX 組一起右移、位於第二列。
const HOTFIX_TITLE_RECT = [300 + HOTFIX_BCX_SHIFT, Y_START + Y_INC, 420, ITEM_H];
// 雜項頁「查詢他人插件」群組：一列 = 標題文字（沒有勾選箱，所以和 BCX 組一樣 X+80）＋「對話按鈕」＋「個人頁面按鈕」兩個勾選箱。
// 標題點下去變紅、顯示整組說明（與 BCX 詛咒修復標題同一套做法）。
const ADDON_TITLE_KEY = 'addonQueryTitle';
const ADDON_TITLE_W = 330;
const ADDON_GROUP_KEYS = ['addonQueryDialog', 'profileAddonQuery'];
const ADDON_GROUP_COLUMNS = { addonQueryDialog: [300 + HOTFIX_BCX_SHIFT + ADDON_TITLE_W + 20, 400], profileAddonQuery: [300 + HOTFIX_BCX_SHIFT + ADDON_TITLE_W + 20 + 400 + 20, 520] };
const HOME_COLUMNS = [300, 800, 1300];
const HOME_ITEMS_PER_COLUMN = 8;
const PANEL_CATEGORIES = new Set(['ui', 'theme', 'immersion', 'animal']);
const HEADER_RECTS = { reset: [1615, 75, 90, 90], language: [1710, 75, 90, 90], exit: [1815, 75, 90, 90] };
// 主題 / UI / 動物：重置鈕放在「離開」下方（沉浸頁維持原位）
const SIDE_RESET_RECT = [1815, 180, 90, 90];
const SIDE_RESET_CATEGORIES = new Set(['theme', 'ui', 'animal']);
const resetRect = () => (SIDE_RESET_CATEGORIES.has(currentCategory) ? SIDE_RESET_RECT : HEADER_RECTS.reset);
const TOOLTIP_Y = 870;
const NOTIFY_DURATION_X = 1400, NOTIFY_DURATION_W = 150, NOTIFY_DURATION_UNIT_X = 1560;
let notifyDurationInput = null;
let notifyDurationInputKey = null;

// Share option rectangles between drawing and hit testing. Labels are drawn
// separately because BC's checkbox renderer assumes a 100px label offset.
function slotOptions(layout, options) {
    const width = layout.controlW / options.length;
    return options.map((value, index) => ({ value, rect: [layout.controlX + index * width, layout.y, width, ITEM_H] }));
}

// 說明框：左緣 200、右緣維持在 1900（跟頁面其他內容的右界一致）
const TOOLTIP_X = 100;
const TOOLTIP_W = 1800;

// bar：軌道與右側數值欄
const BAR_H = 20;         // 軌道高度
const BAR_TOP = 22;       // 軌道相對於該列 y 的位移（(64 - 20) / 2，讓軌道垂直置中）
const BAR_VAL_W = 110;    // 數值文字欄寬

// 導覽狀態
let currentCategory = null;   // null = 分類清單
let currentPage = 0;
let currentSection = 0;
let currentSetting = '';      // 目前選中的設定 key（顯示描述用）
let animalMode = '';          // 動物頁左側選單：'' 定時 / 'Act' 互動 / 'Btn' 按鈕
let animalNotice = '';        // 套用結果（i18n key），下一次點擊時收掉
const actionDone = new Set(); // 已點過的動作按鈕（顯示回饋文字）

// bar 拖曳狀態：滑鼠在軌道上按下時記住是哪一項，放開前每幀依目前滑鼠位置更新數值。
// key/def 分開存（而非只存 key）是因為拖曳中途 pageSlice() 可能已經翻頁，
// 仍要能拿到正確的 min/max/step 做 clampBar。
let dragKey = null;
let dragDef = null;
let dragLayout = null;

/** 動物頁右側有預覽區塊，左側面板縮窄；其餘分類沿用滿版。 */
const panelWidth = () => (currentCategory === 'animal' ? ANIMAL_PANEL_W : PANEL_W);

function settingsInCategory(category) {
    return Object.entries(DEFAULT_FEATURE_SETTINGS).filter(([key, def]) => def.category === category && key !== 'resetTheme' && !def.hidden);
}

/** 動物頁某部位、某觸發方式的右側列表（不含總開關，它在左側選單）。 */
function animalEntries(type, mode) {
    const id = `animal${type}${mode}`;
    return [modeEnableKey(type, mode), ...['Interval', 'Cycles', 'Delay', 'Save1', 'Save2', 'Clear'].map(field => id + field)]
        .concat(mode === 'Btn' ? ['animalBtnPosition'] : [])
        .map(key => [key, DEFAULT_FEATURE_SETTINGS[key]]);
}

function computeSections(category) {
    if (category === 'animal') return ANIMAL_TYPES.map(type => animalEntries(type, animalMode));
    if (category === 'immersion') return IMMERSION_SECTIONS.map(keys => keys.map(key => [key, DEFAULT_FEATURE_SETTINGS[key]]));
    const sections = [];
    let current = [];
    for (const entry of settingsInCategory(category)) {
        if (entry[1].sectionBreakBefore && current.length) { sections.push(current); current = []; }
        current.push(entry);
    }
    if (current.length) sections.push(current);
    return sections.length ? sections : [[]];
}

const SECTION_LABELS = {
    ui: ['settings_tab_ui', 'settings_tab_ui_colors'],
    theme: ['settings_tab_theme_basic', 'settings_tab_theme_advanced', 'settings_tab_theme_saved'],
    immersion: ['settings_tab_immersion_expressions', 'settings_tab_immersion_chat', 'settings_tab_immersion_other'],
    animal: ['settings_tab_animal_ears', 'settings_tab_animal_tails', 'settings_tab_animal_wings'],   // 動物頁的部位分頁在左側
};

function visibleSettings() {
    if (PANEL_CATEGORIES.has(currentCategory)) {
        const sections = computeSections(currentCategory);
        return sections[Math.min(currentSection, sections.length - 1)] || [];
    }
    return pageSlice(currentCategory);
}

/** 按鈕位置是三個部位共用的設定：目前部位停用、或按鈕觸發沒開時一併反灰。 */
function isSettingDisabled(key, def) {
    if (key === 'animalBtnPosition') {
        const type = currentAnimalType();
        return !fSettings[`animal${type}`] || !fSettings[modeEnableKey(type, 'Btn')];
    }
    return !!def.disabled?.(fSettings);
}

function settingLayouts() {
    const entries = visibleSettings();
    if (currentCategory === 'hotfix') {
        // 第一列：一般熱修項（左勾選箱＋右標題，x=300）。BCX 這組沒有勾選箱，整組往右 HOTFIX_BCX_SHIFT、往下一列，
        // 讓它的標題與下方有勾選箱的項目文字對齊。
        const dx = HOTFIX_BCX_SHIFT;
        const positions = {
            hideArousalMeter: [300, Y_START, 700],
            bcxCurseHotfixCheck: [750 + dx, Y_START + Y_INC, 300],
            bcxCurseHotfix: [360 + dx, Y_START + 2 * Y_INC, 400],
            bcxCurseHotfixSub: [800 + dx, Y_START + 2 * Y_INC, 800],
            bcxSeeingWhitelist: [300, Y_START + 3 * Y_INC, 940],
        };
        return entries.map((entry, index) => {
            const [x, y, width] = positions[entry[0]] || [300, Y_START + (index + 3) * Y_INC, 1200];
            return { entry, x, y, width, controlX: SEL_OFFSET, controlW: SEL_WIDTH };
        });
    }
    if (currentCategory === 'misc') {
        // 群組以外的項目照原樣一列一項；群組那一列排在它們後面（第一個群組成員出現的位置）。
        const rest = entries.filter(([key]) => !ADDON_GROUP_KEYS.includes(key));
        const out = rest.map((entry, index) => ({ entry, x: 300, y: Y_START + index * Y_INC, width: 1200, controlX: SEL_OFFSET, controlW: SEL_WIDTH }));
        const groupY = Y_START + rest.length * Y_INC;
        for (const entry of entries) {
            const column = ADDON_GROUP_COLUMNS[entry[0]];
            if (column) out.push({ entry, x: column[0], y: groupY, width: column[1], controlX: SEL_OFFSET, controlW: SEL_WIDTH });
        }
        return out;
    }
    if (!PANEL_CATEGORIES.has(currentCategory)) {
        return entries.map((entry, index) => ({ entry, x: 300, y: Y_START + index * Y_INC, width: 1200, controlX: SEL_OFFSET, controlW: SEL_WIDTH }));
    }
    if (currentCategory === 'animal') return animalLayouts(entries);
    const splitKey = currentCategory === 'immersion'
        ? (currentSection === 1 ? 'antiGarble' : currentSection === 2 ? 'petsuitAnimation' : null) : null;
    const splitIndex = splitKey ? entries.findIndex(([key]) => key === splitKey) : -1;
    const splitColumns = splitIndex >= 0;
    // 預設每欄 7 條（PANEL_ROWS），超過換到下一欄；只有「簡易主題」頁特殊處理成 5 條
    const rows = currentCategory === 'theme' && currentSection === 0 ? 5 : PANEL_ROWS;
    const columns = splitColumns ? 2 : Math.max(1, Math.ceil(entries.length / rows));
    const columnW = (panelWidth() - SIDE_TAB_W) / columns;
    return entries.map((entry, index) => {
        const column = splitColumns ? (index >= splitIndex ? 1 : 0) : Math.floor(index / rows);
        const row = splitColumns ? (column ? index - splitIndex : index) : index % rows;
        const x = PANEL_X + SIDE_TAB_W + 15 + column * columnW;
        const width = columnW - 30;
        const totalControlW = columns === 1 ? SEL_WIDTH : Math.max(190, Math.min(320, width * 0.48));
        const trailing = entry[1].type === 'bar' ? BAR_VAL_W + SOUND_GAP : 0;
        const controlW = totalControlW - trailing;
        return { entry, x, y: PANEL_Y + 10 + row * Y_INC, width, controlX: x + width - totalControlW, controlW };
    });
}

// ───────────────────────────── 動物頁版面 ─────────────────────────────
// 上方列依序為：空白（左欄上方）／目前部位的啟用停用／三種觸發方式；左側一欄是部位。
const ANIMAL_BODY_X = PANEL_X + SIDE_TAB_W + 15;
const ANIMAL_BODY_W = ANIMAL_PANEL_W - SIDE_TAB_W - 30;
const ANIMAL_THIRD_W = (ANIMAL_BODY_W - 20) / 3;
const ANIMAL_HALF_W = (ANIMAL_BODY_W - 10) / 2;
const ANIMAL_TOP_W = (ANIMAL_PANEL_W - SIDE_TAB_W) / (ANIMAL_MODES.length + 1);
const animalRowY = row => PANEL_Y + PANEL_TAB_H + 10 + row * Y_INC;
const ANIMAL_MASTER_RECT = [PANEL_X + SIDE_TAB_W + 10, PANEL_Y + 7, ANIMAL_TOP_W - 20, PANEL_TAB_H - 12];
const animalModeRect = index => [PANEL_X + SIDE_TAB_W + (index + 1) * ANIMAL_TOP_W, PANEL_Y, ANIMAL_TOP_W, PANEL_TAB_H];
const ANIMAL_COPY_RECT = [ANIMAL_BODY_X, animalRowY(6), ANIMAL_HALF_W, ITEM_H];
const ANIMAL_BCAR_RECT = [ANIMAL_BODY_X + ANIMAL_HALF_W + 10, animalRowY(6), ANIMAL_HALF_W, ITEM_H];
const MODE_LABELS = { '': 'animal_menu_timer', Act: 'animal_menu_act', Btn: 'animal_menu_btn' };

/** 啟用開關與三個 bar 一列一項；按鈕觸發頁接著是按鈕位置；最後三個姿勢按鈕併成一列。 */
function animalLayouts(entries) {
    const actionRow = entries.some(([key]) => key === 'animalBtnPosition') ? 5 : 4;
    return entries.map((entry, index) => {
        if (entry[1].type === 'action') {
            return { entry, x: ANIMAL_BODY_X + (index - 4) * (ANIMAL_THIRD_W + 10), y: animalRowY(actionRow), width: ANIMAL_THIRD_W, controlX: 0, controlW: 0 };
        }
        const row = entry[0] === 'animalBtnPosition' ? 4 : index;
        const controlW = entry[1].type === 'select' ? 320 : 320 - BAR_VAL_W - SOUND_GAP;
        return { entry, x: ANIMAL_BODY_X, y: animalRowY(row), width: ANIMAL_BODY_W, controlX: ANIMAL_BODY_X + ANIMAL_BODY_W - 320, controlW };
    });
}

/** 停用時用灰字，底色同其他停用控制項。 */
function drawAnimalButton(rect, label, disabled) {
    const [x, y, w, h] = rect;
    DrawButton(x, y, w, h, '', disabled ? '#ebebe4' : 'White', '', '', disabled);
    DrawTextFit(label, x + w / 2, y + h / 2, w - 20, disabled ? 'Gray' : 'Black');
}

function drawAnimalMenu() {
    const type = currentAnimalType();
    const on = !!fSettings[`animal${type}`];
    centered(() => {
        const [mx, my, mw, mh] = ANIMAL_MASTER_RECT;
        DrawButton(mx, my, mw, mh, '', on ? '#5FBD7A' : 'White');
        DrawTextFit(T(on ? 'animal_master_on' : 'animal_master_off'), mx + mw / 2, my + mh / 2, mw - 20, 'Black');
        ANIMAL_MODES.forEach((mode, index) => {
            drawTab(animalModeRect(index), T(MODE_LABELS[mode]), mode === animalMode, on);
        });
        drawAnimalButton(ANIMAL_COPY_RECT, T('animal_copy'), !on);
        drawAnimalButton(ANIMAL_BCAR_RECT, T('animal_bcar'), !on);
    });
}

/** 回傳是否點到了動物頁自己的按鈕。 */
function clickAnimalMenu() {
    const type = currentAnimalType();
    if (MouseIn(...ANIMAL_MASTER_RECT)) {
        setFeature(`animal${type}`, !fSettings[`animal${type}`]);
        currentSetting = `animal${type}`;
        stopBarDrag();
        return true;
    }
    const index = ANIMAL_MODES.findIndex((_, i) => MouseIn(...animalModeRect(i)));
    if (index >= 0) {
        animalMode = ANIMAL_MODES[index];
        currentSetting = ''; actionDone.clear(); stopBarDrag();
        animalPreview?.rebuild();
        return true;
    }
    if (MouseIn(...ANIMAL_COPY_RECT)) { if (fSettings[`animal${type}`]) openAnimalCopy(); return true; }
    if (MouseIn(...ANIMAL_BCAR_RECT)) { if (fSettings[`animal${type}`]) applyBcar(); return true; }
    return false;
}

/** 詢問要把目前的設定套用到哪些觸發方式；來源那一項停用。 */
async function openAnimalCopy() {
    const type = currentAnimalType(), from = animalMode;
    const body = document.createElement('div');
    const title = document.createElement('div');
    title.textContent = T('animal_copy_prompt');
    body.appendChild(title);
    const boxes = ANIMAL_MODES.map(mode => {
        const label = document.createElement('label');
        label.style.cssText = 'display:flex;gap:10px;align-items:center;margin-top:12px';
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.disabled = mode === from;
        box.checked = mode !== from;
        if (box.disabled) label.style.opacity = '0.4';
        const text = document.createElement('span');
        text.textContent = T(MODE_LABELS[mode]);
        label.append(box, text);
        body.appendChild(label);
        return [mode, box];
    });
    const [action] = await openLocalAsync({ prompt: body, buttons: { cancel: T('wardrobe_cancel'), submit: T('wardrobe_ok') } });
    if (action !== 'submit') return;
    const targets = boxes.filter(([, box]) => box.checked && !box.disabled).map(([mode]) => mode);
    if (targets.length && updateSettings(buildCopyPatch(key => fSettings[key], type, from, targets))) animalNotice = 'animal_copy_done';
}

/** 只套用目前部位、目前觸發方式。 */
function applyBcar() {
    const getAsset = (slot, name) => (typeof AssetGet !== 'function' ? {} : AssetGet(Player.AssetFamily, slot, name));
    const patch = buildBcarPatch(globalThis.Player, currentAnimalType(), animalMode, getAsset);
    animalNotice = patch && updateSettings(patch) ? 'animal_bcar_done' : 'animal_bcar_none';
    currentSetting = '';
}

/** 雜項頁「查詢他人插件」標題文字的位置（群組那一列；沒有群組成員時回傳 null）。 */
function addonTitleRect() {
    if (currentCategory !== 'misc') return null;
    const group = settingLayouts().find(l => ADDON_GROUP_KEYS.includes(l.entry[0]));
    return group ? [300 + HOTFIX_BCX_SHIFT, group.y, ADDON_TITLE_W, ITEM_H] : null;
}

function homeItems() {
    return [...CATEGORIES.map(category => ({ type: 'category', category, label: T('cat_' + category) })),
        { type: 'domains', label: T('trusted_domains_title') }];
}

function homeRect(index) {
    return [HOME_COLUMNS[Math.floor(index / HOME_ITEMS_PER_COLUMN)], Y_START + (index % HOME_ITEMS_PER_COLUMN) * Y_INC, 400, ITEM_H];
}

/** 將某分類切成多頁：每頁最多 8 項，遇到 pageBreakBefore 強制換頁。 */
function computePages(category) {
    const pages = [];
    let cur = [];
    for (const entry of settingsInCategory(category)) {
        const [, def] = entry;
        if ((def.pageBreakBefore && cur.length) || cur.length >= SETTINGS_PER_PAGE) {
            pages.push(cur); cur = [];
        }
        cur.push(entry);
    }
    if (cur.length) pages.push(cur);
    return pages.length ? pages : [[]];
}

function pageCount(category) { return computePages(category).length; }
function pageSlice(category) {
    const pages = computePages(category);
    return pages[Math.min(currentPage, pages.length - 1)] || [];
}

/** select：顯示目前值對應的 optionLabel（無 optionLabels 時直接顯示值）。 */
function selDisplay(def, value) {
    const idx = def.options.indexOf(value);
    const lblKey = def.optionLabels?.[idx] ?? value;
    return T(lblKey);
}

/** 顏色設定：值壞掉時退回 schema 預設，不讓整個說明框畫不出來。 */
function uiColor(key) {
    const v = fSettings[key];
    if (typeof v === 'string' && /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/.test(v)) return v;
    return DEFAULT_FEATURE_SETTINGS[key]?.value ?? '#000000';
}

/**
 * WCE 風格的說明框（drawTooltip）。底色與文字色可由 UI 設置調整。
 *
 * 與 BC 主題的關係：染色引擎是靠比對顏色換色的（#ffff88 → element、
 * #000000 → text，見 features/theme.js 的 KNOWN 對照表與 DrawTextFit hook）。
 * 所以維持預設值時，開主題說明框仍會跟著染色，行為與以前一模一樣；
 * 一旦使用者挑了別的顏色，對照表就比不中，主題不再插手 —— 明講要什麼顏色就給什麼顏色。
 *
 * 邊框沿用文字色：底色被改深時，原本寫死的黑框會整個看不見。
 */
function drawTooltip(x, y, width, text) {
    const ctx = window.MainCanvas?.getContext('2d');
    if (!ctx) return;
    const bg = uiColor('tooltipBgColor');
    const fg = uiColor('tooltipTextColor');
    const bak = ctx.textAlign;
    ctx.textAlign = 'left';
    DrawRect(x, y, width, 65, bg);
    DrawEmptyRect(x, y, width, 65, fg, 2);
    DrawTextFit(text, x + 3, y + 33, width - 6, fg);
    ctx.textAlign = bak;
}

/**
 * 懸停反亮：設定列與上方分頁共用這一個函式，兩邊的反亮永遠一致。
 * 用 BC 原生的 'Cyan' 半透明疊色（底色維持 'White'）——染色引擎的對照表本來就把
 * #ffffff → element、#00ffff → elementHover，所以主題開啟時會自動換成主題的色，
 * 不需要 LCE 自己維護另一組懸停色。千萬別在這裡寫死自己的淡藍色碼，
 * 對照表比不中，主題就不會插手，分頁與設定列的反亮就會不一致。
 */
function drawHoverOverlay(x, y, w, h) {
    const ctx = window.MainCanvas?.getContext('2d');
    if (!ctx) return;
    const alpha = ctx.globalAlpha;
    try {
        ctx.globalAlpha = 0.14;
        DrawRect(x, y, w, h, 'Cyan');
    } finally { ctx.globalAlpha = alpha; }
}

/** 單一分頁格：作用中整格底色亮起；enabled=false 時改用停用配色。 */
function drawTab([x, y, w, h], label, active, enabled = true) {
    const accent = fSettings.themeEnabled ? '%accent' : '#8ab4f8';
    DrawRect(x + 2, y + 2, w - 4, h - 2, !active ? 'White' : enabled ? accent : '#ebebe4');
    if (!active && MouseIn(x, y, w, h)) drawHoverOverlay(x + 2, y + 2, w - 4, h - 2);
    DrawTextFit(label, x + w / 2, y + h / 2, w - 24, enabled ? 'Black' : 'Gray');
}

/** 左側分頁格；動物頁最上面讓給啟用／停用那一格。 */
function sideTabRect(index) {
    const lead = currentCategory === 'animal' ? 1 : 0;
    return [PANEL_X, PANEL_Y + (index + lead) * PANEL_TAB_H, SIDE_TAB_W, PANEL_TAB_H];
}

/**
 * 面板外框 + 左側分頁欄。
 * 位置與尺寸全來自 layout.js，跟容量 / 域名面板共用同一個外框。
 */
function drawPanelFrame(sectionCount) {
    const labels = SECTION_LABELS[currentCategory];
    const panelW = panelWidth();
    DrawEmptyRect(PANEL_X, PANEL_Y, panelW, PANEL_H, 'Black', 3);
    centered(() => {
        for (let index = 0; index < sectionCount; index++) {
            drawTab(sideTabRect(index), T(labels[index]), currentSection === index);
        }
    });
    DrawRect(PANEL_X + SIDE_TAB_W, PANEL_Y, 2, PANEL_H, 'Black');
    if (currentCategory === 'animal') DrawRect(PANEL_X, PANEL_Y + PANEL_TAB_H, panelW, 2, 'Black');
}

// ───────────────────────────── 動物頁：擺動預覽區塊 ─────────────────────────────
// 區塊 X1480 Y180 W320 H650：人物 600 高，底下 50 放測試鈕；前往衣櫃在區塊外右下角。

const ANIMAL_BTN_Y = PANEL_Y + ANIMAL_CHAR_H;
const ANIMAL_BTN_PAD = 4;
const ANIMAL_BTN_W = ANIMAL_SIDE_W - ANIMAL_BTN_PAD * 2;
const ANIMAL_BTN_RECTS = {
    test: [ANIMAL_SIDE_X + ANIMAL_BTN_PAD, ANIMAL_BTN_Y + ANIMAL_BTN_PAD, ANIMAL_BTN_W, ANIMAL_BTN_H - ANIMAL_BTN_PAD * 2],
    wardrobe: [1815, 740, 90, 90],
};

// 分頁順序 = ANIMAL_TYPES 順序（SECTION_LABELS.animal 照同一順序排列）
const currentAnimalType = () => ANIMAL_TYPES[currentSection] ?? ANIMAL_TYPES[0];

// 測試鈕右側的「i」：無法測試時點它，下方說明框顯示原因
const ANIMAL_INFO_SIZE = 34;
const ANIMAL_INFO_RECT = [
    ANIMAL_BTN_RECTS.test[0] + ANIMAL_BTN_W - ANIMAL_INFO_SIZE - 4,
    ANIMAL_BTN_RECTS.test[1] + (ANIMAL_BTN_RECTS.test[3] - ANIMAL_INFO_SIZE) / 2,
    ANIMAL_INFO_SIZE, ANIMAL_INFO_SIZE,
];
let animalHintOpen = false;

let animalPreview = null;
let animalPreviewLive = false;      // 目前這次進入動物頁是否已建立預覽角色
let returnToAnimalSection = null;   // 從衣櫃回來時，load() 據此回到動物頁原分頁

function disposeAnimalPreview() {
    animalPreview?.clear();
    animalPreviewLive = false;
}

/** 動物頁預覽的生命週期：進入時依本人外觀建立副本，離開（回首頁 / 其他分類）時停止。 */
function syncAnimalPreview() {
    if (currentCategory !== 'animal') {
        if (animalPreviewLive) disposeAnimalPreview();
        return;
    }
    if (animalPreviewLive) return;
    animalPreviewLive = true;   // 先標記，建立失敗也不要每幀重試
    try {
        animalPreview ??= createAnimalPreview();
        animalPreview.rebuild();
    } catch (e) { console.warn('🐈‍⬛ [LCE] 動物預覽建立失敗:', e); }
}

const canTestAnimal = () => !!animalPreview?.hasAnimation(currentAnimalType(), animalMode);

function drawAnimalSide() {
    DrawEmptyRect(ANIMAL_SIDE_X, PANEL_Y, ANIMAL_SIDE_W, PANEL_H, 'Black', 3);
    DrawRect(ANIMAL_SIDE_X, ANIMAL_BTN_Y, ANIMAL_SIDE_W, 2, 'Black');
    const charW = 500 * ANIMAL_CHAR_ZOOM;
    try { animalPreview?.draw(ANIMAL_SIDE_X + (ANIMAL_SIDE_W - charW) / 2, PANEL_Y, ANIMAL_CHAR_ZOOM); }
    catch (e) { console.warn('🐈‍⬛ [LCE] 動物預覽繪製失敗:', e); animalPreview?.clear(); }
    const hasAnimation = canTestAnimal();
    if (hasAnimation) animalHintOpen = false;   // 已可測試（例如剛存好姿勢）：說明自動收起
    centered(() => {
        DrawButton(...ANIMAL_BTN_RECTS.test, T('animal_preview_test'), hasAnimation ? 'White' : '#ebebe4', '', '', !hasAnimation);
        if (!hasAnimation) DrawButton(...ANIMAL_INFO_RECT, 'i', 'White');
        DrawButton(...ANIMAL_BTN_RECTS.wardrobe, '', 'White', 'Icons/Dress.png', T('animal_preview_wardrobe'));
    });
}

function startAnimalTest() {
    if (!animalPreview) return;
    animalPreview.rebuild();   // 以本人最新外觀為底，連按也會從頭重播
    animalPreview.play(currentAnimalType(), animalMode);
}

/**
 * 前往 BC 原生衣櫃（編輯本人外觀），結束後回到 LCE 動物頁原分頁。
 * 返回流程與 Responsive 的 editAppearanceState 相同：先還原原畫面、再重開擴充設定頁。
 * 確認（accepted）後同步外觀給伺服器，之後回來按「儲存姿勢」才會抓到新的耳朵 / 尾巴。
 */
async function openWardrobe() {
    if (typeof CharacterAppearanceLoadCharacter !== 'function' || !window.Player) return;
    const screen = typeof CommonGetScreen === 'function' ? CommonGetScreen() : [CurrentModule, CurrentScreen];
    const informationReturnScreen = typeof InformationSheetReturnScreen !== 'undefined' && InformationSheetReturnScreen
        ? [...InformationSheetReturnScreen] : undefined;
    saveFeatureSettings();
    closeSettingDropdown();
    stopBarDrag();
    disposeAnimalPreview();
    returnToAnimalSection = currentSection;
    const back = async (accepted) => {
        if (accepted) {
            try {
                if (typeof ServerPlayerAppearanceSync === 'function') ServerPlayerAppearanceSync();
                if (typeof ChatRoomData !== 'undefined' && ChatRoomData && typeof ChatRoomCharacterUpdate === 'function') ChatRoomCharacterUpdate(Player);
            } catch (e) { console.warn('🐈‍⬛ [LCE] 衣櫃外觀同步失敗:', e); }
        }
        await CommonSetScreen(...screen);
        await PreferenceSubscreenExtensionsOpen?.('LCE', informationReturnScreen);
        // 重開設定頁的過程可能經過 InformationSheet，補回原本的返回目標
        if (informationReturnScreen) InformationSheetReturnScreen = [...informationReturnScreen];
    };
    try {
        await CharacterAppearanceLoadCharacter(Player, back);
    } catch (e) {
        console.warn('🐈‍⬛ [LCE] 開啟衣櫃失敗:', e);
        returnToAnimalSection = null;
    }
}

// ───────────────────────────── BC 偏好子畫面回呼 ─────────────────────────────

function load() {
    closeSettingDropdown();
    currentCategory = null;
    currentPage = 0;
    currentSection = 0;
    currentSetting = '';
    animalNotice = '';
    actionDone.clear();
    stopBarDrag();
    animalPreviewLive = false;
    if (returnToAnimalSection === null) animalMode = '';
    animalHintOpen = false;
    if (returnToAnimalSection !== null) {   // 從衣櫃回來：直接回到動物頁
        currentCategory = 'animal';
        currentSection = returnToAnimalSection;
        returnToAnimalSection = null;
    }
}

function exit() {
    closeSettingDropdown();
    closeStorageManager();
    closeTrustedDomainManager();
    saveFeatureSettings();
    stopBarDrag();
    disposeAnimalPreview();
    returnToAnimalSection = null;
    if (typeof PreferenceSubscreenExtensionsClear === 'function') PreferenceSubscreenExtensionsClear();
}

function run() {
    const ctx = window.MainCanvas?.getContext('2d');
    if (!ctx) return;
    ctx.textAlign = 'left';

    // 拖曳中：每幀依最新滑鼠位置更新值（放開滑鼠由全域 mouseup 監聽器處理，見 installSettingsPage）。
    if (dragKey) applyDraggedBarValue();

    const panelTitle = currentCategory ? T('cat_' + currentCategory) : isStorageManagerOpen() ? T('storage_title') : isTrustedDomainManagerOpen() ? T('trusted_domains_title') : null;
    const title = panelTitle ? `${T('lce_settings_title')} — ${panelTitle}` : T('lce_settings_title');
    DrawText(title, 300, 125, 'Black', 'Gray');
    DrawButton(...HEADER_RECTS.exit, '', 'White', 'Icons/Exit.png');
    if (PANEL_CATEGORIES.has(currentCategory)) {
        DrawButton(...resetRect(), '', 'White', 'Icons/Reset.png', T(currentCategory === 'theme' ? 's_resetTheme' : `settings_reset_${currentCategory}`));
    }
    DrawButton(...HEADER_RECTS.language, '', 'White');
    ctx.save();
    ctx.font = '48px "Twemoji Country Flags", "Segoe UI Emoji", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = fSettings.themeEnabled ? uiColor('themeTextColor') : 'Black';
    const flags = window.Liko?.__Sys_Flags__;
    const country = flags?.forLanguage(currentGameLanguage());
    if (!country || !flags.draw(ctx, country, HEADER_RECTS.language[0] + 13, HEADER_RECTS.language[1] + 21, 64, 48)) {
        ctx.fillText(langFlag(currentGameLanguage()), HEADER_RECTS.language[0] + 45, HEADER_RECTS.language[1] + 45);
    }
    ctx.restore();
    if (isStorageManagerOpen()) positionStorageManager();
    if (isTrustedDomainManagerOpen()) positionTrustedDomainManager();

    syncAnimalPreview();

    if (!currentCategory) {
        homeItems().forEach((item, index) => {
            const [x, y, width, height] = homeRect(index);
            DrawButton(x, y, width, height, '', 'White');
            DrawTextFit(item.label, x + 10, y + height / 2, width - 20, 'Black');
        });
        ctx.textAlign = 'center';
        return;
    }

    if (PANEL_CATEGORIES.has(currentCategory)) {
        drawPanelFrame(computeSections(currentCategory).length);
        if (currentCategory === 'animal') { drawAnimalMenu(); drawAnimalSide(); }
    } else {
        DrawText(T('lce_click_hint'), 300, 190, 'Gray', 'Silver');
    }

    if (currentCategory === 'hotfix') {
        // 跟隱藏興奮條那列一樣：純文字、懸停有底色、點下去變紅並在下方顯示說明（不畫按鈕外框）
        const [tx, ty, tw, th] = HOTFIX_TITLE_RECT;
        if (MouseIn(tx, ty, tw, th)) drawHoverOverlay(tx - 4, ty - 2, tw + 8, th + 4);
        DrawTextFit(T('hf_title'), tx, ty + th / 2, tw, currentSetting === 'bcxCurseTitle' ? 'Red' : 'Black', 'Gray');
    }

    const addonTitle = addonTitleRect();
    if (addonTitle) {
        // 純文字、懸停有底色、點下去變紅並在下方顯示說明（不畫按鈕外框）
        const [tx, ty, tw, th] = addonTitle;
        if (MouseIn(tx, ty, tw, th)) drawHoverOverlay(tx - 4, ty - 2, tw + 8, th + 4);
        DrawTextFit(T('s_addonQueryTitle'), tx, ty + th / 2, tw, currentSetting === ADDON_TITLE_KEY ? 'Red' : 'Black', 'Gray');
    }

    for (const layout of settingLayouts()) {
        const [key, def] = layout.entry;
        const { x, y, width, controlX } = layout;
        const disabled = isSettingDisabled(key, def);
        const hovered = !disabled && MouseIn(x, y, width, ITEM_H);
        if (hovered) drawHoverOverlay(x - 4, y - 2, width + 8, ITEM_H + 4);
        const highlight = currentCategory === 'animal' && disabled ? 'Gray' : currentSetting === key ? 'Red' : 'Black';

        if (key === 'themeSlot') {
            DrawTextFit(T(def.label), x + 70, y + ITEM_H / 2, Math.max(80, controlX - x - 85), highlight, 'Gray');
            for (const { value, rect: [left, top, optionW] } of slotOptions(layout, def.options)) {
                DrawButton(left + 6, top + 12, 40, 40, '', disabled ? '#ebebe4' : 'White', '', '', disabled);
                if (fSettings[key] === value) {
                    DrawRect(left + 16, top + 22, 20, 20, fSettings.themeEnabled ? '%accent' : '#7214ff');
                }
                centered(() => DrawTextFit(value, left + 46 + (optionW - 52) / 2, top + ITEM_H / 2, optionW - 52, disabled ? 'Gray' : highlight));
            }
        } else if (def.type === 'checkbox') {
            DrawCheckbox(x, y, ITEM_H, ITEM_H, '', !!fSettings[key], disabled, highlight);
            DrawTextFit(T(def.label), x + ITEM_H + 10, y + ITEM_H / 2, width - ITEM_H - 20, highlight, 'Gray');
        } else if (def.withToggle) {
            // 左側勾選箱 + 右側控制項（關閉時右側停用）
            const enabled = !!fSettings[`${key}Enabled`];
            DrawCheckbox(x, y, ITEM_H, ITEM_H, '', enabled, disabled, highlight);
            DrawTextFit(T(def.label), x + ITEM_H + 10, y + ITEM_H / 2, Math.max(80, controlX - x - ITEM_H - 25), highlight, 'Gray');
            const ctrlDisabled = disabled || !enabled;
            if (def.type === 'select') {
                drawSelectControl(key, def, layout, ctrlDisabled);
            } else if (def.type === 'bar') {
                drawBarControl(key, def, layout, ctrlDisabled);
            } else { // input
                drawInputControl(key, def, layout, ctrlDisabled);
            }
            if (def.withSound) drawSoundToggle(key, layout, ctrlDisabled);
            if ((key === 'friendOnlineNotify' || key === 'friendOfflineNotify') && !ctrlDisabled && (fSettings[key] === 'message' || fSettings[key] === 'both')) drawNotifyDuration(key, y);
        } else if (def.type === 'select') {
            DrawTextFit(T(def.label), x + 70, y + ITEM_H / 2, Math.max(80, controlX - x - 85), highlight, 'Gray');
            drawSelectControl(key, def, layout, disabled);
        } else if (def.type === 'bar') {
            DrawTextFit(T(def.label), x + 70, y + ITEM_H / 2, Math.max(80, controlX - x - 85), highlight, 'Gray');
            drawBarControl(key, def, layout, disabled);
        } else if (def.type === 'input') {
            DrawTextFit(T(def.label), x + 70, y + ITEM_H / 2, Math.max(80, controlX - x - 85), highlight, 'Gray');
            drawInputControl(key, def, layout, disabled);
        } else if (def.type === 'action' && currentCategory === 'animal') {
            centered(() => drawAnimalButton([x, y, width, ITEM_H], T(actionDone.has(key) ? def.actionDoneLabel : def.label), disabled));
        } else if (def.type === 'action') {
            const caption = actionDone.has(key) ? T(def.actionDoneLabel) : T(def.label);
            centered(() => DrawButton(x, y, Math.min(ACTION_W, width), ITEM_H, caption, disabled ? '#ebebe4' : 'White', '', '', disabled));
        }
    }

    // 描述說明框。左緣從 300 移到 200、寬度補回 100 讓右緣仍停在 1900 ——
    // 說明文字是靠 DrawTextFit 縮字來塞進框裡的，框愈窄字就被壓得愈小愈難讀。
    if (currentCategory === 'hotfix' && currentSetting === 'bcxCurseTitle') {
        drawTooltip(TOOLTIP_X, TOOLTIP_Y, TOOLTIP_W, T('hf_description'));
    } else if (currentCategory === 'misc' && currentSetting === ADDON_TITLE_KEY) {
        drawTooltip(TOOLTIP_X, TOOLTIP_Y, TOOLTIP_W, T('sd_addonQueryTitle'));
    } else if (currentCategory === 'animal' && (animalHintOpen || animalNotice)) {
        drawTooltip(TOOLTIP_X, TOOLTIP_Y, TOOLTIP_W, T(animalHintOpen ? 'animal_preview_none' : animalNotice));
    } else if (currentSetting && DEFAULT_FEATURE_SETTINGS[currentSetting]) {
        drawTooltip(TOOLTIP_X, TOOLTIP_Y, TOOLTIP_W, T(DEFAULT_FEATURE_SETTINGS[currentSetting].desc));
    }

    if (!PANEL_CATEGORIES.has(currentCategory) && pageCount(currentCategory) > 1) {
        DrawText(`${currentPage + 1} / ${pageCount(currentCategory)}`, 1700, 230, 'Black', 'Gray');
        DrawButton(1815, 180, 90, 90, '', 'White', 'Icons/Next.png');
    }
    ctx.textAlign = 'center';
}

function click() {
    if (isCurseDialogOpen() || isLocalModalOpen()) return;
    if (currentCategory === 'hotfix' && MouseIn(...HOTFIX_TITLE_RECT)) { currentSetting = 'bcxCurseTitle'; return; }
    { const rect = addonTitleRect(); if (rect && MouseIn(...rect)) { currentSetting = ADDON_TITLE_KEY; return; } }
    closeSettingDropdown();
    animalHintOpen = false;   // 任何其他點擊都收起「i」的說明
    animalNotice = '';
    if (MouseIn(...HEADER_RECTS.exit)) {
        if (isStorageManagerOpen()) { closeStorageManager(); }
        else if (isTrustedDomainManagerOpen()) { closeTrustedDomainManager(); }
        else if (currentCategory === null) { exit(); }
        else { currentCategory = null; currentSetting = ''; }
        return;
    }

    if (MouseIn(...HEADER_RECTS.language)) {
        const [x, y, width, height] = HEADER_RECTS.language;
        openLanguageDropdown({ right: x + width, y: y + height, width: 320 });
        return;
    }
    // 容量 / 域名面板是 DOM，蓋在畫布上；面板開著時畫布上其餘區域不處理點擊，
    // 避免點到面板外緣縫隙時還去觸發底下的首頁項目。
    if (isStorageManagerOpen() || isTrustedDomainManagerOpen()) return;
    if (PANEL_CATEGORIES.has(currentCategory) && MouseIn(...resetRect())) {
        if (currentCategory !== 'theme') {
            const defaults = defaultValues();
            const patch = {};
            for (const [key, def] of settingsInCategory(currentCategory)) {
                if (def.type === 'action') continue;
                patch[key] = defaults[key];
                if (def.withToggle) patch[`${key}Enabled`] = defaults[`${key}Enabled`];
                if (def.withSound) patch[`${key}Sound`] = defaults[`${key}Sound`];
            }
            updateSettings(patch);
        } else {
            runSettingAction('resetTheme');
        }
        return;
    }

    if (currentCategory === null) {
        const items = homeItems();
        for (let index = 0; index < items.length; index++) {
            if (!MouseIn(...homeRect(index))) continue;
            const item = items[index];
            if (item.type === 'domains') openTrustedDomainManager();
            else if (item.category === 'storage') openStorageManager();
            else { currentCategory = item.category; currentPage = 0; currentSection = 0; currentSetting = ''; }
            return;
        }
        return;
    }

    if (currentCategory === 'animal') {
        if (!canTestAnimal() && MouseIn(...ANIMAL_INFO_RECT)) { animalHintOpen = true; currentSetting = ''; return; }
        if (MouseIn(...ANIMAL_BTN_RECTS.test)) { startAnimalTest(); return; }
        if (MouseIn(...ANIMAL_BTN_RECTS.wardrobe)) { openWardrobe(); return; }
        if (clickAnimalMenu()) return;
    }

    if (PANEL_CATEGORIES.has(currentCategory)) {
        const sections = computeSections(currentCategory);
        for (let index = 0; index < sections.length; index++) {
            if (!MouseIn(...sideTabRect(index))) continue;
            if (currentSection !== index && currentCategory === 'animal') animalPreview?.rebuild();   // 換分頁：清掉上一個部位的播放
            currentSection = index; currentSetting = ''; actionDone.clear(); stopBarDrag(); return;
        }
    }

    if (!PANEL_CATEGORIES.has(currentCategory) && MouseIn(1815, 180, 90, 90) && pageCount(currentCategory) > 1) {
        currentPage = (currentPage + 1) % pageCount(currentCategory);
        return;
    }

    for (const layout of settingLayouts()) {
        const [key, def] = layout.entry;
        const { x, y, width } = layout;
        const disabled = isSettingDisabled(key, def);

        if (key === 'themeSlot') {
            if (!disabled) for (const { value, rect } of slotOptions(layout, def.options)) {
                if (MouseIn(...rect)) setFeature(key, value);
            }
        } else if (def.type === 'checkbox') {
            if (MouseIn(x, y, ITEM_H, ITEM_H) && !disabled) { setFeature(key, !fSettings[key]); }
        } else if (def.withToggle) {
            const enabled = !!fSettings[`${key}Enabled`];
            if (MouseIn(x, y, ITEM_H, ITEM_H) && !disabled) {
                setFeature(`${key}Enabled`, !enabled);
            } else if (enabled && !disabled) {
                const durationKey = key === 'friendOnlineNotify' ? 'friendOnlineNotifyDuration' : key === 'friendOfflineNotify' ? 'friendOfflineNotifyDuration' : null;
                if (durationKey && (fSettings[key] === 'message' || fSettings[key] === 'both') && MouseIn(NOTIFY_DURATION_X, layout.y, NOTIFY_DURATION_W, ITEM_H)) { editNotifyDuration(key, layout.y);
                } else if (def.withSound && MouseIn(...soundRect(layout))) {
                    setFeature(`${key}Sound`, !fSettings[`${key}Sound`]);
                } else {
                    adjustControl(key, def, layout);
                }
            }
        } else if (def.type === 'select' && !disabled) {
            adjustControl(key, def, layout);
        } else if (def.type === 'bar' && !disabled) {
            handleBarClick(key, def, layout);
        } else if (def.type === 'input' && !disabled) {
            handleInputClick(key, def, layout);
        } else if (def.type === 'action' && !disabled) {
            if (MouseIn(x, y, Math.min(ACTION_W, width), ITEM_H)) { if (runSettingAction(key)) actionDone.add(key); }
        }

        if (MouseIn(x, y, width, ITEM_H)) currentSetting = key;
    }

}

function adjustControl(key, def, layout) {
    if (def.type === 'select') {
        if (def.dropdown) {
            if (MouseIn(layout.controlX, layout.y, layout.controlW, ITEM_H)) openSettingDropdown(key, def, layout);
            return;
        }
        const seg = layout.controlW / 2;
        const idx = def.options.indexOf(fSettings[key]);
        const len = def.options.length;
        if (MouseIn(layout.controlX + seg, layout.y, seg, ITEM_H)) { setFeature(key, def.options[(idx + 1 + len) % len]); }
        else if (MouseIn(layout.controlX, layout.y, seg, ITEM_H)) { setFeature(key, def.options[(idx - 1 + len) % len]); }
    } else if (def.type === 'bar') {
        handleBarClick(key, def, layout);
    } else if (def.type === 'input') {
        handleInputClick(key, def, layout);
    }
}

function drawSelectControl(key, def, { controlX, controlW, y }, disabled) {
    centered(() => {
        if (def.dropdown) {
            DrawButton(controlX, y, controlW, ITEM_H, `${selDisplay(def, fSettings[key])} ▾`, disabled ? '#ebebe4' : 'White', '', '', disabled);
            return;
        }
        const idx = def.options.indexOf(fSettings[key]), len = def.options.length;
        DrawBackNextButton(controlX, y, controlW, ITEM_H, selDisplay(def, fSettings[key]), disabled ? '#ebebe4' : 'White', '',
            () => selDisplay(def, def.options[(idx - 1 + len) % len]),
            () => selDisplay(def, def.options[(idx + 1 + len) % len]), disabled);
    });
}

/**
 * 以置中文字繪製。run() 為了畫左側標籤把 textAlign 設成 left，
 * 但 DrawButton 是把文字畫在 Left+Width/2，left 對齊會讓文字偏右，故按鈕文字要暫時切回 center。
 */
function centered(fn) {
    const ctx = window.MainCanvas?.getContext('2d');
    const bak = ctx?.textAlign;
    if (ctx) ctx.textAlign = 'center';
    try { fn(); } finally { if (ctx) ctx.textAlign = bak; }
}

/** 音效開關的座標（接在右側控制項之後）。 */
const soundRect = ({ controlX, controlW, y }) => [controlX + controlW + SOUND_GAP, y, SOUND_W, ITEM_H];
function durationKeyForNotify(key) {
    return key === 'friendOnlineNotify' ? 'friendOnlineNotifyDuration' : 'friendOfflineNotifyDuration';
}
function removeNotifyDurationInput(save = true) {
    if (!notifyDurationInput) return;
    if (save && notifyDurationInputKey) commitNotifyDurationInput();
    notifyDurationInput.remove();
    notifyDurationInput = null;
    notifyDurationInputKey = null;
}
function positionNotifyDurationInput() {
    if (!notifyDurationInput) return;
    const canvas = window.MainCanvas;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const sx = rect.width / (canvas.width || 2000);
    const sy = rect.height / (canvas.height || 1000);
    const y = notifyDurationInput.dataset.y ? Number(notifyDurationInput.dataset.y) : 0;
    Object.assign(notifyDurationInput.style, {
        left: `${rect.left + NOTIFY_DURATION_X * sx}px`,
        top: `${rect.top + y * sy}px`,
        width: `${NOTIFY_DURATION_W * sx}px`,
        height: `${ITEM_H * sy}px`,
        fontSize: `${Math.max(12, 22 * sy)}px`,
    });
}
function commitNotifyDurationInput() {
    if (!notifyDurationInput || !notifyDurationInputKey) return;
    const raw = String(notifyDurationInput.value ?? '').trim();
    if (!/^\d{1,3}$/.test(raw)) {
        notifyDurationInput.value = String(Math.max(0, Math.min(999, Number(fSettings[notifyDurationInputKey]) || 5)));
        return;
    }
    const n = Math.max(0, Math.min(999, Number(raw)));
    setFeature(notifyDurationInputKey, String(n));
    notifyDurationInput.value = String(n);
}
function editNotifyDuration(key, y) {
    const dk = durationKeyForNotify(key);
    if (notifyDurationInput && notifyDurationInputKey === dk) {
        notifyDurationInput.focus();
        notifyDurationInput.select();
        return;
    }
    removeNotifyDurationInput();
    const input = document.createElement('input');
    input.type = 'text';
    input.inputMode = 'numeric';
    input.maxLength = 3;
    input.value = String(Math.max(0, Math.min(999, Number(fSettings[dk]) || 5)));
    input.dataset.y = String(y);
    input.setAttribute('aria-label', T('s_friendNotifyDuration'));
    Object.assign(input.style, {
        position: 'fixed', zIndex: '10001', boxSizing: 'border-box',
        textAlign: 'center', border: '2px solid #7214ff', borderRadius: '4px',
        background: '#fff', color: '#000', padding: '2px 4px', outline: 'none',
        fontFamily: 'Arial, sans-serif', fontWeight: '700',
    });
    input.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); commitNotifyDurationInput(); input.blur(); }
        else if (e.key === 'Escape') { e.preventDefault(); removeNotifyDurationInput(false); }
        else if (!/[0-9]/.test(e.key) && !['Backspace','Delete','ArrowLeft','ArrowRight','Tab'].includes(e.key) && !(e.ctrlKey || e.metaKey)) e.preventDefault();
    });
    input.addEventListener('input', () => {
        const clean = input.value.replace(/\D/g, '').slice(0, 3);
        input.value = clean;
    });
    input.addEventListener('blur', () => { commitNotifyDurationInput(); setTimeout(() => removeNotifyDurationInput(false), 0); });
    document.body.appendChild(input);
    notifyDurationInput = input;
    notifyDurationInputKey = dk;
    positionNotifyDurationInput();
    input.focus();
    input.select();
}
function drawNotifyDuration(key, y) {
    const dk = durationKeyForNotify(key);
    const v = Math.max(0, Math.min(999, Number(fSettings[dk]) || 0));
    if (!notifyDurationInput || notifyDurationInputKey !== dk) {
        DrawButton(NOTIFY_DURATION_X, y, NOTIFY_DURATION_W, ITEM_H, String(v), 'White');
    } else {
        notifyDurationInput.dataset.y = String(y);
        positionNotifyDurationInput();
    }
    DrawText(T('unit_seconds'), NOTIFY_DURATION_UNIT_X, y + 33, 'Black', 'Gray');
}

/** 音效開關：Icons/Audio2=有聲、Icons/Audio0=靜音。 */
function drawSoundToggle(key, layout, disabled) {
    const on = !!fSettings[`${key}Sound`];
    DrawButton(...soundRect(layout), '', disabled ? '#ebebe4' : 'White',
        on ? 'Icons/Audio2.png' : 'Icons/Audio0.png',
        T(on ? 'sound_on' : 'sound_off'), disabled);
}

/**
 * 繪製 bar 控制項：軌道 + 已填滿的部分 + 拉桿，右側附目前數值。
 * 顏色刻意沿用染色引擎已經涵蓋的幾種（White / Black / #3575b5 = themeEquipped），
 * 主題開啟時會跟著變，不必在這裡自己查主題色。
 */
function drawBarControl(key, def, layout, disabled) {
    const { controlX, controlW, y } = layout;
    const v = clampBar(def, fSettings[key]);
    const ratio = (v - def.min) / (def.max - def.min);
    const top = y + BAR_TOP;

    DrawRect(controlX, top, controlW, BAR_H, disabled ? '#ebebe4' : 'White');
    if (ratio > 0) DrawRect(controlX, top, controlW * ratio, BAR_H, disabled ? '#c8c8c0' : '#3575b5');
    DrawEmptyRect(controlX, top, controlW, BAR_H, 'Black', 2);

    // 拉桿：夾在軌道內，兩端才不會畫到軌道外面。拖曳中加寬、換色，給個明確的「抓住了」回饋。
    const dragging = !disabled && key === dragKey;
    const handleW = dragging ? 16 : 12;
    const hx = controlX + Math.max(6, Math.min(controlW - 6, controlW * ratio));
    DrawRect(hx - handleW / 2, y + 10, handleW, 44, disabled ? '#c8c8c0' : (dragging ? '#3575b5' : 'Black'));

    centered(() => DrawTextFit(String(v), controlX + controlW + SOUND_GAP + BAR_VAL_W / 2, y + 33,
        BAR_VAL_W, disabled ? 'Gray' : 'Black'));
}

/** 依目前 SEL_OFFSET~SEL_OFFSET+SEL_WIDTH 內的滑鼠位置算出 bar 的值（不檢查是否在列內）。 */
function barValueFromMouseX(def, layout) {
    const ratio = (MouseX - layout.controlX) / layout.controlW;
    return clampBar(def, def.min + ratio * (def.max - def.min));
}

/** 點擊 bar：點到哪就跳到哪一格（依 step 對齊）。整列 64 高都算，不必精準點在軌道上。 */
function handleBarClick(key, def, layout) {
    if (!MouseIn(layout.controlX, layout.y, layout.controlW, ITEM_H)) return;
    const next = barValueFromMouseX(def, layout);
    if (next !== fSettings[key]) { setFeature(key, next); }
}

/**
 * 開始拖曳：滑鼠在某個 bar 的軌道列（SEL_OFFSET~+SEL_WIDTH、整列 64 高）按下時呼叫。
 * 立刻套用一次目前位置的值，讓「按下不放直接拖」跟「點一下」手感一致，
 * 之後每幀（見 run() 開頭）依最新滑鼠位置持續更新，直到放開滑鼠。
 */
function startBarDrag(key, def, layout) {
    dragKey = key;
    dragDef = def;
    dragLayout = layout;
    applyDraggedBarValue();
}

/** 拖曳中依目前滑鼠位置更新值；放開滑鼠、或滑鼠已離開頁面座標系（拖到畫面外）時仍持續依最後位置夾住。 */
function applyDraggedBarValue() {
    if (!dragKey || !dragDef || typeof MouseX !== 'number') return;
    const next = barValueFromMouseX(dragDef, dragLayout);
    if (next !== fSettings[dragKey]) { setFeature(dragKey, next, { persist: false }); }
}

function stopBarDrag() {
    if (dragKey) saveFeatureSettings();
    dragKey = null;
    dragDef = null;
    dragLayout = null;
}

/** 這個 bar 目前是否可操作（未停用、withToggle 時左側勾選箱已開）。 */
function isBarDraggable(key, def) {
    if (def.type !== 'bar') return false;
    if (def.disabled?.(fSettings)) return false;
    if (def.withToggle) return !!fSettings[`${key}Enabled`];
    return true;
}

/**
 * 全域 mousedown：只在 LCE 設定頁「已進入某分類」時作用（currentCategory 非 null，
 * 跟 keyHandler 的 Escape 判斷同一招）。命中某個可操作 bar 的整列範圍就開始拖曳。
 * 用 capture 掛在 window 上，不 stopPropagation / preventDefault —— 讓 BC 原生的
 * click() 照樣在放開滑鼠時觸發，兩邊算出來的值本來就該一致，不需要互相攔截。
 */
function onGlobalMouseDown() {
    if (isCurseDialogOpen() || isLocalModalOpen()) return;
    if (currentCategory === null) return;
    for (const layout of settingLayouts()) {
        const [key, def] = layout.entry;
        if (isBarDraggable(key, def) && MouseIn(layout.controlX, layout.y, layout.controlW, ITEM_H)) {
            startBarDrag(key, def, layout);
            return;
        }
    }
}

/**
 * 滾輪調整 bar：滑鼠停在可操作 bar 的軌道上時，往上捲 +step、往下捲 -step（Shift = ×10）。
 * 只有「真的在 bar 上」才攔截事件；其餘位置照常放行。
 * 連續捲動只記憶體內更新，停手 400ms 後才存檔一次（避免每格都同步到伺服器）。
 */
let wheelSaveTimer = 0;
function onGlobalWheel(e) {
    if (isCurseDialogOpen() || isLocalModalOpen()) return;
    if (currentCategory === null || e.ctrlKey || !e.deltaY) return;
    if (isStorageManagerOpen() || isTrustedDomainManagerOpen() || isSettingDropdownOpen()) return;
    if (typeof PreferenceExtensionsCurrent !== 'undefined' && PreferenceExtensionsCurrent?.Identifier !== 'LCE') return;
    for (const layout of settingLayouts()) {
        const [key, def] = layout.entry;
        if (!isBarDraggable(key, def) || !MouseIn(layout.controlX, layout.y, layout.controlW, ITEM_H)) continue;
        e.preventDefault();
        e.stopPropagation();
        const base = clampBar(def, fSettings[key]);
        const step = (def.step || 1) * (e.shiftKey ? 10 : 1);
        const next = clampBar(def, base + (e.deltaY < 0 ? step : -step));
        if (next !== base) {
            setFeature(key, next, { persist: false });
            clearTimeout(wheelSaveTimer);
            wheelSaveTimer = setTimeout(() => saveFeatureSettings(), 400);
        }
        return;
    }
}

/** 繪製 input 控制項：色彩型別 → 十六進位欄位 + 齊平色塊；其餘 → 一般數值鈕。 */
function drawInputControl(key, def, layout, disabled) {
    const { controlX, controlW, y } = layout;
    centered(() => {
        if (def.subtype === 'color') {
            const swatchW = Math.min(SWATCH_W, controlW * 0.25);
            const hexW = controlW - swatchW;
            DrawButton(controlX, y, hexW, ITEM_H, String(fSettings[key] ?? ''), disabled ? '#ebebe4' : 'White', '', '', disabled);
            const val = fSettings[key];
            const col = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/.test(val) ? val : '#000000';
            DrawButton(controlX + hexW, y, swatchW, ITEM_H, '', disabled ? '#ebebe4' : col, '', '', disabled);
        } else {
            // 字型欄位空白時顯示提示，讓使用者知道是點開下拉挑選的。
            // 語言欄位顯示的是語言碼對應的語言名（不是碼本身）。
            let shown;
            if (def.subtype === 'font' && !fSettings[key]) shown = T('themeFont_pick');
            else shown = String(fSettings[key] ?? '');
            DrawButton(controlX, y, controlW, ITEM_H, shown, disabled ? '#ebebe4' : 'White', '', '', disabled);
        }
    });
}

/** 點擊 input：色彩型別左側欄位=填色碼、右側色塊=叫出調色器；其餘=直接輸入。 */
function handleInputClick(key, def, layout) {
    const { controlX, controlW, y } = layout;
    if (def.subtype === 'color') {
        if (MouseIn(controlX, y, controlW, ITEM_H)) openColorPicker(key, def);
    } else if (def.subtype === 'font') {
        if (MouseIn(controlX, y, controlW, ITEM_H)) openFontPicker(key, def);
    } else if (MouseIn(controlX, y, controlW, ITEM_H)) {
        promptInput(key, def);
    }
}

// ───────────────────────────── 註冊 ─────────────────────────────

function keyHandler(e) {
    if (isCurseDialogOpen() || isLocalModalOpen()) return;
    if (e.key === 'Escape' && isSettingDropdownOpen()) {
        closeSettingDropdown(); e.stopPropagation(); e.preventDefault(); return;
    }
    if (e.key === 'Escape' && (isStorageManagerOpen() || isTrustedDomainManagerOpen())) {
        // 容量 / 域名面板：ESC 只關掉面板、回到 LCE 首頁。
        // 以前這兩個面板不算「分類」（currentCategory 仍是 null），ESC 沒被攔截，
        // 直接交給 BC 走 exit()，結果整個退回擴充組件清單。
        // 容量面板的匯入視窗是更上一層，先關它。
        if (!closeStorageManagerLayer()) {
            closeStorageManager();
            closeTrustedDomainManager();
        }
        e.stopPropagation();
        e.preventDefault();
        return;
    }
    if (e.key === 'Escape' && currentCategory !== null) {
        currentCategory = null;
        currentSetting = '';
        stopBarDrag();
        e.stopPropagation();
        e.preventDefault();
    }
}

let installed = false;

/** 等 BC 的 PreferenceRegisterExtensionSetting 就緒後註冊 LCE 設定頁。 */
export function installSettingsPage() {
    if (installed) return;
    (function waitReg(n = 120) {
        if (typeof PreferenceRegisterExtensionSetting !== 'function') {
            if (n <= 0) { console.warn('🐈‍⬛ [LCE] 找不到 PreferenceRegisterExtensionSetting，設定頁未註冊'); return; }
            setTimeout(() => waitReg(n - 1), 500);
            return;
        }
        PreferenceRegisterExtensionSetting({
            Identifier: 'LCE',
            ButtonText: T('lce_settings_button'),
            Image: iconUrl,
            load, run, click, exit,
        });
        document.addEventListener('keydown', keyHandler, true);
        // bar 拖曳：mousedown 判定命中哪一項並開始拖，mouseup 結束（見 onGlobalMouseDown／stopBarDrag）。
        // 只在有 currentCategory 時才動作，離開 LCE 設定頁後這兩個監聽器什麼都不做，不必額外移除。
        window.addEventListener('mousedown', onGlobalMouseDown, true);
        window.addEventListener('mouseup', stopBarDrag, true);
        window.addEventListener('wheel', onGlobalWheel, { capture: true, passive: false });
        window.addEventListener('touchend', stopBarDrag, true);
        installed = true;
    })();
}
