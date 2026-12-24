import { ACCT_KEY, IDB_STORE } from '../core/constants.js';
import { openProfilesDB } from './databases.js';
import { encryptPassword } from './credentials.js';
import { reportOnce } from '../core/diagnostics.js';
export { decryptPassword, encryptPassword, getCryptoKey } from './credentials.js';
export const ACCOUNTS_UPDATED_EVENT = 'lce:accounts-updated';

export async function dbGet(accountName) {
    try { return (await (await openProfilesDB()).get(IDB_STORE, accountName)) ?? null; }
    catch (e) { reportOnce('profile DB read', e); return null; }
}
export async function dbPut(profile) {
    try { await (await openProfilesDB()).put(IDB_STORE, profile); return true; }
    catch (e) { reportOnce('profile DB write', e); return false; }
}
export async function dbDelete(accountName) {
    const key = String(accountName || '').toUpperCase();
    if (!key) return false;
    try { await (await openProfilesDB()).delete(IDB_STORE, key); return true; }
    catch (e) { reportOnce('profile DB delete', e); return false; }
}

/** 清單讀不懂時回傳 null，讓寫入端拒絕覆寫。不另存副本：裡面是帳號與加密密碼。 */
function readAccountList() {
    try {
        const list = JSON.parse(localStorage.getItem(ACCT_KEY) || '[]');
        if (!Array.isArray(list)) throw new TypeError('account list is not an array');
        return list;
    } catch (e) {
        reportOnce('account list parse', e);
        return null;
    }
}
export function loadAccounts() { return readAccountList() ?? []; }
function saveAccounts(list) { localStorage.setItem(ACCT_KEY, JSON.stringify(list)); }

export async function addOrUpdateAccount(accountName, plainPassword) {
    const key       = accountName.toUpperCase();
    const encrypted = await encryptPassword(plainPassword);
    const list      = readAccountList();
    if (!list) throw Object.assign(new Error('account list is unreadable; not overwriting it'), { code: 'account_list_corrupt' });
    const idx       = list.findIndex(a => a.accountName === key);
    if (idx >= 0) list[idx].password = encrypted;
    else list.push({ accountName: key, password: encrypted, addedAt: Date.now() });
    saveAccounts(list);
    return key;
}
export function removeAccount(accountName) {
    const key = String(accountName || '').toUpperCase();
    const list = key && readAccountList();
    if (list) saveAccounts(list.filter(a => a.accountName !== key));
}
