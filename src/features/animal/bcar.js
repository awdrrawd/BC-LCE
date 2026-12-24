// BCAR+ 共存：兩邊寫同一個部位，同一個事件同時反應會讓畫面互相覆蓋。
// BCAR 會處理某事件時，LCE 讓它做。條件比照 BCAR 的原始碼（開關與比對字樣）。

const PARTS = {
    Ears: {
        enabled: 'earWigglingEnable', emote: 'earEmoteEnable', prefix: 'ears',
        patterns: [/wiggles.*ears/i, /ears.*wiggling/i, /wiggling.*ears/i],
        activities: /^ChatOther-(ItemEars-(Caress|Nibble|Lick|Kiss)|ItemHead-(TakeCare|Pet))$/,
    },
    Tails: {
        enabled: 'tailWaggingEnable', emote: 'tailEmoteEnable', prefix: 'tails',
        patterns: [/wags.*tail/i, /tail.*wagging/i, /wagging.*tail/i],
        activities: /^ChatOther-(ItemTorso-(Caress|MassageHands)|ItemButt-Caress)$/,
    },
    Wings: {
        enabled: 'wingFlappingEnable', prefix: 'wings',
        patterns: [/(flaps|flutters).*wings/i, /wings.*(flapping|fluttering)/i, /(flapping|fluttering).*wings/i, /wings.*(flap|flutter)/i],
    },
};

/** 他人對本人做這個動作時，對應的部位（沿用 BCAR 的清單）；沒有對應回傳 null。 */
export function getAnimTypeFromActivity(content) {
    return Object.keys(PARTS).find(type => PARTS[type].activities?.test(content)) ?? null;
}

/** BCAR 已載入且這個部位設定完整、開啟時的設定，否則 null。 */
function activeBcar(type) {
    if (!globalThis.BCAR_VERSION) return null;
    const settings = globalThis.Player?.BCAR?.bcarSettings;
    const part = PARTS[type];
    const data = settings?.[`${part.prefix}Default`];
    return settings?.[part.enabled] && data?.[`${part.prefix}1`] && data?.[`${part.prefix}2`] ? settings : null;
}

export function bcarHandlesMessage(type, message) {
    const settings = activeBcar(type);
    const part = PARTS[type];
    if (!settings || (part.emote && !settings[part.emote])) return false;
    return part.patterns.some(pattern => pattern.test(message));
}

export function bcarHandlesActivity(type, content) {
    return !!activeBcar(type) && !!PARTS[type].activities?.test(content);
}
