import * as core from './bcx-curse-core.js';

const repairing = new Set();
export const isRepairing = group => repairing.has(group);
const object = value => value && typeof value === 'object' && !Array.isArray(value);
export function getApi() {
    if (!window.bcx || typeof Player === 'undefined' || !Player?.MemberNumber) throw new Error('hf_no_bcx');
    return window.bcx.getModApi('Liko - LCE');
}
export const targetId = character => character === Player ? 'Player' : character.MemberNumber;

export function parseExport(text) {
    let data;
    try {
        if (typeof text !== 'string') throw new Error();
        text = text.trim();
        if (!text.startsWith('{')) text = LZString.decompressFromBase64(text);
        data = JSON.parse(text);
    } catch { throw new Error('hf_bad_export'); }
    if (!object(data) || data.__bcxExport !== 1 || !object(data.cursesCurrent?.conditions) || !object(data.cursesCurrent?.categoryConfig)) throw new Error('hf_bad_export');
    // Keep the native envelope, but never include another category in the backup.
    return { __bcxExport: 1, cursesCurrent: data.cursesCurrent };
}

export async function exportCurses(api, character) {
    const text = await api.sendQuery('export_import_do_export', { category: 'cursesCurrent', compress: false }, targetId(character));
    return parseExport(text);
}

export async function downloadBackup(data, character, api = getApi(), cancelled = () => false) {
    // Match BCX's default export UI: download its compressed string verbatim.
    const text = await api.sendQuery('export_import_do_export', { category: 'cursesCurrent', compress: true }, targetId(character));
    if (cancelled()) return;
    if (typeof text !== 'string' || !/^[A-Za-z0-9+/]+={0,3}$/.test(text)) throw new Error('hf_bad_export');
    if (!core.isEqual(parseExport(text), data)) throw new Error('hf_result_changed');
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `BCX-curses-${character.MemberNumber}-${new Date().toISOString().replace(/[:.]/g, '-')}.txt`;
    document.body.appendChild(link);
    try { link.click(); } finally { link.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000); }
}

function fromExport(character, group, data) {
    if (data === null) return null;
    if (!object(data) || typeof data.Name !== 'string') throw new Error('hf_bad_export');
    const asset = AssetGet(character.AssetFamily, group, data.Name);
    if (!asset) throw new Error('hf_unknown_asset');
    return { group, asset, color: data.Color, property: data.Property, difficulty: data.Difficulty, craft: data.Craft, curseProperty: !!data.curseProperty };
}

// BCX requires all three curse permissions for native category import, even
// when only one slot needs repair. Export permission is checked by BCX itself.
const IMPORT_PERMISSIONS = ['curses_global_configuration', 'curses_normal', 'curses_limited'];

export async function scan(api, character = Player) {
    const target = targetId(character);
    const [categoryResult, exported, ...permissions] = await Promise.allSettled([
        api.sendQuery('conditionsGet', 'curses', target),
        exportCurses(api, character),
        ...IMPORT_PERMISSIONS.map(p => api.sendQuery('permissionAccess', p, target)),
    ]);
    const category = categoryResult.status === 'fulfilled' && object(categoryResult.value?.conditions) && object(categoryResult.value?.limits) ? categoryResult.value : null;
    const source = exported.status === 'fulfilled' ? exported.value.cursesCurrent : null;
    if (!source && character !== Player) throw new Error('hf_export_required');
    const mayImport = !!source && !!category && permissions.every(p => p.status === 'fulfilled' && p.value === true);
    const names = source ? Object.keys(source.conditions) : AssetGroup.filter(g => g.Family === character.AssetFamily).map(g => g.Name);
    const results = [];
    for (const group of names) {
        const raw = source?.conditions[group]?.data;
        const info = source ? fromExport(character, group, raw) : api.getCurseInfo(group);
        if (!info?.asset && category?.conditions[group]?.data) throw new Error('hf_unknown_asset');
        const result = core.inspectCurseData(group, info, character);
        if (result.state === 'none') continue;
        if (result.state !== 'ok' && result.state !== 'stale') throw new Error('hf_unknown');
        const permission = mayImport && [0, 1].includes(category.limits[group] ?? 0);
        results.push({ ...result, info, raw: core.clone(raw), permission, reason: permission ? null : 'permission' });
    }
    if (!category && !results.length) throw new Error('hf_unknown');
    return { results, stale: results.filter(r => r.state === 'stale'), fixable: results.filter(r => r.state === 'stale' && r.permission), source };
}

