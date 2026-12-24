import { byteSize, enableMomentumScroll, positionPanel } from '../core/util.js';
import { PANEL_X, PANEL_Y, PANEL_W, PANEL_OVERLAY_H, PANEL_TAB_H, SIDE_TAB_W } from './layout.js';
import { T } from '../core/i18n.js';
import { LCE_EXT_KEY, SETTINGS_KEY, ACCT_KEY, IDB_NAME } from '../core/constants.js';
import { CORRUPT_PREFIX } from '../core/corrupt-backup.js';
import { suspendPersistence } from '../core/feature-settings.js';
import {
    MIN_QUERY, matchesPlugin, canListDatabases, findDatabases, exportDatabase, importDatabase, removeDatabase, validateDatabase, decodeValue,
} from '../storage/plugin-data.js';

const ROOT_ID = 'lce-storage-manager';
const STYLE_ID = 'lce-storage-manager-style';
const STORAGE_SIDE_W = SIDE_TAB_W * 1.43;
const STORE_TYPES = ['extensionSettings', 'onlineSharedSettings', 'localStorage'];
const PLUGIN_TAB = 'pluginSearch';
const SOURCES = [...STORE_TYPES, 'indexedDB'];
const rowId = row => `${row.source}\u0000${row.key}`;

function storeObject(type) {
    if (type === 'extensionSettings') return (typeof Player !== 'undefined' && Player?.ExtensionSettings) || null;
    if (type === 'onlineSharedSettings') return (typeof Player !== 'undefined' && Player?.OnlineSharedSettings) || null;
    if (type === 'localStorage') return typeof localStorage !== 'undefined' ? localStorage : null;
    return null;
}

function storeRows(type) {
    const store = storeObject(type);
    if (!store) return [];
    const entries = type === 'localStorage'
        ? Array.from({ length: store.length }, (_, index) => store.key(index)).filter(Boolean).map(key => [key, store.getItem(key)])
        : Object.entries(store);
    return entries.filter(([, value]) => value != null && value !== '')
        .map(([key, value]) => ({ key, value, size: byteSize(value) })).sort((a, b) => b.size - a.size);
}

function readValue(type, key) {
    const store = storeObject(type);
    if (!store) return undefined;
    return type === 'localStorage' ? store.getItem(key) : store[key];
}

function syncStore(type, key) {
    if (type === 'extensionSettings') {
        if (typeof ServerPlayerExtensionSettingsSync === 'function') ServerPlayerExtensionSettingsSync(key);
    } else if (type === 'onlineSharedSettings') {
        if (typeof ServerAccountUpdate !== 'undefined') ServerAccountUpdate?.QueueData?.({ OnlineSharedSettings: Player.OnlineSharedSettings });
    }
}

function guardOwnSettings(type, key) {
    if (type === 'extensionSettings' && key === LCE_EXT_KEY) suspendPersistence('account');
    if (type === 'localStorage' && key === SETTINGS_KEY) suspendPersistence('global');
}

function writeValue(type, key, value) {
    const store = storeObject(type);
    if (!store) throw new Error(`${type} is unavailable`);
    if (type === 'localStorage') store.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
    else store[key] = value;
    guardOwnSettings(type, key);
    syncStore(type, key);
}

function deleteValue(type, key) {
    const store = storeObject(type);
    if (!store) return;
    guardOwnSettings(type, key);
    if (type === 'localStorage') { store.removeItem(key); return; }
    if (!(key in store)) return;
    if (type === 'extensionSettings') { store[key] = null; syncStore(type, key); }
    delete store[key];
    if (type === 'onlineSharedSettings') syncStore(type, key);
}

