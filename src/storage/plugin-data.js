// ════════════════════════════════════════════════════════════════════════════
// 插件搜尋的 IndexedDB 層：依「資料庫名稱」列出、備份、套用、刪除。
// JSON 放不下 Blob / Date / Map 等型別，所以用 { $t } 標記編碼；遇到無法忠實
// 保存的型別（例如 CryptoKey）直接丟錯，不產生殘缺的備份。
// ════════════════════════════════════════════════════════════════════════════
import { openDB } from 'idb';

const OPEN_TIMEOUT = 8000;
export const MIN_QUERY = 2;

export function matchesPlugin(name, query) {
    const needle = String(query ?? '').trim().toLocaleLowerCase();
    return needle.length >= MIN_QUERY && String(name).toLocaleLowerCase().includes(needle);
}

const tagOf = value => Object.prototype.toString.call(value).slice(8, -1);

function toBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(binary);
}

function fromBase64(text) {
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
}

export async function encodeValue(value, path = new Set()) {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
    if (value === undefined) return { $t: 'undefined' };
    if (typeof value === 'number') return Number.isFinite(value) && !Object.is(value, -0) ? value : { $t: 'number', v: Object.is(value, -0) ? '-0' : String(value) };
    if (typeof value === 'bigint') return { $t: 'bigint', v: String(value) };
    const tag = tagOf(value);
    if (tag === 'Date') return { $t: 'date', v: Number.isNaN(value.getTime()) ? null : value.getTime() };
    if (tag === 'RegExp') return { $t: 'regexp', v: value.source, flags: value.flags };
    if (tag === 'ArrayBuffer') return { $t: 'buffer', v: toBase64(value) };
    if (ArrayBuffer.isView(value)) return { $t: 'view', kind: tag, v: toBase64(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength)) };
    if (tag === 'Blob' || tag === 'File') return { $t: 'blob', type: value.type, v: toBase64(await value.arrayBuffer()) };
    if (!['Object', 'Array', 'Map', 'Set'].includes(tag)) throw new TypeError(`Unsupported value type: ${tag}`);
    if (path.has(value)) throw new TypeError('Unsupported value type: circular reference');
    path.add(value);
    const next = item => encodeValue(item, path);
    let result;
    if (tag === 'Array') {
        result = [];
        for (const item of value) result.push(await next(item));
    } else if (tag === 'Set') {
        result = { $t: 'set', v: await next([...value]) };
    } else if (tag === 'Map') {
        result = { $t: 'map', v: await next([...value]) };
    } else {
        const entries = [];
        for (const [key, item] of Object.entries(value)) entries.push([key, await next(item)]);
        const object = Object.fromEntries(entries);
        result = Object.hasOwn(object, '$t') ? { $t: 'object', v: object } : object;
    }
    path.delete(value);
    return result;
}

const VIEWS = { Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array, DataView };
if (typeof BigInt64Array !== 'undefined') Object.assign(VIEWS, { BigInt64Array, BigUint64Array });

function decodeObject(object) {
    const result = {};
    for (const [key, item] of Object.entries(object)) {
        Object.defineProperty(result, key, { value: decodeValue(item), writable: true, enumerable: true, configurable: true });
    }
    return result;
}

export function decodeValue(value) {
    if (Array.isArray(value)) return value.map(decodeValue);
    if (!value || typeof value !== 'object') return value;
    if (!Object.hasOwn(value, '$t')) return decodeObject(value);
    switch (value.$t) {
        case 'undefined': return undefined;
        case 'number': return Number(value.v);
        case 'bigint': return BigInt(value.v);
        case 'date': return new Date(value.v ?? NaN);
        case 'regexp': return new RegExp(value.v, value.flags);
        case 'buffer': return fromBase64(value.v).buffer;
        case 'view': {
            const View = Object.hasOwn(VIEWS, value.kind) && VIEWS[value.kind];
            if (!View) throw new TypeError('Invalid backup value');
            return new View(fromBase64(value.v).buffer);
        }
        case 'blob': return new Blob([fromBase64(value.v)], { type: value.type });
        case 'set': return new Set(decodeValue(value.v));
        case 'map': return new Map(decodeValue(value.v));
        case 'object': return decodeObject(value.v);
        default: throw new TypeError('Invalid backup value');
    }
}

// 別的分頁或插件卡著版本變更時，open 會永遠排隊；逾時就回報，不讓面板無聲卡住。
function open(name, version, options = {}) {
    let timedOut = false;
    let timer;
    const opening = openDB(name, version, { ...options, blocking(_old, _new, event) { event.target.close(); } });
    return Promise.race([
        opening.then(db => { if (timedOut) db.close(); return db; }),
        new Promise((_, reject) => { timer = setTimeout(() => { timedOut = true; reject(new Error('Database is busy; reload the page')); }, OPEN_TIMEOUT); }),
    ]).finally(() => clearTimeout(timer));
}

export const canListDatabases = () => typeof indexedDB !== 'undefined' && typeof indexedDB.databases === 'function';

async function databaseNames() {
    return (await indexedDB.databases()).map(info => info.name).filter(Boolean);
}

