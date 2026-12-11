import { createHook } from '../../core/hooks.js';
// ════════════════════════════════════════════════════════════════════════════
// 個人資料（BIO）
//   richOnlineProfile  ：把 BIO 顯示成可點連結／內嵌圖片的唯讀檢視（移植 WCE）
//   profileEditProtect ：BIO 預設不可編輯，按下編輯鈕才解鎖，避免誤改
//
// 兩者共用「同一顆切換鈕」（位置/圖示同 WCE）：
//   檢視狀態 = 富文本唯讀檢視（richOnlineProfile 開）或唯讀輸入框（僅 profileEditProtect 開）
//   編輯狀態 = BC 原生輸入框，可編輯
//
// ── 與 WCE 並存 ──
// WCE richOnlineProfile 啟用時，LCE 整套 BIO 行為避讓（含編輯保護與按鈕）。
// 僅主題 CSS 可染色，不干預 WCE 富文本、輸入框或捲動。
// ════════════════════════════════════════════════════════════════════════════

import { shouldLceHandle } from '../../core/wce-compat.js';
import { createPositionableButton, exposeButton } from '../../core/public-api.js';
import { T } from '../../core/i18n.js';
import { injectStyle } from '../../core/util.js';
import { processChatAugmentsForLine } from '../chat/chat-augments.js';

const LCE_OWNS_CLASS = 'lce-owns-bio';     // 掛在 body：LCE 正在管 BIO 時藏掉 WCE 的富文本層
const RICH_ID = 'lceRichOnlineProfile';  // 我們的唯讀富文本檢視
const {
    api: editProfileButtonApi,
    isHidden: isEditProfileButtonHidden,
    isVisualHidden: isEditProfileButtonVisualHidden,
} = createPositionableButton([90, 60, 90, 90]);

let editing = false;                     // false = 檢視/保護中

const hook = createHook('profile');

const richOn = () => shouldLceHandle('richOnlineProfile');
const protectOn = () => shouldLceHandle('profileEditProtect', 'richOnlineProfile');
const anyOn = () => richOn() || protectOn();
const editButtonEnabled = () => {
    const target = globalThis.InformationSheetSelection;
    return anyOn() && !!target && (target === globalThis.Player || target.IsPlayer?.() === true);
};

/** LCE 是否正在管 BIO：掛/卸 body class，讓 CSS 藏掉 WCE 的富文本層。 */
function setOwns(on) {
    document.body?.classList.toggle(LCE_OWNS_CLASS, !!on);
}

let installed = false;

export function installProfile() {
    if (installed) return;
    installed = true;
    exposeButton('EditProfile', { ...editProfileButtonApi, isEnabled: editButtonEnabled });

    // LCE 管 BIO 時藏掉 WCE 的富文本層（用 !important 蓋過它的 inline 樣式），只留我們自己那張染色檢視。
    // 不屬於主題：沒開主題時 BIO 頁也會冒出外層卷軸，所以放在這裡而不是 theme/styles。
    // 內容區（.screen-main.scroll-box）只放輸入框/富文本檢視，兩者各自 height:100% 並自行捲動，
    // 外層不需要捲動；一旦有 1px 的子像素溢位就會多出一條卷軸。
    // 只在 LCE 往畫面塞了自己的元素（按鈕或富文本層）時才生效，不動原生 BC 的行為。
    injectStyle('lce-profile-style', `body.${LCE_OWNS_CLASS} #bceRichOnlineProfile { display: none !important; }
#online-profile-screen:has(#lce-profile-edit, #lce-profile-notes, #${RICH_ID}) #online-profile-screen-main { overflow: hidden; }
#${RICH_ID} { box-sizing: border-box; width: 100%; }`);

    hook('OnlineProfileSetMode', 10, (args, next) => {
        const result = next(args);
        const ids = OnlineProfile.IDs;
        const mode = OnlineProfile.mode;
        const input = ElementWrap(ids[mode]);
        const save = ElementWrap(ids.saveButton);
        if (!input || !save) return result;
        document.getElementById('lce-profile-edit')?.remove();
        document.getElementById(RICH_ID)?.remove();
        editing = false;
        for (const id of [ids.description, ids.ownersNotes]) ElementWrap(id)?.style.removeProperty('display');
        if (!anyOn()) return result;
        const canEdit = OnlineProfile.canEdit(mode);
        const render = () => {
            setOwns(true);
            input.readOnly = !editing || !canEdit;
            save.hidden = !editing;
            document.getElementById(RICH_ID)?.remove();
            input.style.display = '';
            if (!editing && richOn()) {
                const preview = document.createElement('div');
                preview.id = RICH_ID;
                preview.className = 'lce-rich-textarea';
                preview.style.cssText = 'overflow:auto;white-space:pre-wrap;height:100%';
                preview.textContent = input.value;
                processChatAugmentsForLine(preview, () => false);
                input.after(preview);
                input.style.display = 'none';
            }
        };
        if (canEdit && !isEditProfileButtonHidden() && !isEditProfileButtonVisualHidden()) {
            const edit = ElementButton.Create('lce-profile-edit', () => {
                if (editing) input.value = OnlineProfile[mode]();
                editing = !editing;
                render();
                if (editing) input.focus();
            }, { image: 'Icons/Crafting.png', tooltip: T('profile_edit_off') });
            save.before(edit);
        }
        render();
        return result;
    });
    hook('OnlineProfileExit', 10, (args, next) => {
        if (!editing || !anyOn()) return next(args);
        const mode = OnlineProfile.mode;
        const input = ElementWrap(OnlineProfile.IDs[mode]);
        if (args[0] && OnlineProfile.canEdit(mode)) {
            if (mode === 'description') OnlineProfileSaveDescription(input.value.slice(0, OnlineProfileTextDescMaxLen));
            else CharacterSetOwnersNotes(InformationSheetSelection, input.value.slice(0, OnlineProfileTextOwnersNotesMaxLen));
        } else input.value = OnlineProfile[mode]();
        OnlineProfileSetMode(mode);
    });
    hook('OnlineProfileUnload', 10, (args, next) => {
        editing = false;
        setOwns(false);
        return next(args);
    });
}
