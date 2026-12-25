// bcModSdk 由 Bondage Club 本體提供（index.html 同步載入 Scripts/lib/bcmodsdk.min.js，R128 起），
// LCE 不再內嵌副本。這個模組只負責以 LCE 的身分註冊，讓其他模組共用同一個 modApi。
import { MOD_VER } from './core/constants.js';

// 重複載入時 registerMod 會丟例外，故先偵測旗標，已載入就回傳 noop API。
window.Liko = window.Liko ?? {};
export const LCE_ALREADY_LOADED = !!(window.Liko.LCE && window.Liko.LCE.version);

const bcModSdk = window.bcModSdk;
if (!bcModSdk) throw new Error('[LCE] bcModSdk not found; Bondage Club R128 or newer is required.');

const existingLceMod = bcModSdk.getModsInfo?.().find(mod => mod.name === 'Liko - LCE');
if (existingLceMod) {
  console.warn('🐈‍⬛ [LCE] Already registered with Mod SDK, aborting duplicate init.');
  throw new Error('[LCE] Duplicate Mod SDK registration prevented.');
}

const modApi = LCE_ALREADY_LOADED ? createNoopModApi() : bcModSdk.registerMod({
      name: 'Liko - LCE',
      fullName: 'Liko Club Extensions',
      version: MOD_VER,
      repository: 'https://github.com/awdrrawd/BC-LCE',
  }, { allowReplace: false });

function createNoopModApi() {
  return {
    unload: () => {},
    hookFunction: () => () => {},
    callOriginal: () => undefined,
    patchFunction: () => {},
    removePatches: () => {},
    getOriginalHash: () => '',
  };
}

export default modApi;
