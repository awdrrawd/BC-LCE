import { reportOnce } from '../../core/diagnostics.js';
// ════════════════════════════════════════════════════════════════════════════
// BCX 詛咒熱修 —— 核心邏輯（無 hook、無計時器、無 UI）
//
// 背景：BC R133 起改了物品 Craft 的序列化（只留 Name/MemberName/MemberNumber/
// Description/Effects/Private），R134 起屬性壓縮正式啟用（Priority／LayerRotation 等）。
// BCX 的詛咒存的是「穿上當下的原始 Item.Property / Craft」，之後逐 key 比對；
// 新舊格式不同 → BCX 復原 → BC 又改回 → 無限迴圈。
//
// 判斷標準只有一個：把詛咒資料轉成「BC 目前的穩定格式」後，與現有資料不同就是過期。
// 不看日期，R132 / R133 / R134（以及之後 BC 再改格式）走的是同一條路。
//
// 永久修復由 service 透過 BCX 原生匯入處理；本檔只做格式轉換，
// 或（熱修模式）暫時調整身上物品，不直接修改 BCX 存檔。
// ════════════════════════════════════════════════════════════════════════════

export const IGNORED_EFFECTS = ['Lock'];
export const IGNORED_ITEMS = ['SlaveCollar', 'ClubSlaveCollar'];

/** 狀態：none 無詛咒｜ok 已是新格式｜stale 過期｜waiting 暫不處理｜skipped 略過｜error 讀取失敗 */

export const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
const canon = (v) => Array.isArray(v) ? v.map(canon)
    : (v && typeof v === 'object')
        ? Object.fromEntries(Object.keys(v).sort().filter(k => v[k] !== undefined && v[k] !== null).map(k => [k, canon(v[k])]))
        : v;
export const isEqual = (a, b) => JSON.stringify(canon(a ?? {})) === JSON.stringify(canon(b ?? {}));
export const omitNil = (o) => (o && typeof o === 'object') ? Object.fromEntries(Object.entries(o).filter(([, v]) => v != null)) : o;

/**
 * 與 BCX curseMakeSavedProperty(properties, group) 對齊：
 * Effect 濾掉 Lock；衣物類（Category === 'Appearance'）不詛咒 Difficulty；
 * 其餘排除 ValidationModifiableProperties 與 CraftingPropertyExclude。
 */
export function makeSaved(props, group) {
    const ignored = new Set([...ValidationModifiableProperties, ...CraftingPropertyExclude]);
    const result = {};
    if (!props || typeof props !== 'object') return result;
    for (const key of Object.keys(props)) {
        if (key === 'Effect') {
            if (Array.isArray(props.Effect) && props.Effect.every(i => typeof i === 'string')) {
                const effect = props.Effect.filter(i => !IGNORED_EFFECTS.includes(i));
                if (effect.length > 0) result.Effect = effect;
            }
        } else if (key === 'Difficulty' && group?.Category === 'Appearance') {
            continue;
        } else if (!ignored.has(key) && props[key] !== undefined) {
            result[key] = clone(props[key]);
        }
    }
    return result;
}

/** 物品 → BC 的 bundle 往返 → 新物品（BC 重新載入該物品後的最終形式） */
export function bundleRoundtrip(item, character = Player) {
    const bundle = ServerBundledItemFromAppearanceItem(item);
    // 與 ServerAppearanceLoadFromBundle 相同：帶 { C: Player }，延伸物品用玩家本人初始化
    return ServerBundledItemToAppearanceItem(character.AssetFamily, clone(bundle), { C: character });
}

/** 與 BCX ValidationVerifyCraftData 相同；CraftingValidate 會原地改寫傳入物件，所以一律傳複本。 */
export function craftVerify(craft, asset) {
    if (craft === undefined || craft === null || typeof craft !== 'object') return undefined;
    const c = clone(craft);
    const savedErr = console.error, savedWarn = console.warn;
    console.error = () => { }; console.warn = () => { };
    try {
        return CraftingValidate(c, asset, false, false, true) > CraftingStatusType.CRITICAL_ERROR ? c : undefined;
    } catch {
        return undefined;
    } finally {
        console.error = savedErr; console.warn = savedWarn;
    }
}

/** 把儲存的詛咒屬性正規化成 BC 目前架構下的形式 */
export function normalizeStoredProperty(asset, property, character = Player, context = {}) {
    const item = AppearanceItem.fromAsset(asset, { property: makeSaved(property, asset.Group), craft: clone(context.craft), color: clone(context.color), difficulty: context.difficulty });
    if (asset.Extended) ExtendedItemInit(character, item, false, false);
    return makeSaved(bundleRoundtrip(item, character).Property, asset.Group);
}

/** 把儲存的詛咒 craft 正規化成 BC 目前架構 */
export function normalizeStoredCraft(asset, craft, character = Player) {
    if (craft === undefined || craft === null) return undefined;
    const item = AppearanceItem.fromAsset(asset, {});
    item.Craft = clone(craft);
    return craftVerify(bundleRoundtrip(item, character).Craft, asset);
}

export function colorsEqual(asset1, color1, asset2, color2) {
    const c1 = color1 ?? [...asset1.DefaultColor];
    const c2 = color2 ?? [...asset2.DefaultColor];
    return CommonArraysEqual(
        ServerParseColor(asset1, c1, asset1.Group.ColorSchema),
        ServerParseColor(asset2, c2, asset2.Group.ColorSchema),
    );
}

