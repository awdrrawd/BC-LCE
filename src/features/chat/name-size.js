import { createHook } from '../../core/hooks.js';
import { getFeature } from '../../core/feature-settings.js';
// ════════════════════════════════════════════════════════════════════════════
// 聊天室玩家名稱大小（chatNameSize，ui 分類，全域共用）
//
// BC R135（#7037「Consolidate the handling of font sizes」）把角色名稱改由
// DrawCharacterName(C, X, Y, Zoom, { canvas, fontSizeZoom }) 繪製，字級為
// Math.floor(30 * fontSizeZoom)，而 DrawCharacter 傳入的 fontSizeZoom 就是角色縮放。
// R134 以前名稱固定 30px；R135 起房內人數一多、角色縮小，名稱也跟著縮小。
//
// 這裡只攔 DrawCharacterName，不碰 DrawCharacter 的其他部分：
//   hidden  → 不畫名稱
//   small / large / max → 把 fontSizeZoom 乘上倍率（再夾在合理字級範圍內）
//   default → 完全交給 BC 原生（不改參數）
// 只作用在聊天室畫面（CurrentScreen === 'ChatRoom'，含角色對話與地圖視圖），
// 其他畫面（登入、私人房、衣櫃預覽…）的名稱維持原生。
// ════════════════════════════════════════════════════════════════════════════

const hook = createHook('chat-name-size');

/** BC 名稱基準字級（px），與 DrawCharacterName 內的 30 一致。 */
const BASE_FONT_PX = 30;
/** 字級下限／上限（px）：避免倍率放大後在單人房蓋過整個角色框，或縮到看不見。 */
const MIN_FONT_PX = 8;
const MAX_FONT_PX = { small: 30, large: 36, max: 44 };

/** 各檔位對 BC 原生 fontSizeZoom 的倍率。hidden / default 不使用倍率。 */
export const NAME_SIZE_SCALE = { small: 0.75, large: 1.5, max: 2 };

/**
 * 依檔位換算新的 fontSizeZoom。default / hidden / 未知值回傳 null（表示不改）。
 * @param {string} mode  chatNameSize 設定值
 * @param {number} base  BC 原本要用的 fontSizeZoom
 */
export function scaleFontSizeZoom(mode, base) {
    const scale = NAME_SIZE_SCALE[mode];
    if (!scale || !Number.isFinite(base) || base <= 0) return null;
    const px = Math.min(MAX_FONT_PX[mode], Math.max(MIN_FONT_PX, BASE_FONT_PX * base * scale));
    return px / BASE_FONT_PX;
}

const inChatRoom = () => typeof CurrentScreen !== 'undefined' && CurrentScreen === 'ChatRoom';

let installed = false;

export function installChatNameSize() {
    if (installed) return;
    installed = true;
    // args = [C, X, Y, Zoom, options?]；options 為 R135 新增，可能是 undefined。
    hook('DrawCharacterName', 0, (args, next) => {
        const mode = getFeature('chatNameSize');
        if (mode === 'default' || !inChatRoom()) return next(args);
        if (mode === 'hidden') return undefined;
        const [C, X, Y, Zoom, options] = args;
        const fontSizeZoom = scaleFontSizeZoom(mode, options?.fontSizeZoom ?? Zoom);
        if (fontSizeZoom === null) return next(args);
        return next([C, X, Y, Zoom, { ...options, fontSizeZoom }]);
    });
}