/** Build a native BCX envelope; only stale Property/Craft fields may change. */
export function prepareImport(report) {
    if (!report.source) throw new Error('hf_export_required');
    const data = { __bcxExport: 1, cursesCurrent: core.clone(report.source) };
    for (const row of report.fixable) {
        const raw = data.cursesCurrent.conditions[row.group].data;
        if (row.propStale) raw.Property = core.clone(row.to);
        if (row.craftStale) {
            if (row.craftTo === undefined) delete raw.Craft;
            else raw.Craft = core.clone(row.craftTo);
        }
    }
    // BCX normalises these metadata cases during import. Refuse instead of
    // silently changing settings outside the requested Property/Craft repair.
    const emptyOr = r => r?.orLogic && !(r.room || r.roomName || r.role || r.player);
    if (emptyOr(data.cursesCurrent.categoryConfig.requirements)) throw new Error('hf_import_unsafe');
    for (const entry of Object.values(data.cursesCurrent.conditions)) {
        if ((entry.timerRemove && !entry.active) || emptyOr(entry.requirements)) throw new Error('hf_import_unsafe');
        const raw = entry.data;
        if (!raw) continue;
        if (typeof raw.curseProperty !== 'boolean' || (raw.itemRemove !== undefined && raw.itemRemove !== true) || Object.keys(raw).some(k => !['Name', 'Color', 'Difficulty', 'Property', 'Craft', 'curseProperty', 'itemRemove'].includes(k))) throw new Error('hf_import_unsafe');
    }
    return data;
}

/** One native import for the full snapshot, never one partial category per slot. */
export async function repairAll(api, character, original, cancelled = () => false, beforeImport = null) {
    const fresh = await scan(api, character);
    if (cancelled()) return 'cancelled';
    if (!core.isEqual(original.source, fresh.source)) return 'changed';
    if (!fresh.fixable.length) return fresh.stale.length ? 'blocked' : 'ok';
    if (!core.isEqual(original.fixable.map(r => r.group), fresh.fixable.map(r => r.group))) return 'changed';
    const payload = prepareImport(fresh);
    // The same normalisation must be stable before any write is attempted.
    for (const row of fresh.fixable) {
        const info = fromExport(character, row.group, payload.cursesCurrent.conditions[row.group].data);
        if (core.inspectCurseData(row.group, info, character).state !== 'ok') throw new Error('hf_unknown');
    }
    // The backup is the exact pre-import native snapshot, not a second format.
    if (beforeImport) await beforeImport({ __bcxExport: 1, cursesCurrent: core.clone(fresh.source) });
    if (cancelled()) return 'cancelled';
    // Do not overwrite edits made during the confirmation / backup operation.
    const latest = await exportCurses(api, character);
    if (cancelled()) return 'cancelled';
    if (!core.isEqual(latest.cursesCurrent, fresh.source)) return 'changed';
    for (const row of fresh.fixable) if (character === Player) repairing.add(row.group);
    try {
        const response = await api.sendQuery('export_import_do_import', { category: 'cursesCurrent', data: JSON.stringify(payload) }, targetId(character));
        // BCX may report partial errors followed by Done!; do not treat that as success.
        const after = await exportCurses(api, character);
        if (!core.isEqual(after, payload)) return 'unresolved';
        return typeof response === 'string' && response.trim() === 'Done!' ? 'fixed' : 'refused';
    } finally {
        for (const row of fresh.fixable) if (character === Player) repairing.delete(row.group);
    }
}