/** @returns {Promise<{name:string, records:number|null}[]>} records 為 null 代表讀不到 */
export async function findDatabases(query) {
    if (!canListDatabases()) return [];
    const found = [];
    for (const name of (await databaseNames()).filter(name => matchesPlugin(name, query)).sort()) {
        let db;
        try {
            db = await open(name);
            let records = 0;
            for (const store of db.objectStoreNames) records += await db.count(store);
            found.push({ name, records });
        } catch (error) {
            console.warn('[LCE] IndexedDB scan failed:', name, error);
            found.push({ name, records: null });
        } finally { db?.close(); }
    }
    return found;
}

export async function exportDatabase(name) {
    // 不帶版本開啟不存在的庫會憑空建立空庫，所以先確認它還在
    if (!(await databaseNames()).includes(name)) throw new Error(`Database not found: ${name}`);
    const db = await open(name);
    try {
        const names = [...db.objectStoreNames];
        let raw = [];
        if (names.length) {
            // 同一個唯讀交易讀完全部，得到一致的快照
            const tx = db.transaction(names, 'readonly');
            raw = await Promise.all(names.map(async storeName => {
                const store = tx.objectStore(storeName);
                const [keys, values, indexes] = await Promise.all([
                    store.getAllKeys(), store.getAll(),
                    [...store.indexNames].map(indexName => {
                        const index = store.index(indexName);
                        return { name: indexName, keyPath: index.keyPath, unique: index.unique, multiEntry: index.multiEntry };
                    }),
                ]);
                return { name: storeName, keyPath: store.keyPath, autoIncrement: store.autoIncrement, indexes, keys, values };
            }));
            await tx.done;
        }
        const stores = [];
        for (const { keys, values, ...schema } of raw) {
            const records = [];
            for (let i = 0; i < keys.length; i++) records.push([await encodeValue(keys[i]), await encodeValue(values[i])]);
            stores.push({ ...schema, records });
        }
        return { name, version: db.version, stores };
    } finally { db.close(); }
}

export function validateDatabase(data) {
    const valid = data && typeof data.name === 'string' && data.name && Number.isInteger(data.version) && data.version > 0
        && Array.isArray(data.stores) && data.stores.every(store => store && typeof store.name === 'string'
            && Array.isArray(store.indexes) && Array.isArray(store.records) && store.records.every(record => Array.isArray(record) && record.length === 2));
    if (!valid) throw new TypeError('Invalid database backup');
}

function decodeStores(data) {
    return data.stores.map(store => ({ ...store, records: store.records.map(([key, value]) => [decodeValue(key), decodeValue(value)]) }));
}

async function putRecords(tx, stores) {
    const requests = [];
    try {
        for (const { name, keyPath, records } of stores) {
            const store = tx.objectStore(name);
            for (const [key, value] of records) requests.push(keyPath === null ? store.put(value, key) : store.put(value));
        }
    } catch (error) {
        requests.forEach(request => request.catch(() => {}));
        tx.done.catch(() => {});
        tx.abort();
        throw error;
    }
    await Promise.all([...requests, tx.done]);
}

/**
 * 套用備份：同鍵覆蓋、其餘保留。庫不存在才依備份重建。
 * 絕不升級現有資料庫的版本 —— 原插件仍用舊版本號開啟，升級會讓它直接 VersionError。
 */
export async function importDatabase(data) {
    validateDatabase(data);
    const stores = decodeStores(data);
    if (!canListDatabases()) throw new Error('indexedDB.databases() is unavailable');
    if (!(await databaseNames()).includes(data.name)) {
        let writing;
        const db = await open(data.name, data.version, {
            upgrade(created, _old, _new, tx) {
                for (const schema of stores) {
                    const options = { autoIncrement: schema.autoIncrement };
                    if (schema.keyPath !== null) options.keyPath = schema.keyPath;
                    const store = created.createObjectStore(schema.name, options);
                    for (const index of schema.indexes) store.createIndex(index.name, index.keyPath, { unique: index.unique, multiEntry: index.multiEntry });
                }
                writing = putRecords(tx, stores);
                writing.catch(() => {});
            },
        });
        try { await writing; } finally { db.close(); }
        return;
    }
    const db = await open(data.name);
    try {
        if (!stores.length) return;
        for (const schema of stores) {
            if (!db.objectStoreNames.contains(schema.name)) throw new Error(`Store missing in ${data.name}: ${schema.name}`);
        }
        const tx = db.transaction(stores.map(store => store.name), 'readwrite');
        for (const schema of stores) {
            const current = tx.objectStore(schema.name);
            if (JSON.stringify(current.keyPath) !== JSON.stringify(schema.keyPath)) {
                tx.done.catch(() => {}); tx.abort();
                throw new Error(`Store layout differs in ${data.name}: ${schema.name}`);
            }
        }
        await putRecords(tx, stores);
    } finally { db.close(); }
}

/**
 * 先清空所有資料（立即生效），再刪除資料庫本身。
 * @returns {Promise<'deleted'|'pending'>} pending：有連線沒關，重新載入頁面後才會移除空庫
 */
export async function removeDatabase(name) {
    if (!(await databaseNames()).includes(name)) return 'deleted';
    const db = await open(name);
    try {
        const names = [...db.objectStoreNames];
        if (names.length) {
            const tx = db.transaction(names, 'readwrite');
            await Promise.all([...names.map(store => tx.objectStore(store).clear()), tx.done]);
        }
    } finally { db.close(); }
    return new Promise((resolve, reject) => {
        const request = indexedDB.deleteDatabase(name);
        request.onsuccess = () => resolve('deleted');
        request.onblocked = () => resolve('pending');
        request.onerror = () => reject(request.error);
    });
}