function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1024 ** 2).toFixed(2)} MB`;
}

function displayValue(value) {
    if (value === undefined) return T('storage_value_missing');
    if (typeof value === 'string') return value;
    try { return JSON.stringify(value, null, 2); } catch { return String(value); }
}

function safeFilename(value) { return String(value || 'backup').replace(/[^a-z0-9._-]+/giu, '_'); }

// 備份檔一律不含帳號資料：帳號清單、帳號資料庫（角色快照與解密金鑰）、損毀資料副本、上次登入的帳號名。
// 只影響匯出；容量管理仍可檢視與刪除這些項目。
const isAccountData = (source, key) => (source === 'localStorage' && (key === ACCT_KEY || key.startsWith(CORRUPT_PREFIX)))
    || (source === 'indexedDB' && key === IDB_NAME);

/** 回傳可寫入備份的值；undefined 代表整筆不匯出。 */
function exportableValue(source, key, value) {
    if (isAccountData(source, key)) return undefined;
    if (source !== 'localStorage' || key !== SETTINGS_KEY) return value;
    try {
        const { lastAccount: _, ...rest } = JSON.parse(value);
        return JSON.stringify(rest);
    } catch { return undefined; }   // 讀不懂就無法確定裡面沒有帳號名
}

const notifyExcluded = () => window.alert(T('storage_backup_account_excluded'));

function downloadBackup(type, selectedRows, suffix) {
    if (!selectedRows.length) return;
    const entries = selectedRows.map(({ key, value }) => [key, exportableValue(type, key, value)])
        .filter(([, value]) => value !== undefined);
    if (entries.length < selectedRows.length) notifyExcluded();
    if (!entries.length) return;
    const payload = {
        format: 'LCE storage backup', version: 2, storage: type, createdAt: new Date().toISOString(),
        data: Object.fromEntries(entries),
    };
    saveJson(payload, type, suffix);
}

function saveJson(payload, type, suffix) {
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `LCE-${safeFilename(type)}-${safeFilename(suffix)}-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function scanPlugin(query) {
    const rows = STORE_TYPES.flatMap(source => storeRows(source).filter(row => matchesPlugin(row.key, query)).map(row => ({ ...row, source })));
    for (const { name, records } of await findDatabases(query)) rows.push({ source: 'indexedDB', key: name, records });
    return rows;
}

async function backupPlugin(rows, query) {
    if (!rows.length) return;
    let excluded = false;
    const items = [];
    // 任何一項讀不出來就整個中止，不下載缺漏的備份
    for (const row of rows) {
        if (isAccountData(row.source, row.key)) { excluded = true; continue; }
        if (row.source === 'indexedDB') items.push({ source: row.source, key: row.key, database: await exportDatabase(row.key) });
        else {
            const stored = readValue(row.source, row.key);
            if (stored == null) continue;
            const value = exportableValue(row.source, row.key, stored);
            if (value === undefined) excluded = true;
            else items.push({ source: row.source, key: row.key, value });
        }
    }
    if (excluded) notifyExcluded();
    if (!items.length) return;
    saveJson({
        format: 'LCE plugin backup', version: 1, query, createdAt: new Date().toISOString(), items,
    }, 'plugin', query);
}

function parsePluginBackup(parsed) {
    const blockedKeys = new Set(['__proto__', 'prototype', 'constructor']);
    if (parsed.version !== 1 || !Array.isArray(parsed.items) || !parsed.items.length) throw new TypeError('Invalid plugin backup');
    const rows = parsed.items.map(item => {
        if (!item || !SOURCES.includes(item.source) || typeof item.key !== 'string' || !item.key || blockedKeys.has(item.key)) throw new TypeError('Invalid plugin backup entry');
        if (item.source !== 'indexedDB') {
            if (item.value === undefined) throw new TypeError('Invalid plugin backup entry');
            return { source: item.source, key: item.key, value: item.value };
        }
        validateDatabase(item.database);
        if (item.database.name !== item.key) throw new TypeError('Invalid plugin backup entry');
        // 寫入前先整份解碼一次，壞檔在這裡就擋下
        for (const store of item.database.stores) store.records.forEach(decodeValue);
        return { source: item.source, key: item.key, database: item.database };
    });
    return { type: PLUGIN_TAB, query: String(parsed.query ?? ''), account: parsed.account ?? null, rows };
}

/** 逐項套用／刪除；單項失敗不擋其他項，最後回報。 */
async function runPluginItems(rows, action) {
    const failed = [];
    let pending = 0;
    // IndexedDB 最可能失敗，排最前面
    for (const row of [...rows].sort((a, b) => Number(b.source === 'indexedDB') - Number(a.source === 'indexedDB'))) {
        try {
            if (row.source === 'indexedDB') {
                if (action === 'apply') await importDatabase(row.database);
                else if (await removeDatabase(row.key) === 'pending') pending++;
            } else if (action === 'apply') writeValue(row.source, row.key, row.value);
            else deleteValue(row.source, row.key);
        } catch (error) {
            console.warn(`[LCE] Plugin ${action} failed:`, row.source, row.key, error);
            failed.push(`${row.source} / ${row.key}: ${error?.message ?? error}`);
        }
    }
    const lines = [T('storage_plugin_done').replace('{ok}', String(rows.length - failed.length)).replace('{fail}', String(failed.length))];
    if (failed.length) lines.push(...failed);
    if (pending) lines.push(T('storage_plugin_pending'));
    lines.push(T('storage_plugin_reload'));
    window.alert(lines.join('\n'));
}

