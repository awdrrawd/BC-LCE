import { resolveSettingKey, normalizeSettingValue } from './settings-values.js';
// ════════════════════════════════════════════════════════════════════════════
// 功能設定儲存層（仿 WCE src/util/settings.ts）
//
// 設定依分類分流到兩個地方：
//   ui / theme  →  全域 localStorage（lce_settings.features）：不分帳號共用，
//                  且登入頁在還沒有 Player 時就讀得到。
//   其他        →  Player.ExtensionSettings.LCE（LZString 壓縮）：每帳號 + 伺服器同步。
//
// 之所以不把全部都塞 localStorage：那是整個網域共用的空間，被其他插件塞爆時會丟
// QuotaExceededError。外觀類設定量小、又非讀不可，才特例放進去。
// ════════════════════════════════════════════════════════════════════════════

import { DEFAULT_FEATURE_SETTINGS, defaultValues, globalKeys, clampBar } from './settings-schema.js';
import { FEATURE_SETTINGS_VERSION, LCE_EXT_KEY, SETTINGS_KEY, SETTING_CHANGED_EVENT, LOG } from './constants.js';
import { readRoot as readGlobalRoot } from './settings-root.js';
import { reportOnce } from './diagnostics.js';
import { backupCorruptValue } from './corrupt-backup.js';

// 載入後即為完整設定物件；載入前為空物件（getFeature 會 fallback 到預設）。
export let fSettings = {};
let accountSettingsLoaded = false;




function decompress(b) {
    try { return (typeof LZString !== 'undefined' && b) ? LZString.decompressFromBase64(b) : null; }
    catch (e) { reportOnce('settings decompress', e); return null; }
}

/**
 * 解出每帳號設定。沒有資料（新帳號）回傳 null；有資料卻讀不回來（壓縮或 JSON 損毀、
 * 形狀不對）也回傳 null，但會先把原字串備份並回報 —— 否則之後的儲存會把它蓋掉。
 */
function readAccountSettings(raw) {
    if (!raw || typeof LZString === 'undefined') return null;   // 沒有 LZString 無法判斷是否損毀，不當成壞資料
    let value = null, failure = null;
    const text = decompress(raw);
    if (!text) failure = new Error('LCE account settings could not be decompressed');
    else {
        try { value = JSON.parse(text); } catch (e) { failure = e; }
    }
    if (!failure && (!value || typeof value !== 'object' || Array.isArray(value))) {
        failure = new TypeError('LCE account settings are not a JSON object');
    }
    if (!failure) return value;
    backupCorruptValue(`account-${Player.AccountName}`, String(raw));
    reportOnce('account settings corrupt', failure);
    return null;
}

// ───────────────────────── 全域設定（ui / theme）─────────────────────────
// 寄生在登入頁既有的 lce_settings 底下開一個 features 子物件，不另開 key，
// 這樣登入頁與遊戲內共用同一份、也只佔一格 localStorage。
// 讀取點共用 state.js 的 readRoot（見上方 import）—— 同一格別讓兩邊各解析各的。

/** 讀取全域功能設定（ui / theme）。登入前也能呼叫。 */
function loadGlobalFeatures() {
    const root = readGlobalRoot();
    return (root.features && typeof root.features === 'object') ? root.features : {};
}

/** 把全域功能設定寫回 localStorage，保留 lce_settings 的其他欄位不動。 */
function saveGlobalFeatures(obj) {
    try {
        const root = readGlobalRoot();
        root.features = obj;
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(root));
        return true;
    } catch (e) {
        // 配額爆掉不能讓整個存檔流程中斷，DB 那半邊還是要存成功
        console.warn(LOG, '全域設定寫入失敗（ui/theme 這次不會保存）:', e);
        return false;
    }
}

// 本分頁最後一次讀到／寫出的全域值。存檔時只寫「本分頁改過」的鍵，
// 否則另一個分頁剛改的主題／UI 設定會被這邊的舊快照蓋回去。
const globalBaseline = {};
function rememberGlobals(values) {
    for (const k of globalKeys()) if (k in values) globalBaseline[k] = structuredClone(values[k]);
}

/** 輪詢等待條件成立。tries = Infinity 表示不設上限（等到成立為止）。 */
function waitFor(cond, tries = 600, intervalMs = 100) {
    return new Promise((resolve) => {
        (function loop(n) {
            let ok = false;
            try { ok = !!cond(); } catch { ok = false; }
            if (ok) return resolve(true);
            if (n <= 0) return resolve(false);
            setTimeout(() => loop(n - 1), intervalMs);
        })(tries);
    });
}