/**
 * 純判斷：給一份詛咒資料（BCX getCurseInfo 的形狀），回傳是否過期，以及過期的是屬性還是 craft。
 * @param {{group:string, asset:object|null, property?:object, craft?:object, curseProperty?:boolean}} info
 * @returns {{group:string,state:'none'|'ok'|'stale'|'skipped'|'error',propStale?:boolean,craftStale?:boolean,from?:object,to?:object,craftFrom?:object,craftTo?:object,detail?:string}}
 */
export function inspectCurseData(groupName, info, character = Player) {
    if (!info || !info.asset) return { group: groupName, state: 'none' };
    let target, craftTarget, craftCurrent;
    try {
        target = info.curseProperty ? normalizeStoredProperty(info.asset, info.property, character, info) : {};
        craftCurrent = craftVerify(info.craft, info.asset);
        craftTarget = normalizeStoredCraft(info.asset, info.craft, character);
    } catch (e) {
        reportOnce('BCX curse data inspection', e);   // detail 只留訊息；stack 在這裡留下
        return { group: groupName, state: 'error', detail: String(e?.message ?? e) };
    }
    if (info.craft != null && (!craftCurrent || !craftTarget)) return { group: groupName, state: 'error', detail: 'craft' };
    const current = makeSaved(info.property, info.asset.Group);
    const propStale = !!info.curseProperty && !isEqual(current, target);
    const craftStale = !isEqual(omitNil(craftCurrent), omitNil(craftTarget));
    if (!propStale && !craftStale) return { group: groupName, state: 'ok' };
    return { group: groupName, state: 'stale', propStale, craftStale, from: current, to: target, craftFrom: craftCurrent, craftTo: craftTarget };
}

/** 讀取 BCX 的詛咒並檢查。api = bcx.getModApi(...) */
export function inspectGroup(api, groupName) {
    let info;
    try { info = api.getCurseInfo(groupName); }
    catch (e) {
        reportOnce('BCX getCurseInfo', e);
        return { group: groupName, state: 'error', detail: String(e?.message ?? e) };
    }
    const result = inspectCurseData(groupName, info);
    return result.state === 'none' ? result : { ...result, info };
}

/**
 * 身上物品是否就是這個詛咒的物品（名稱＋顏色）。
 * 重寫詛咒時 BCX 會重新截取「身上物品」，所以先要確認它沒被換成別的東西。
 */
export function wornItemMatches(info, character = Player) {
    const worn = InventoryGet(character, info.group);
    if (!worn || worn.Asset.Name !== info.asset.Name) return { ok: false, reason: 'item' };
    if (!colorsEqual(worn.Asset, worn.Color, info.asset, info.color)) return { ok: false, reason: 'color' };
    return { ok: true, worn };
}

/**
 * 防繞過：身上物品「轉成新格式後」必須與詛咒資料「轉成新格式後」一致，才允許重寫。
 * 否則 BCX 防迴圈暫停期間被換掉的選項，會被熱修存成新的詛咒內容。
 * - curseProperty = true：比較屬性；false：屬性不受詛咒約束，不比較。
 * - Craft 一律比較。
 * 兩邊都過同一套正規化，單純的新舊格式差異會被抵消，不會誤擋。
 */
export function wornContentMatchesCurse(info, worn, character = Player) {
    try {
        const wornRound = bundleRoundtrip(worn, character);
        if (info.curseProperty) {
            const wornProp = normalizeStoredProperty(worn.Asset, worn.Property, character, { craft: worn.Craft, color: worn.Color, difficulty: worn.Difficulty });
            const curseProp = normalizeStoredProperty(info.asset, info.property, character, info);
            if (!isEqual(wornProp, curseProp)) return { ok: false, reason: 'property' };
        }
        const wornCraft = craftVerify(wornRound.Craft, info.asset);
        const curseCraft = normalizeStoredCraft(info.asset, info.craft, character);
        if (!isEqual(omitNil(wornCraft), omitNil(curseCraft))) return { ok: false, reason: 'craft' };
        return { ok: true };
    } catch (e) {
        reportOnce('BCX curse worn-content check', e);
        return { ok: false, reason: 'unknown', detail: String(e?.message ?? e) };
    }
}

/**
 * 遷就：讓身上物品與詛咒儲存的資料一致（邏輯與 BCX 套用詛咒時相同），BCX 就找不到差異。
 * 不改詛咒本身。回傳是否改動了物品。
 */
export function accommodateGroup(api, groupName) {
    const info = api.getCurseInfo(groupName);
    if (!info || !info.asset || !info.active || IGNORED_ITEMS.includes(info.asset.Name)) return false;
    const worn = InventoryGet(Player, groupName);
    if (!worn || worn.Asset.Name !== info.asset.Name) return false;
    let changed = false;

    if (info.curseProperty) {
        const stored = makeSaved(info.property, info.asset.Group);
        const cur = makeSaved(worn.Property, worn.Asset.Group);
        if (!isEqual(stored, cur)) {
            const prop = worn.Property = worn.Property ?? {};
            for (const key of new Set([...Object.keys(stored), ...Object.keys(cur)])) {
                if (key === 'Effect') continue;
                if (stored[key] === undefined) delete prop[key]; else prop[key] = clone(stored[key]);
            }
            const keepLock = Array.isArray(prop.Effect) ? prop.Effect.filter(e => IGNORED_EFFECTS.includes(e)) : [];
            const effects = [...(stored.Effect ?? []), ...keepLock];
            if (effects.length > 0) prop.Effect = effects; else delete prop.Effect;
            changed = true;
        }
    }

    const craftOld = craftVerify(info.craft, info.asset);
    const craftNew = craftVerify(worn.Craft, worn.Asset);
    if (!isEqual(omitNil(craftOld), omitNil(craftNew))) {
        if (craftOld === undefined) delete worn.Craft;
        else worn.Craft = clone(craftOld);
        changed = true;
    }
    return changed;
}