function parseBackup(text) {
    const parsed = JSON.parse(text);
    if (parsed?.format === 'LCE plugin backup') return parsePluginBackup(parsed);
    let type;
    let data;
    if (parsed?.format === 'LCE storage backup' && parsed.version === 2 && STORE_TYPES.includes(parsed.storage)) {
        type = parsed.storage; data = parsed.data;
    } else if (parsed?.format === 'LCE ExtensionSettings backup' && parsed.version === 1) {
        type = 'extensionSettings'; data = parsed.extensionSettings;
    } else throw new TypeError('Invalid LCE storage backup');
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new TypeError('Invalid storage entries');
    const blockedKeys = new Set(['__proto__', 'prototype', 'constructor']);
    const entries = Object.entries(data);
    if (!entries.length || entries.some(([key, value]) => !key || blockedKeys.has(key) || value === undefined)) throw new TypeError('Invalid storage entries');
    return { type, rows: entries.map(([key, value]) => ({ key, value, size: byteSize(value) })) };
}

function button(text, className, onClick) {
    const element = document.createElement('button');
    element.type = 'button'; element.className = className; element.textContent = text;
    element.addEventListener('click', onClick); return element;
}

function fitButtonText(root) {
    requestAnimationFrame(() => {
        for (const element of root.querySelectorAll('.lce-storage-btn')) {
            let size = 14;
            element.style.fontSize = `${size}px`;
            while (size > 10 && element.scrollWidth > element.clientWidth) {
                size -= 1;
                element.style.fontSize = `${size}px`;
            }
        }
    });
}

const REFRESH_PATH = 'M224,128a96,96,0,0,1-94.71,96H128A95.38,95.38,0,0,1,62.1,197.8a8,8,0,0,1,11-11.63A80,80,0,1,0,71.43,71.39a3.07,3.07,0,0,1-.26.25L44.59,96H72a8,8,0,0,1,0,16H24a8,8,0,0,1-8-8V56a8,8,0,0,1,16,0V85.8L60.25,60A96,96,0,0,1,224,128Z';

function svgIcon(pathData) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 256 256'); svg.setAttribute('width', '22'); svg.setAttribute('height', '22');
    svg.setAttribute('fill', 'currentColor'); svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(ns, 'path'); path.setAttribute('d', pathData);
    svg.appendChild(path); return svg;
}

function checkbox(checked, onChange, label) {
    const input = document.createElement('input');
    input.type = 'checkbox'; input.checked = checked;
    if (label) input.setAttribute('aria-label', label);
    input.addEventListener('change', () => onChange(input.checked)); return input;
}

function injectStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style'); style.id = STYLE_ID;
    style.textContent = `
#${ROOT_ID}{position:absolute;z-index:100;display:flex;overflow:hidden;background:var(--lce-main,#202124);color:var(--lce-text,#f2f2f2);border:2px solid var(--lce-accent,#8ab4f8);border-radius:18px;box-shadow:0 24px 80px #000b;font:16px Arial,sans-serif}
#${ROOT_ID} *{box-sizing:border-box}.lce-storage-side{display:flex;flex-direction:column;flex:none;width:calc(${STORAGE_SIDE_W} * var(--lce-u,.5px));border-right:1px solid #ffffff2e}.lce-storage-main{display:flex;flex:1;flex-direction:column;min-width:0;min-height:0}.lce-storage-title{display:flex;flex:1;flex-direction:column;min-height:0;overflow-y:auto}.lce-storage-tab{display:flex;flex:none;align-items:center;min-height:calc(${PANEL_TAB_H} * var(--lce-u,.5px));padding:4px 10px;border:0;background:transparent;color:inherit;font:inherit;font-weight:700;text-align:left;overflow-wrap:anywhere;cursor:pointer}.lce-storage-tab:hover{background:#ffffff14}.lce-storage-tab.active{background:var(--lce-accent,#3d5a80)}.lce-storage-summary{display:grid;gap:4px;padding:12px 10px;border-top:1px solid #ffffff2e}.lce-storage-stat{display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px}.lce-storage-stat>span:first-child{opacity:.75}
.lce-storage-toolbar{display:flex;gap:10px;padding:14px 24px;background:#ffffff0a}.lce-storage-search-box{position:relative;display:flex;flex:1;min-width:120px}.lce-storage-search::-webkit-search-cancel-button{display:none}.lce-storage-clear{position:absolute;top:50%;right:6px;transform:translateY(-50%);width:30px;height:30px;padding:0;border:0;border-radius:8px;background:transparent;color:inherit;font-size:22px;line-height:1;cursor:pointer;opacity:.65}.lce-storage-clear:hover{opacity:1;background:#ffffff20}.lce-storage-clear[hidden]{display:none}.lce-storage-toolbar .lce-storage-refresh{display:flex;flex:none;align-items:center;justify-content:center;width:44px;padding:0}.lce-storage-search{flex:1;min-width:0;padding:10px 42px 10px 14px;border:1px solid #ffffff35;border-radius:10px;background:#0004;color:inherit;font:inherit}
.lce-storage-list{overflow:auto;touch-action:pan-x;padding:0 24px 24px;cursor:grab}.lce-storage-list.lce-drag-scrolling{cursor:grabbing;user-select:none}.lce-storage-columns,.lce-storage-row{display:grid;grid-template-columns:20px minmax(180px,1fr) 100px 156px;gap:8px;align-items:center}.lce-storage-columns{position:sticky;top:0;z-index:2;padding:8px 16px;background:var(--lce-main,#202124);border-bottom:1px solid #ffffff2e;font-weight:700}.lce-storage-select-all{display:flex;align-items:center}.lce-storage-sort{width:max-content;padding:4px 8px;border:1px solid #ffffff24;border-radius:7px;background:#ffffff0d;color:inherit;font:inherit;font-weight:700;cursor:pointer;text-align:left}.lce-storage-sort:hover{border-color:var(--lce-accent,#8ab4f8);color:var(--lce-accent,#8ab4f8)}.lce-storage-sort-size{justify-self:end;text-align:right}.lce-storage-batch{display:flex;align-items:center;justify-content:flex-end;gap:8px}.lce-storage-row{height:40px;padding:4px 16px;margin:8px 0;background:#ffffff0d;border:1px solid #ffffff18;border-radius:12px}.lce-storage-row.lce-storage-row-confirming{height:auto}.lce-storage-row>input,.lce-storage-columns input,.lce-storage-import-row input{width:18px;height:18px;margin:0;accent-color:var(--lce-accent,#8ab4f8)}
.lce-storage-key{font-family:ui-monospace,Consolas,monospace;overflow-wrap:anywhere}.lce-storage-size{opacity:.72;text-align:right}.lce-storage-actions{display:flex;justify-content:flex-end;gap:8px}.lce-storage-actions>.lce-storage-btn{flex:0 1 72px}.lce-storage-batch>.lce-storage-btn{flex:1 1 0}.lce-storage-btn{min-width:0;min-height:30px;padding:5px 8px;border:0;border-radius:8px;cursor:pointer;background:#ffffff20;color:inherit;font-size:14px;font-weight:650;line-height:20px;white-space:nowrap}.lce-storage-btn:hover{filter:brightness(1.2)}.lce-storage-btn:disabled{cursor:not-allowed;opacity:.4;filter:none}.lce-storage-danger{background:#d84b4b;color:#fff}.lce-storage-confirm{grid-column:1/-1;display:flex;align-items:center;justify-content:flex-end;gap:10px;padding-top:4px;color:#ffb4ab}.lce-storage-empty{text-align:center;padding:60px;opacity:.7}
.lce-storage-group{display:flex;align-items:center;gap:8px;margin:16px 0 0;padding:0 16px;font-weight:700}.lce-storage-group input{width:18px;height:18px;margin:0;accent-color:var(--lce-accent,#8ab4f8)}
.lce-storage-modal-backdrop{position:absolute;inset:0;z-index:10;display:flex;align-items:center;justify-content:center;padding:28px;background:#000b}.lce-storage-modal{display:flex;max-height:100%;width:min(1500px,100%);flex-direction:column;overflow:hidden;border:1px solid var(--lce-accent,#8ab4f8);border-radius:14px;background:var(--lce-main,#202124);box-shadow:0 20px 60px #000}.lce-storage-modal-head{padding:16px 20px;border-bottom:1px solid #ffffff2e;font-size:1.2rem;font-weight:700}.lce-storage-import-list{overflow:auto;padding:10px 18px}.lce-storage-import-columns,.lce-storage-import-row{display:grid;grid-template-columns:56px minmax(150px,.7fr) minmax(220px,1fr) minmax(220px,1fr);gap:10px;align-items:start}.lce-storage-import-columns{position:sticky;top:-10px;z-index:1;padding:10px;background:var(--lce-main,#202124);font-weight:700}.lce-storage-import-row{padding:10px;border-top:1px solid #ffffff18}.lce-storage-import-value{max-height:110px;overflow:auto;margin:0;padding:8px;border-radius:7px;background:#0005;white-space:pre-wrap;overflow-wrap:anywhere;font:12px ui-monospace,Consolas,monospace}.lce-storage-modal-actions{display:flex;align-items:center;justify-content:flex-end;gap:10px;padding:14px 20px;border-top:1px solid #ffffff2e}.lce-storage-modal-actions span{margin-right:auto;opacity:.8}
@media(max-width:800px){#${ROOT_ID}{flex-direction:column}.lce-storage-side{width:auto;border-right:0;border-bottom:1px solid #ffffff2e}.lce-storage-title{flex-direction:row;overflow-x:auto}.lce-storage-summary{display:flex;gap:16px;padding:6px 10px}.lce-storage-toolbar{flex-wrap:wrap}.lce-storage-columns,.lce-storage-row{grid-template-columns:20px 1fr auto}.lce-storage-columns>:nth-child(3),.lce-storage-size{display:none}.lce-storage-columns>:nth-child(4),.lce-storage-actions{grid-column:2/-1}.lce-storage-import-columns,.lce-storage-import-row{grid-template-columns:36px 1fr}.lce-storage-import-columns>:nth-child(n+3),.lce-storage-import-value{grid-column:2}.lce-storage-import-columns>:nth-child(n+3){display:none}}
`;
    document.head.appendChild(style);
}