/**
 * 舊的布林開關 → 新的「開關 + 參數」兩個鍵。
 *
 * reduceTextureQuality / lowFrameRate 原本各是一個布林；改版後拆成
 * textureQuality(+Enabled) 與 lowFrameRateFps(+Enabled)。不接手的話，
 * 下面的未知鍵清理會把舊鍵默默刪掉、再從預設補一個 false ——
 * 使用者本來開著的低幀率模式會在升級後無聲無息地關掉。
 *
 * 必須在「補齊缺漏的預設」之前呼叫：預設一補上去，新鍵就已經存在，
 * 這裡的 `in` 判斷就再也接不到手了。
 */
const RENAMED_TOGGLES = {
    reduceTextureQuality: 'textureQualityEnabled',
    lowFrameRate: 'lowFrameRateFpsEnabled',
};

function migrateRenamedToggles(settings) {
    for (const [oldKey, newKey] of Object.entries(RENAMED_TOGGLES)) {
        if (typeof settings[oldKey] !== 'boolean' || newKey in settings) continue;
        settings[newKey] = settings[oldKey];
        console.info(LOG, `設定已遷移：${oldKey} → ${newKey} =`, settings[oldKey]);
    }
}

/**
 * 舊版的聊天詞觸發與定時共用一組姿勢。現在互動有自己的一組，第一次升級時複製過去，
 * 否則原本打 *wag 會動的人更新後就不動了。必須在補齊預設之前呼叫。
 */
function migrateAnimalModes(settings) {
    for (const type of ['Ears', 'Tails', 'Wings']) {
        if (`animal${type}ActState1` in settings || !settings[`animal${type}State1`]) continue;
        for (const field of ['Cycles', 'Delay', 'State1', 'State2']) {
            const value = settings[`animal${type}${field}`];
            if (value !== undefined) settings[`animal${type}Act${field}`] = structuredClone(value);
        }
    }
}

/**
 * 等 Player.AccountName 就緒後從伺服器載入設定，補齊缺漏預設、剔除未知鍵。
 * 回傳完整設定物件。
 */
export async function loadFeatureSettings() {
    // 不設上限，等到登入為止。
    //
    // 原本是等 60 秒就放棄、改用一整份預設值 —— 但使用者在登入頁停留超過一分鐘
    // 太常見了（泡杯咖啡、掛著等朋友、慢慢挑帳號）。而放棄之後 main.js 會照常
    // 接著跑 postFeatureSettings()，它結尾的 saveFeatureSettings() 會把那份預設值
    // 寫回全域 localStorage —— 使用者調好的主題與 UI 設定就這樣被清成預設值。
    // （這也是「共用設定常常失效」的另一個來源。）
    //
    // 沒登入本來就沒有「該載入的每帳號設定」，等下去才是對的：條件一成立就往下跑，
    // 使用者永遠不登入的話這個 Promise 就永遠不 resolve，後面那些功能也本來就不該裝。
    // 用 250ms 疏探（而非預設 100ms）：登入靠使用者操作、可能停留數分鐘，降低輪詢頻率省資源，
    // 而登入後功能安裝本來就緊接著這裡，多出的 <150ms 延遲無感。
    await waitFor(() => !!(typeof Player !== 'undefined' && Player?.AccountName), Infinity, 250);

    // 每帳號的部分從伺服器讀（DB 是這半邊的唯一正本）
    const online = readAccountSettings(Player.ExtensionSettings?.[LCE_EXT_KEY] || '');
    let settings = (online && typeof online === 'object') ? online : {};

    // 清掉舊版本留在本機的快取，把 localStorage 空間還給瀏覽器
    try { localStorage.removeItem(`lce.settings.${Player.AccountName}`); } catch { /* ignore */ }

    // ui / theme 改存全域後，舊版使用者的值還留在 DB 裡。
    // 全域還沒有該鍵、但 DB 有 → 搬過去，否則升級會把人家調好的主題重置掉。
    const gKeys = globalKeys();
    const globals = loadGlobalFeatures();
    let migrated = 0;
    for (const k of gKeys) {
        if (!(k in globals) && k in settings) { globals[k] = settings[k]; migrated++; }
    }
    if (migrated) {
        saveGlobalFeatures(globals);
        console.info(LOG, `已將 ${migrated} 項 UI/主題設定從帳號搬到全域共用`);
    }

    // 全域鍵蓋掉 DB 的值：同一個鍵兩邊都有時，全域才是正本
    rememberGlobals(globals);
    for (const k of gKeys) {
        if (k in globals) settings[k] = globals[k];
    }

    migrateRenamedToggles(settings);
    migrateAnimalModes(settings);

    // 補齊缺漏的預設
    const defs = defaultValues();
    for (const k of Object.keys(defs)) {
        if (!(k in settings)) settings[k] = defs[k];
    }
    // 剔除已不存在的舊設定鍵。
    // 白名單必須用 defaultValues()（而非 DEFAULT_FEATURE_SETTINGS）—— withToggle 的開關鍵
    // （如 friendOnlineNotifyEnabled）是動態產生的，不在 schema 物件裡；
    // 若拿 schema 當白名單，這些鍵會在每次載入時被誤刪，導致開關永遠存不起來。
    for (const k of Object.keys(settings)) {
        if (k !== 'version' && !(k in defs)) delete settings[k];
    }
    // bar 的值一律正規化成合法數字：舊版存的是 select 的字串（'50'），
    // 直接拿去算比例會得到 NaN，滑桿就畫不出來也拖不動。
    for (const [k, def] of Object.entries(DEFAULT_FEATURE_SETTINGS)) {
        if (def.type === 'bar') settings[k] = clampBar(def, settings[k]);
    }
    settings.version = FEATURE_SETTINGS_VERSION;

    fSettings = settings;
    accountSettingsLoaded = true;
    return fSettings;
}

