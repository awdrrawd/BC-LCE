import { runSafely } from './core/lifecycle.js';
import { getHookFailures } from './core/hooks.js';
// ════════════════════════════════════════════════════════════════════════════
// Liko Club Extensions (LCE) — 進入點
// 職責：重複載入防護、安裝各功能模組、等待 BC 核心後初始化、掛載公開 API。
// 各功能模組各自管理自己的鉤子（與可選的卸載）；main 只負責依序安裝與串接，
// 且每一步都用 safe() 包起來 —— 單一模組失敗不連累其他。
// ════════════════════════════════════════════════════════════════════════════

import { LCE_ALREADY_LOADED } from './modsdk.js';
import { MOD_VER, LOG } from './core/constants.js';
import { reloadSettings } from './core/state.js';
import { refreshI18n } from './core/i18n.js';
import { getCryptoKey } from './storage/credentials.js';
import { captureAndSaveProfile } from './loginpage/profile-capture.js';
import { loadFeatureSettings, postFeatureSettings, getFeature, setFeature, fSettings, initGlobalFeatures } from './core/feature-settings.js';
import { registerNoColorizeImage } from './features/theme/image-policy.js';
import { Theme, isThemeEnabled, getMainColor, getAccentColor, getTextColor, getPalette, isDarkTheme } from './core/theme-api.js';
import { installSettingsPage } from './settings/settings-page.js';
import { installCommander } from './commands/commander.js';
import { applyTheme, installThemeEngine } from './features/theme/index.js';
import { installThemeFont } from './features/theme/theme-font.js';
import { installSafeword } from './features/safety/safeword.js';
import { installBehaviors } from './features/behaviors.js';
import { installProfile } from './features/social/profile.js';
import { installChat } from './features/chat/index.js';
import { installChatAugments } from './features/chat/chat-augments.js';
import { installChatScrollFreeze } from './features/chat/chat-scroll-freeze.js';
import { installChatNameSize } from './features/chat/name-size.js';
import { installWhisperTarget } from './features/chat/whisper-target.js';
import { installPendingMessages } from './features/chat/pending-messages.js';
import { installFriendPresence } from './features/social/friend-presence.js';
import { installLocalMessages } from './features/chat/local-messages.js';
import { installUiColors } from './features/theme/ui-colors.js';
import { installWelcome } from './features/social/welcome.js';
import { installHello } from './features/social/hello.js';
import { installBadges } from './features/social/badges.js';
import { installInfoSheetLayout } from './features/social/info-sheet-layout.js';
import { installAddonDialog } from './features/social/addon-dialog.js';
import { installPastProfiles } from './features/social/past-profiles.js';
import { installInstantMessenger } from './features/messenger/index.js';
import { installCharTalk } from './features/expressions/char-talk.js';
import { installAntiGarble } from './features/chat/anti-garble.js';
import { installArousal } from './features/expressions/arousal.js';
import { installPerformance } from './features/performance/index.js';
import { installCheats } from './features/safety/cheats.js';
import { installMisc } from './features/misc.js';
import { installHideProfileNames } from './features/hide-profile-names.js';
import { installBcxCurseHotfix, bcxCurseHotfixApi } from './features/hotfix/bcx-curse.js';
import { installBcxSeeingWhitelistHotfix } from './features/hotfix/bcx-seeing-whitelist.js';
import { installEchoMouthPull } from './features/echo-mouth-pull.js';
import { installChatQol, installPetsuitSync } from './features/chat-qol.js';
import { installAnimalAnimations } from './features/animal/index.js';
import { FaceCache } from './features/expressions/face-cache.js';
import { installRegionSwitch } from './features/region-switch.js';
import { installHiddenArousal } from './features/expressions/hidden-arousal.js';
import { installWardrobe } from './features/wardrobe/index.js';
import { installLayeringHide } from './features/wardrobe/layering-hide.js';
import { installRelogin, debugRelogSnapshot } from './features/safety/relogin.js';
import {
    installExpressions, isExpressionEngineStarted, debugExpressions,
    getExpressionQueue, getExpressionHookOrder, faceComponents,
} from './features/expressions/index.js';
import { ArousalExpressionStages, EventExpressions, ActivityTriggers } from './features/expressions/data.js';
import { installVertical, Vertical } from './features/vertical/index.js';
import { injectLoginStyles } from './loginpage/styles.js';
import { refreshAccounts } from './loginpage/account-carousel.js';
import { installLoginPage, teardownLoginPage } from './loginpage/index.js';
import { ensureAddonManagersVisible } from './loginpage/bc.js';
import { isWceLoaded, isWceFeatureEnabled, shouldLceHandle, waitForWceReady, WCE_OVERLAPS } from './core/wce-compat.js';
import { normalizeOrigin, getTrustedOrigins, isOriginTrusted, isTrustedOrigin, addTrustedOrigin, removeTrustedOrigin, requestOriginTrust, sessionCustomOrigins } from './features/trusted-domains.js';