export function closeStorageManager() { document.getElementById(ROOT_ID)?.remove(); }
export function isStorageManagerOpen() { return !!document.getElementById(ROOT_ID); }
export function positionStorageManager() { positionPanel(ROOT_ID, PANEL_X, PANEL_Y, PANEL_W, PANEL_OVERLAY_H); }
/** ESC 用：先關掉最上層的匯入視窗；有關到就回傳 true（呼叫端就不要再關整個面板）。 */
export function closeStorageManagerLayer() {
    const modal = document.querySelector(`#${ROOT_ID} .lce-storage-modal-backdrop`);
    if (!modal) return false;
    modal.remove();
    return true;
}

export function openStorageManager() {
    closeStorageManager(); injectStyle();
    let activeType = 'extensionSettings';
    let sortKey = 'size';
    let sortDirection = -1;
    const selected = new Set();
    const root = document.createElement('section'); root.id = ROOT_ID; root.setAttribute('aria-label', T('storage_title'));
    const side = document.createElement('aside'); side.className = 'lce-storage-side';
    const main = document.createElement('div'); main.className = 'lce-storage-main';
    const tabs = document.createElement('nav'); tabs.className = 'lce-storage-title';
    const summary = document.createElement('div'); summary.className = 'lce-storage-summary'; side.append(tabs, summary);
    const toolbar = document.createElement('div'); toolbar.className = 'lce-storage-toolbar';
    const search = document.createElement('input'); search.className = 'lce-storage-search'; search.type = 'search'; search.placeholder = T('storage_search');
    const list = document.createElement('div'); list.className = 'lce-storage-list';
    const fileInput = document.createElement('input'); fileInput.type = 'file'; fileInput.accept = 'application/json,.json'; fileInput.hidden = true;

    const renderTabs = () => {
        tabs.replaceChildren();
        for (const type of [...STORE_TYPES, PLUGIN_TAB]) {
            // 長名稱只在大小寫交界處換行（ExtensionSettings → Extension / Settings）
            const tab = button(T(`storage_tab_${type}`).replace(/([a-z])(?=[A-Z])/g, '$1\u200b'), `lce-storage-tab${type === activeType ? ' active' : ''}`, () => {
                if (type === activeType) return;
                activeType = type; selected.clear(); search.value = ''; renderTabs();
                search.placeholder = T(type === PLUGIN_TAB ? 'storage_plugin_search' : 'storage_search'); refresh();
            });
            tab.setAttribute('role', 'tab'); tab.setAttribute('aria-selected', String(type === activeType)); tabs.appendChild(tab);
        }
    };
    const selectedRows = () => storeRows(activeType).filter(row => selected.has(row.key));

    let pluginRows = [];
    let scanToken = 0;
    let scanning = false;
    let busy = false;
    let searchTimer = 0;

    const rescan = async () => {
        clearTimeout(searchTimer);
        const token = ++scanToken;
        const query = search.value.trim();
        scanning = true; pluginRows = []; render();
        let rows = [];
        try { rows = await scanPlugin(query); }
        catch (error) { console.warn('[LCE] Plugin scan failed:', error); }
        // 使用者已經改了關鍵字或換分頁：丟掉過期結果
        if (token !== scanToken || !root.isConnected) return;
        scanning = false; pluginRows = rows;
        const ids = new Set(rows.map(rowId));
        for (const id of [...selected]) if (!ids.has(id)) selected.delete(id);
        render();
    };
    const refresh = () => { if (activeType === PLUGIN_TAB) rescan(); else render(); };

    const exclusive = async work => {
        if (busy) return;
        busy = true;
        try { await work(); }
        catch (error) { console.warn('[LCE] Plugin operation failed:', error); window.alert(`${T('storage_plugin_failed')}\n${error?.message ?? error}`); }
        finally { busy = false; }
    };
    const backupRows = rows => exclusive(() => backupPlugin(rows, search.value.trim()));
    const deleteRows = rows => exclusive(async () => {
        if (!rows.length) return;
        const names = rows.slice(0, 15).map(row => `${row.source} / ${row.key}`);
        if (rows.length > names.length) names.push('…');
        if (!window.confirm(`${T('storage_delete_selected_confirm').replace('{count}', String(rows.length))}\n\n${names.join('\n')}`)) return;
        await runPluginItems(rows, 'delete');
        selected.clear(); await rescan();
    });

    const selectBox = (rows, label) => checkbox(rows.length > 0 && rows.every(row => selected.has(rowId(row))), checked => {
        for (const row of rows) checked ? selected.add(rowId(row)) : selected.delete(rowId(row)); render();
    }, label);

    const renderPlugin = () => {
        const size = pluginRows.reduce((sum, row) => sum + (row.size || 0), 0);
        renderSummary(pluginRows.length, size);
        list.replaceChildren();
        const columns = document.createElement('div'); columns.className = 'lce-storage-columns';
        const nameHead = document.createElement('span'); nameHead.textContent = T('storage_column_name');
        const sizeHead = document.createElement('span'); sizeHead.className = 'lce-storage-sort-size'; sizeHead.textContent = T('storage_column_size');
        const chosen = () => pluginRows.filter(row => selected.has(rowId(row)));
        const batch = document.createElement('div'); batch.className = 'lce-storage-batch';
        const backupSelected = button(T('storage_backup_selected'), 'lce-storage-btn', () => backupRows(chosen()));
        const deleteSelected = button(T('storage_delete_selected'), 'lce-storage-btn lce-storage-danger', () => deleteRows(chosen()));
        backupSelected.disabled = selected.size === 0; deleteSelected.disabled = selected.size === 0;
        batch.append(backupSelected, deleteSelected);
        const selectAll = document.createElement('label'); selectAll.className = 'lce-storage-select-all';
        selectAll.append(selectBox(pluginRows, T('storage_select_all')));
        columns.append(selectAll, nameHead, sizeHead, batch); list.appendChild(columns);
        const query = search.value.trim();
        if (!pluginRows.length) {
            const empty = document.createElement('div'); empty.className = 'lce-storage-empty';
            empty.textContent = T(scanning ? 'storage_plugin_searching' : query.length < MIN_QUERY ? 'storage_plugin_hint' : 'storage_empty_generic');
            list.appendChild(empty);
        }
        for (const source of SOURCES) {
            const rows = pluginRows.filter(row => row.source === source);
            if (!pluginRows.length) break;
            const group = document.createElement('label'); group.className = 'lce-storage-group';
            const title = document.createElement('span');
            title.textContent = `${source === 'indexedDB' ? 'IndexedDB' : T(`storage_tab_${source}`)} (${rows.length})`;
            if (source === 'indexedDB' && !canListDatabases()) title.textContent = `IndexedDB — ${T('storage_plugin_idb_unsupported')}`;
            group.append(selectBox(rows, title.textContent), title); list.appendChild(group);
            for (const row of rows) {
                const card = document.createElement('article'); card.className = 'lce-storage-row';
                const key = document.createElement('div'); key.className = 'lce-storage-key'; key.textContent = row.key;
                const info = document.createElement('div'); info.className = 'lce-storage-size';
                info.textContent = row.source !== 'indexedDB' ? formatBytes(row.size)
                    : row.records === null ? '?' : T('storage_plugin_records').replace('{count}', String(row.records));
                const actions = document.createElement('div'); actions.className = 'lce-storage-actions';
                actions.append(button(T('storage_backup'), 'lce-storage-btn', () => backupRows([row])),
                    button(T('storage_delete'), 'lce-storage-btn lce-storage-danger', () => deleteRows([row])));
                card.append(selectBox([row], row.key), key, info, actions); list.appendChild(card);
            }
        }
        fitButtonText(root);
    };

    const renderSummary = (count, size) => {
        summary.replaceChildren(...[['storage_stat_count', String(count)], ['storage_stat_size', formatBytes(size)]].map(([label, value]) => {
            const stat = document.createElement('div'); stat.className = 'lce-storage-stat';
            const name = document.createElement('span'); name.textContent = T(label);
            const number = document.createElement('span'); number.textContent = value;
            stat.append(name, number); return stat;
        }));
    };

    const clearSearch = button('×', 'lce-storage-clear', () => {
        search.value = ''; search.dispatchEvent(new Event('input')); search.focus();
    });
    clearSearch.setAttribute('aria-label', T('storage_search_clear')); clearSearch.title = T('storage_search_clear');

    const render = () => {
        clearSearch.hidden = !search.value;
        if (activeType === PLUGIN_TAB) { renderPlugin(); return; }
        const allRows = storeRows(activeType);
        const query = search.value.trim().toLocaleLowerCase();
        const filtered = query ? allRows.filter(row => row.key.toLocaleLowerCase().includes(query)) : allRows;
        const visible = filtered.slice().sort((a, b) => {
            const compared = sortKey === 'name'
                ? a.key.localeCompare(b.key, undefined, { numeric: true, sensitivity: 'base' })
                : a.size - b.size;
            return compared * sortDirection;
        });
        const total = allRows.reduce((sum, row) => sum + row.size, 0);
        renderSummary(allRows.length, total);
        for (const key of [...selected]) if (!allRows.some(row => row.key === key)) selected.delete(key);
        list.replaceChildren();
        const columns = document.createElement('div'); columns.className = 'lce-storage-columns';
        const selectAll = document.createElement('label'); selectAll.className = 'lce-storage-select-all';
        selectAll.append(checkbox(visible.length > 0 && visible.every(row => selected.has(row.key)), checked => {
            for (const row of visible) checked ? selected.add(row.key) : selected.delete(row.key); render();
        }, T('storage_select_all')));
        const sortButton = (key, label, className = '') => {
            const control = button(`${label} ${sortKey === key ? (sortDirection > 0 ? '▲' : '▼') : '⇅'}`, `lce-storage-sort ${className}`, () => {
                if (sortKey === key) sortDirection *= -1;
                else { sortKey = key; sortDirection = key === 'name' ? 1 : -1; }
                render();
            });
            control.setAttribute('aria-sort', sortKey === key ? (sortDirection > 0 ? 'ascending' : 'descending') : 'none');
            return control;
        };
        const nameHead = sortButton('name', T('storage_column_name'));
        const sizeHead = sortButton('size', T('storage_column_size'), 'lce-storage-sort-size');
        const batch = document.createElement('div'); batch.className = 'lce-storage-batch';
        const backupSelected = button(T('storage_backup_selected'), 'lce-storage-btn', () => downloadBackup(activeType, selectedRows(), 'selected'));
        const deleteSelected = button(T('storage_delete_selected'), 'lce-storage-btn lce-storage-danger', () => {
            const chosen = selectedRows();
            if (!chosen.length || !window.confirm(T('storage_delete_selected_confirm').replace('{count}', String(chosen.length)))) return;
            for (const row of chosen) deleteValue(activeType, row.key);
            selected.clear(); render();
        });
        backupSelected.disabled = selected.size === 0; deleteSelected.disabled = selected.size === 0;
        batch.append(backupSelected, deleteSelected); columns.append(selectAll, nameHead, sizeHead, batch); list.appendChild(columns);
        if (!visible.length) {
            const empty = document.createElement('div'); empty.className = 'lce-storage-empty'; empty.textContent = T('storage_empty_generic'); list.appendChild(empty); fitButtonText(root); return;
        }
        for (const row of visible) {
            const card = document.createElement('article'); card.className = 'lce-storage-row';
            card.appendChild(checkbox(selected.has(row.key), checked => { checked ? selected.add(row.key) : selected.delete(row.key); render(); }, row.key));
            const key = document.createElement('div'); key.className = 'lce-storage-key'; key.textContent = row.key;
            const size = document.createElement('div'); size.className = 'lce-storage-size'; size.textContent = formatBytes(row.size);
            const actions = document.createElement('div'); actions.className = 'lce-storage-actions';
            actions.append(button(T('storage_backup'), 'lce-storage-btn', () => downloadBackup(activeType, [row], row.key)),
                button(T('storage_delete'), 'lce-storage-btn lce-storage-danger', () => {
                    if (card.querySelector('.lce-storage-confirm')) return;
                    card.classList.add('lce-storage-row-confirming');
                    const confirm = document.createElement('div'); confirm.className = 'lce-storage-confirm';
                    const warning = document.createElement('span'); warning.textContent = T('storage_delete_confirm').replace('{key}', row.key);
                    confirm.append(warning, button(T('storage_cancel'), 'lce-storage-btn', () => { confirm.remove(); card.classList.remove('lce-storage-row-confirming'); }),
                        button(T('storage_delete_now'), 'lce-storage-btn lce-storage-danger', () => { deleteValue(activeType, row.key); selected.delete(row.key); render(); }));
                    card.appendChild(confirm);
                }));
            card.append(key, size, actions); list.appendChild(card);
        }
        fitButtonText(root);
    };

    const showImportDialog = parsed => {
        const isPlugin = parsed.type === PLUGIN_TAB;
        activeType = parsed.type; selected.clear(); renderTabs();
        if (isPlugin) search.value = parsed.query;
        search.placeholder = T(isPlugin ? 'storage_plugin_search' : 'storage_search'); refresh();
        const idOf = row => isPlugin ? rowId(row) : row.key;
        // 插件備份是「整組套用」，預設全選
        const chosen = new Set(isPlugin ? parsed.rows.map(idOf) : []);
        const backdrop = document.createElement('div'); backdrop.className = 'lce-storage-modal-backdrop';
        const modal = document.createElement('section'); modal.className = 'lce-storage-modal';
        const modalHead = document.createElement('div'); modalHead.className = 'lce-storage-modal-head'; modalHead.textContent = T('storage_import_review');
        const importList = document.createElement('div'); importList.className = 'lce-storage-import-list';
        const columns = document.createElement('div'); columns.className = 'lce-storage-import-columns';
        for (const label of ['storage_column_select', 'storage_column_name', 'storage_column_current', 'storage_column_replacement']) {
            const span = document.createElement('span'); span.textContent = T(label); columns.appendChild(span);
        }
        importList.appendChild(columns);
        const actions = document.createElement('div'); actions.className = 'lce-storage-modal-actions';
        const count = document.createElement('span');
        const importButton = button(T('storage_import_now'), 'lce-storage-btn', () => {
            const picked = parsed.rows.filter(row => chosen.has(idOf(row)));
            if (!picked.length) return;
            if (isPlugin) {
                if (parsed.account !== (Player?.AccountName ?? null) && !window.confirm(T('storage_plugin_account_confirm').replace('{account}', String(parsed.account)))) return;
                backdrop.remove();
                exclusive(async () => { await runPluginItems(picked, 'apply'); await rescan(); });
                return;
            }
            try {
                for (const row of picked) writeValue(parsed.type, row.key, row.value);
                backdrop.remove(); render();
            } catch (error) {
                console.warn('[LCE] Storage import failed:', error); count.textContent = T('storage_import_failed');
            }
        });
        const refreshCount = () => {
            count.textContent = T('storage_import_selected').replace('{count}', String(chosen.size)); importButton.disabled = chosen.size === 0;
        };
        for (const row of parsed.rows) {
            const line = document.createElement('div'); line.className = 'lce-storage-import-row';
            const source = isPlugin ? row.source : parsed.type;
            line.appendChild(checkbox(chosen.has(idOf(row)), checked => { checked ? chosen.add(idOf(row)) : chosen.delete(idOf(row)); refreshCount(); }, row.key));
            const name = document.createElement('div'); name.className = 'lce-storage-key'; name.textContent = isPlugin ? `${source} / ${row.key}` : row.key;
            const current = document.createElement('pre'); current.className = 'lce-storage-import-value';
            const replacement = document.createElement('pre'); replacement.className = 'lce-storage-import-value';
            if (source === 'indexedDB') {
                current.textContent = T('storage_plugin_idb_merge');
                replacement.textContent = row.database.stores.map(store => `${store.name}: ${T('storage_plugin_records').replace('{count}', String(store.records.length))}`).join('\n');
            } else {
                current.textContent = displayValue(readValue(source, row.key));
                replacement.textContent = displayValue(row.value);
            }
            line.append(name, current, replacement); importList.appendChild(line);
        }
        actions.append(count, button(T('storage_cancel'), 'lce-storage-btn', () => backdrop.remove()), importButton);
        modal.append(modalHead, importList, actions); backdrop.appendChild(modal); root.appendChild(backdrop); refreshCount();
    };

    const searchBox = document.createElement('div'); searchBox.className = 'lce-storage-search-box';
    searchBox.append(search, clearSearch);
    const refreshButton = button('', 'lce-storage-btn lce-storage-refresh', refresh);
    refreshButton.setAttribute('aria-label', T('storage_refresh')); refreshButton.title = T('storage_refresh');
    refreshButton.appendChild(svgIcon(REFRESH_PATH));
    toolbar.append(searchBox,
        button(T('storage_backup_all'), 'lce-storage-btn', () => activeType === PLUGIN_TAB ? backupRows(pluginRows) : downloadBackup(activeType, storeRows(activeType), 'all')),
        button(T('storage_import'), 'lce-storage-btn', () => fileInput.click()),
        refreshButton);
    fileInput.addEventListener('change', async () => {
        const file = fileInput.files?.[0]; fileInput.value = ''; if (!file) return;
        try { showImportDialog(parseBackup(await file.text())); }
        catch (error) { console.warn('[LCE] Invalid storage backup:', error); window.alert(T('storage_import_invalid')); }
    });
    search.addEventListener('input', () => {
        if (activeType !== PLUGIN_TAB) { render(); return; }
        // 改關鍵字就清掉舊結果與勾選，避免對看不到的項目按下刪除
        scanToken++; scanning = true; pluginRows = []; selected.clear(); render();
        clearTimeout(searchTimer); searchTimer = setTimeout(rescan, 300);
    });
    main.append(toolbar, fileInput, list); root.append(side, main); document.body.appendChild(root);
    enableMomentumScroll(list); positionStorageManager(); renderTabs(); render();
}