/**
 * 登入前用的輕量載入：只取全域的 ui / theme，補齊預設。
 * 登入頁（LoginLoad）拿不到 Player，只能用這個。
 */
function loadGlobalFeatureSettings() {
    const defs = defaultValues();
    const globals = loadGlobalFeatures();
    const out = {};
    for (const k of globalKeys()) out[k] = (k in globals) ? globals[k] : defs[k];
    return out;
}

/**
 * 舊版登入頁用 lce_settings.enhance 當總開關（只有橫向版面）。
 * 現在改成 horizontalLogin / verticalLogin 一對，所以把舊值接過來：
 * 之前關掉 enhance 的人，升級後不該突然又冒出 LCE 登入頁。
 * 只做一次，做完把舊鍵刪掉。
 */
function migrateEnhance() {
    try {
        const root = readGlobalRoot();
        if (!('enhance' in root)) return;
        const features = (root.features && typeof root.features === 'object') ? root.features : {};
        if (!('horizontalLogin' in features)) features.horizontalLogin = !!root.enhance;
        delete root.enhance;
        root.features = features;
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(root));
        console.info(LOG, '登入介面開關已遷移：enhance →', features.horizontalLogin ? 'horizontalLogin(開)' : 'horizontalLogin(關)');
    } catch (e) { console.warn(LOG, 'enhance 遷移失敗:', e); }
}

/**
 * 在登入前先把全域設定灌進 fSettings，讓 getFeature('verticalLogin') 之類
 * 在登入頁就讀得到。之後 loadFeatureSettings() 會再補上每帳號的部分。
 * 必須同步、不等 Player —— 登入頁等不到。
 */
export function initGlobalFeatures() {
    migrateEnhance();
    const globals = loadGlobalFeatureSettings();
    rememberGlobals(globals);
    Object.assign(fSettings, globals);
    return fSettings;
}

// 容量管理直接改寫了儲存區之後，記憶體裡的 fSettings 已經過期；
// 再存檔會把剛套用／刪除的結果蓋回去，所以停寫該半邊直到重新載入。
const suspended = new Set();
/** @param {'account'|'global'} part */
export function suspendPersistence(part) { suspended.add(part); }

/**
 * 儲存設定。ui / theme 寫全域 localStorage，其餘寫 Player.ExtensionSettings。
 *
 * 兩邊各自 try/catch：全域寫失敗（配額爆掉）不能連帶讓 DB 那半邊也沒存到 ——
 * 這正是先前 QuotaExceededError 把整個存檔流程炸掉的原因。
 *
 * ServerPlayerExtensionSettingsSync 只會送出 { "ExtensionSettings.LCE": value } 這一個鍵，
 * 不會把整包 ExtensionSettings 重送。
 */
export function saveFeatureSettings() {
    const gKeys = globalKeys();
    let globalSaved = true;
    let accountSaved = true;

    // ── 全域（ui / theme）──
    if (!suspended.has('global')) {
        const stored = loadGlobalFeatures();
        const globals = { ...stored };
        for (const k of gKeys) {
            if (k in fSettings && (!(k in stored) || !sameValue(fSettings[k], globalBaseline[k]))) globals[k] = fSettings[k];
        }
        globalSaved = saveGlobalFeatures(globals);
        if (globalSaved) rememberGlobals(fSettings);
    }

    // ── 每帳號（其餘）──
    if (suspended.has('account') || !accountSettingsLoaded || typeof Player === 'undefined' || !Player?.AccountName) {
        return globalSaved;
    }
    try {
        if (typeof LZString === 'undefined' || !Player.ExtensionSettings) {
            console.warn(LOG, '設定同步失敗：帳號設定儲存環境尚未就緒');
            accountSaved = false;
        }
        else {
            // 全域鍵不再寫進 DB，避免同一份資料兩邊各存一份、日後不知道誰是正本
            const perAccount = {};
            for (const [k, v] of Object.entries(fSettings)) {
                if (!gKeys.has(k)) perAccount[k] = v;
            }
            Player.ExtensionSettings[LCE_EXT_KEY] = LZString.compressToBase64(JSON.stringify(perAccount));
            if (typeof ServerPlayerExtensionSettingsSync === 'function') {
                ServerPlayerExtensionSettingsSync(LCE_EXT_KEY);
            } else {
                console.warn(LOG, '設定同步未送出：ServerPlayerExtensionSettingsSync 尚未就緒');
                accountSaved = false;
            }
        }
    } catch (e) {
        console.warn(LOG, '設定同步到伺服器失敗:', e);
        accountSaved = false;
    }
    return globalSaved && accountSaved;
}