const TrustedImageOrigins = Object.freeze({
    normalize: normalizeOrigin,
    list: getTrustedOrigins,
    isPermanentlyTrusted: isOriginTrusted,
    isSessionTrusted(value) {
        const origin = normalizeOrigin(value);
        return !!origin && sessionCustomOrigins.get(origin) === 'allowed';
    },
    isTrusted: isTrustedOrigin,
    addPermanent: addTrustedOrigin,
    removePermanent: removeTrustedOrigin,
    request: requestOriginTrust,
});

// 重複載入防護：已載入就直接結束（loader 也有前置檢查，這裡才是真正的旗標擁有者）。
window.Liko = window.Liko ?? {};
if (LCE_ALREADY_LOADED) {
    console.warn('🐈‍⬛ [LCE] ⚠️ Already loaded, skipping duplicate init.');
} else {
    window.Liko.LCE = window.Liko.LCE ?? {};
    window.Liko.LCE.version = MOD_VER;

    // 逐步初始化：單一步驟丟例外只記警告並跳過，不會連累後面的模組
    //（原本全部擠在一個 .then() 裡，任一個 throw 就整串中斷，一顆壞掉半個插件就黑了）。
    const safe = runSafely;

    // ── 登入前就要就緒的（登入頁的版面/染色/FUSAM 都吃這些） ──
    // initGlobalFeatures / installUiColors 必須在 installLoginPage 之前：登入頁第一次套版就要讀得到
    // 全域設定與 --lce-login-accent，晚一步第一幀會閃 fallback 色。
    safe('全域設定', initGlobalFeatures);
    safe('介面配色', installUiColors);
    safe('外掛管理器置頂', ensureAddonManagersVisible); // FUSAM／PCM 在登入頁和遊戲內都蓋過 LCE 浮層
    safe('登入頁', installLoginPage);

    // 等待 BC 核心就緒。globals 幾乎都在腳本執行後的頭一兩秒內出現，所以採兩段式輪詢：
    // 前 1.5 秒用 50ms 密集探測（抓到就馬上往下走，把首屏延遲壓到最短），之後退成 300ms
    // 疏探直到約 60 秒上限。這比固定 150ms 快取到、又大幅減少長時間等待時的 timer 次數。
    const bcReady = () => typeof Player !== 'undefined' && typeof CurrentScreen !== 'undefined';
    (function waitForBC(elapsed = 0) {
        if (!bcReady()) {
            if (elapsed >= 60000) { console.warn(LOG, '等待 BC 核心逾時，插件停止初始化'); return; }
            const step = elapsed < 1500 ? 50 : 300;
            setTimeout(() => waitForBC(elapsed + step), step);
            return;
        }

        safe('登入頁樣式', injectLoginStyles);
        // 圖示染色在 ElementButton.Create 當下執行，不能等 WCE 才掛 hook。
        // 色盤已由第一階段全域設定提供；此處只安裝主題 hook，套用仍在帳號設定載入後。
        safe('主題引擎', installThemeEngine);
        getCryptoKey().catch(e => console.warn(LOG, '加密系統初始化失敗:', e));

        // 功能設定：等帳號就緒 → 載入 → 依序安裝各功能（每步各自 try/catch）。
        // 登入頁的全域設定（lce_settings）不受影響，仍可在未登入時運作。
        loadFeatureSettings()
            .then(async () => {
                // 帳號設定就緒即安裝獨立功能。混合模組若所有重疊行為都在執行時
                // 判斷 WCE，也可立即掛 hook，不能讓整個模組的獨有功能跟著等待。
                const immediateSteps = [
                    ['主題字型', installThemeFont],
                    ['設定頁', installSettingsPage],
                    ['設定副作用', postFeatureSettings],
                    ['行為', installBehaviors],
                    ['聊天', installChat],
                    ['聊天室名稱大小', installChatNameSize],
                    ['安全詞保留權限', installSafeword],
                    ['信息凍結', installChatScrollFreeze],
                    ['本地訊息', installLocalMessages],
                    ['歡迎訊息', installWelcome],
                    ['打招呼', installHello],
                    ['徽章', installBadges],
                    ['資料頁舊式版面', installInfoSheetLayout],
                    ['對話選單插件查詢', installAddonDialog],
                    ['角色對話', installCharTalk],
                    ['慾望', installArousal],
                    ['效能', installPerformance],
                    ['雜項', installMisc],
                    ['個人頁面隱藏名稱', installHideProfileNames],
                    ['BCX 詛咒熱修', installBcxCurseHotfix],
                    ['BCX 視覺白名單熱修', installBcxSeeingWhitelistHotfix],
                    ['Echo 嘴部牽引', installEchoMouthPull],
                    ['聊天互動', installChatQol],
                    ['寵物服同步', installPetsuitSync],
                    ['動物動畫', installAnimalAnimations],
                    ['區域切換', installRegionSwitch],
                    ['隱藏興奮條', installHiddenArousal],
                    ['直式版面', installVertical],
                    ['套用主題', applyTheme],
                ];
                for (const [label, fn] of immediateSteps) safe(label, fn);

                // 僅共存模組等待；WCE 已就緒立即繼續，否則最多 3 秒。
                // 等待不是關閉 LCE：各模組仍依 WCE 即時功能開關決定是否接手。
                await waitForWceReady();
                const sharedSteps = [
                    ['指令', installCommander],
                    ['個人檔案', installProfile],
                    ['聊天嵌入', installChatAugments],
                    ['私聊對象自動解除', installWhisperTarget],
                    ['待送訊息', installPendingMessages],
                    ['好友上下線', installFriendPresence],
                    ['歷史檔案', installPastProfiles],
                    ['即時通訊', installInstantMessenger],
                    ['防亂碼', installAntiGarble],
                    ['作弊/反作弊', installCheats],
                    ['衣櫃', installWardrobe],
                    ['圖層隱藏', installLayeringHide],
                    ['自動重連', installRelogin],
                    ['表情引擎', installExpressions],
                ];
                for (const [label, fn] of sharedSteps) safe(label, fn);
                console.log(LOG, '登入後功能初始化完成');
            })
            .catch(e => console.warn(LOG, '功能設定載入失敗（各功能未安裝）:', e));

        // 公開 API（供其他插件或 console 使用）
        Object.assign(window.Liko.LCE, {
            Vertical,
            version:         MOD_VER,
            // 診斷：回傳目前沒掛上的 BC 掛鉤（BC 改版造成函式不存在時會出現在這）
            getHookFailures,
            refreshI18n,
            reloadSettings,
            refreshAccounts,
            captureProfile:  captureAndSaveProfile,
            // 表情引擎診斷：debugExpressions(true) 後做一次活動即可看到完整流程；
            // 表情不如預期時的順序 —— getExpressionHookOrder()（與其他模組衝突，
            // 'Liko - LCE' 必須排最後）→ getExpressionQueue()（事件有沒有進來）
            // → getFaceComponents()（該部位在不在引擎管轄內）
            isExpressionEngineStarted,
            debugExpressions,
            // 重連掉聊天診斷：斷線後回房前執行，看快照有沒有拍到（見 relogin.js）
            debugRelogSnapshot,
            getExpressionQueue,
            getExpressionHookOrder,
            getFaceComponents: faceComponents,
            // 表情緩存（唯讀）：寵物服／顏文字等臨時表情期間，FaceCache.get() 回傳 { original, applied }，
            // 空時 isEmpty() 為 true。其他插件可據此判斷目前的臉是不是臨時的、原本是什麼。
            FaceCache,
            // 表情資料表（唯讀參考：什麼活動觸發什麼表情、各慾望階段對應的表情）
            expressionData: Object.freeze({ ArousalExpressionStages, EventExpressions, ActivityTriggers }),
            teardownLoginUI: teardownLoginPage,
            // 功能設定
            getFeature,
            setFeature,
            // BCX 詛咒熱修診斷：check() 唯讀檢測、fix() 修復、accommodated() 目前以「遷就」處理的部位
            bcxCurseHotfix: bcxCurseHotfixApi,
            // 共存診斷：只有 WCE 完整啟動且對應功能真的開啟時，LCE 才會避讓。
            WCECompatibility: Object.freeze({ isLoaded: isWceLoaded, isFeatureEnabled: isWceFeatureEnabled, shouldLceHandle, overlaps: WCE_OVERLAPS }),
            // 主題色 API：建議用 LCE.Theme.*（Theme.enabled 判斷開關；未啟用時顏色一律 null）。
            Theme,
            // 登記「不要被主題染色」的圖示（data/blob/路徑，完整字串比對）；供其他擴充使用
            registerNoColorizeImage,
            isThemeEnabled,
            // 向後相容的扁平取色（等同 Theme.*，未啟用時同樣回 null）
            getMainColor,
            getAccentColor,
            getTextColor,
            getPalette,
            isDarkTheme,
            // 圖片來源信任 API：跨插件請透過此介面，不要直接讀 LCE 的 localStorage key。
            TrustedImageOrigins,
        });

        // settings 必須用 defineProperty 定義成真的 getter，不能寫在上面的 Object.assign 裡：
        // Object.assign 會「呼叫」來源的 getter、把當下的『值』複製過去，getter 本身不會被搬過來。
        // 而 loadFeatureSettings() 是非同步的、結束時會把 fSettings 換成一個全新物件
        // （fSettings = settings），所以 Object.assign 抓到的是還沒載入前那個空殼 ——
        // window.Liko.LCE.settings 會永遠指著一個被丟掉的舊物件，讀不到也改不動真正的設定。
        Object.defineProperty(window.Liko.LCE, 'settings', {
            get() { return fSettings; },
            configurable: true,
        });

        console.log('🐈‍⬛ [LCE] Liko Club Extensions v' + MOD_VER + ' 已載入');
    })();
}
