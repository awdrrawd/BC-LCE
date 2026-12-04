// 哪些圖示可以上色（移植 Themed utilities/drawing.ts 的 _Image 名單）：
// 角色素材、背景、場景圖不能碰；本身已有配色的圖示也排除。
// R132 起官方移除了 Icons/Small/，原本在 Small 底下的圖示（ColorBlocked / ColorChange / ColorChangeMulti /
// Naked / Use / YouTube）一律改用 Icons/ 根目錄的同名檔，白名單也跟著改路徑。
// R133 把表情與活動圖示從 Assets/Female3DCG/ 搬到 Icons/Expressions/、Icons/Activity/，
// 它們原本就在上面的排除範圍內，所以新路徑也要排除。
// 地圖房（ChatRoomMapView）的地板/牆/物件/霧效是 Assets/Map/ 下的場景圖，
// 以字串網址交給 DrawImageEx，不排除的話會全部被染成強調色。
// Icons/Previews/ 是物品方塊右下角的徽章（官方鎖、ECHO、SCE…）。Dialog 的 HTML 按鈕走 ElementButton._ParseIcons，
// 本來就不會被染色；Appearance 畫面是 canvas 的 DrawPreviewIcons → DrawImageResize(字串路徑)，
// 不排除的話會被染成強調色，造成兩個畫面不一致。整個資料夾排除 = 兩邊都不染。
const CANVAS_NO_PREFIX = ['Assets/Female3DCG/', 'Assets/Map/', 'Backgrounds/', 'Icons/Struggle/', 'Icons/LARP/', 'Icons/MagicBattle/', 'Icons/Expressions/', 'Icons/Activity/', 'Icons/Previews/', 'Screens/', 'http'];
const HTML_NO_PREFIX = [...CANVAS_NO_PREFIX, 'data:'];

const BASE_NO_FILES = [
    'Icons/Accept.png', 'Icons/Activity.png', 'Icons/Arousal.png', 'Icons/Audio.png', 'Icons/BlindToggle2.png',
    'Icons/Cancel.png', 'Icons/Cell.png', 'Icons/Checked.png', 'Icons/ClubCard.png', 'Icons/Controller.png',
    'Icons/Crafting.png', 'Icons/Exit.png', 'Icons/Explore.png', 'Icons/Gavel.png', 'Icons/Gender.png',
    'Icons/Infiltration.png', 'Icons/Lock.png', 'Icons/LockMenu.png', 'Icons/MagicSchool.png', 'Icons/Online.png',
    'Icons/Platform.png', 'Icons/Poker.png', 'Icons/Search.png', 'Icons/Security.png', 'Icons/ServiceBell.png',
    'Icons/Title.png', 'Icons/Use.png', 'Icons/Logo.png', 'Icons/WinkNone.png', 'Icons/Color.png', 'Icons/ColorChange.png',
    'Icons/ColorChangeMulti.png', 'Icons/ColorBlocked.png', 'Icons/Naked.png', 'Icons/YouTube.png',
];
// 更衣室 Appearance 的「無法改色」圖示（Icons/ColorBlocked.png）與 AEE 更衣室的三顆來源過濾鈕
// （BC Logo、ECHO 漢堡、SCE）本身已有配色，不可被主題強調色蓋掉。
// BC Logo 用檔案白名單（Icons/Logo.png）；ECHO 的圖示是內嵌 data URL，用開頭特徵比對；
// SCE 的備援路徑 Icons/Previews/SCE.png 已在 CANVAS_NO_PREFIX 內。
// 其他擴充的 data/blob 圖示可用 registerNoColorizeImage() 登記（見 LCE.registerNoColorizeImage）。
const NO_DATA_PREFIXES = [
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADIAAAAyCAYAAAAeP4ixAAAACXBIWXMAAAsTAAALEwEAmpwYAAAJFUlEQVRoge2aSYwdRxnHf19Vb2+Z1Us8HsfETgyIcAAEYVFQpBwSgsSBEzc4cCAIzuHCgXPEcgEUbogryjlSJCIkFCJCFCABidhDEiWxPTO2M/Pmbf26u+rjUD',
];
const extraNoColorize = new Set();
/** 登記一張不要染色的圖（完整字串比對，data/blob/路徑皆可）。回傳 true 表示有新增。 */
export function registerNoColorizeImage(src) {
    if (typeof src !== 'string' || !src || extraNoColorize.has(src)) return false;
    extraNoColorize.add(src);
    return true;
}
const CANVAS_NO_FILES = new Set(BASE_NO_FILES);
const HTML_NO_FILES = new Set([
    ...BASE_NO_FILES,
    'Icons/Information.svg', 'Icons/CaretUp.svg', 'Icons/cross.svg',
    'Icons/RoomTypeNormal.svg', 'Icons/RoomTypeHybrid.svg', 'Icons/RoomTypeMap.svg',
    'Icons/Female.svg', 'Icons/Gender.svg', 'Icons/Male.svg',
]);

function canColorize(src, prefixes, files) {
    if (typeof src !== 'string' || !src) return false;
    // Preserve the original renderer-specific policy: canvas may receive generated
    // data/blob images, while HTML excludes data URLs through HTML_NO_PREFIX.
    if (src.startsWith('//')) return false;
    if (extraNoColorize.has(src)) return false;
    if (src.startsWith('data:') && NO_DATA_PREFIXES.some(p => src.startsWith(p))) return false;
    src = src.split(/[?#]/, 1)[0].replace(/^(?:\.\/)+/, '');
    if (prefixes.some(p => src.startsWith(p))) return false;
    if (files.has(src)) return false;
    return true;
}
export const doColorizeImage     = (src) => canColorize(src, CANVAS_NO_PREFIX, CANVAS_NO_FILES);
export const doColorizeHTMLImage = (src) => canColorize(src, HTML_NO_PREFIX, HTML_NO_FILES);