/** 載入後執行一次所有 sideEffects（init=true），套用設定初始狀態。 */
export function postFeatureSettings() {
    for (const [key, def] of Object.entries(DEFAULT_FEATURE_SETTINGS)) {
        if (def.type === 'action' || typeof def.sideEffects !== 'function') continue;
        try { def.sideEffects(fSettings[key], true, fSettings); }
        catch (e) { console.warn(LOG, 'sideEffects 失敗:', key, e); }
    }
    saveFeatureSettings();
}

/** Reads include generated toggle/sound defaults before login. */
export function getFeature(key) {
    if (Object.hasOwn(fSettings, key)) return fSettings[key];
    const setting = resolveSettingKey(key);
    if (!setting) return undefined;
    if (setting.derived === 'Enabled') return setting.def.toggleDefault ?? false;
    if (setting.derived === 'Sound') return setting.def.soundDefault ?? true;
    return setting.def.value;
}

/** 讀取 bar（數值滑桿）型設定，並夾到 schema 允許的範圍與級距。 */
export const getBarFeature = key => clampBar(DEFAULT_FEATURE_SETTINGS[key], getFeature(key));

const sameValue = (a, b) => Object.is(a, b) || (typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b));

/** Atomic value validation; effects and events always see the complete batch. */
export function updateSettings(patch, { persist = true } = {}) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return false;
    const updates = [];
    try {
        for (const [key, value] of Object.entries(patch)) {
            const setting = resolveSettingKey(key);
            if (!setting) throw new TypeError('Unknown setting: ' + key);
            const normalized = normalizeSettingValue(setting, value);
            if (!sameValue(getFeature(key), normalized)) updates.push({ ...setting, value: normalized });
        }
    } catch (error) { console.warn(LOG, '設定值無效:', error); return false; }
    if (!updates.length) return persist ? saveFeatureSettings() : true;
    const before = structuredClone({ ...defaultValues(), ...fSettings });
    for (const { key, value } of updates) fSettings[key] = value;
    let applied = true;
    for (const ownerKey of new Set(updates.map(update => update.ownerKey))) {
        try { DEFAULT_FEATURE_SETTINGS[ownerKey].sideEffects?.(fSettings[ownerKey], false, fSettings); }
        catch (error) { applied = false; console.warn(LOG, 'sideEffects 失敗:', ownerKey, error); }
    }
    // Effects may change dependent toggles. Include those changes in the same transaction.
    const changes = Object.keys(fSettings).filter(key => !sameValue(before[key], fSettings[key])).map(key => ({
        key, ownerKey: resolveSettingKey(key)?.ownerKey ?? key, value: fSettings[key], previousValue: before[key],
    }));
    for (const change of changes) {
        try { window.dispatchEvent(new CustomEvent(SETTING_CHANGED_EVENT, { detail: { ...change, changes } })); }
        catch (error) { console.warn(LOG, '設定事件失敗:', error); }
    }
    const saved = persist ? saveFeatureSettings() : true;
    return applied && saved;
}

export function setFeature(key, value, options) {
    return updateSettings({ [key]: value }, options);
}

/** Actions operate on a draft and commit through the same pipeline as ordinary controls. */
export function runSettingAction(key, options) {
    const def = Object.hasOwn(DEFAULT_FEATURE_SETTINGS, key) && DEFAULT_FEATURE_SETTINGS[key];
    if (!def || def.type !== 'action' || def.disabled?.(fSettings)) return false;
    const draft = structuredClone({ ...defaultValues(), ...fSettings });
    try { if (def.run?.(draft) === false) return false; } catch (error) { console.warn(LOG, '設定動作失敗:', key, error); return false; }
    const patch = Object.fromEntries(Object.entries(draft).filter(([key, value]) => resolveSettingKey(key) && !sameValue(getFeature(key), value)));
    return updateSettings(patch, options);
}
