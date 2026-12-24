import { T } from '../core/i18n.js';
import { enableMomentumScroll, positionPanel } from '../core/util.js';
import { PANEL_X, PANEL_Y, PANEL_W, PANEL_OVERLAY_H } from './layout.js';
import { addTrustedOrigin, getTrustedOrigins, removeTrustedOrigin } from '../features/trusted-domains.js';

const ROOT_ID = 'lce-trusted-domain-manager';
const STYLE_ID = 'lce-trusted-domain-manager-style';

function injectStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style'); style.id = STYLE_ID;
    style.textContent = `
#${ROOT_ID}{position:absolute;z-index:100;display:flex;flex-direction:column;overflow:hidden;background:var(--lce-main,#202124);color:var(--lce-text,#f2f2f2);border:2px solid var(--lce-accent,#8ab4f8);border-radius:18px;box-shadow:0 24px 80px #000b;font:16px Arial,sans-serif}
#${ROOT_ID} *{box-sizing:border-box}
.lce-domain-toolbar,.lce-domain-list{padding-inline:24px}
.lce-domain-toolbar{display:flex;flex:none;gap:12px;padding-block:16px;background:#ffffff0a;border-bottom:1px solid #ffffff1f;padding-right:35px}
.lce-domain-input{flex:1;min-width:0;height:44px;padding:0 16px;border:1px solid #ffffff35;border-radius:10px;background:#0004;color:inherit;font:inherit}
.lce-domain-input:focus{outline:none;border-color:var(--lce-accent,#8ab4f8);box-shadow:0 0 0 1px var(--lce-accent,#8ab4f8)}
.lce-domain-input[aria-invalid="true"]{border-color:#ff8a80;box-shadow:0 0 0 1px #ff8a80}
.lce-domain-btn{flex:none;border:1px solid transparent;border-radius:10px;cursor:pointer;font:inherit;font-weight:700}
.lce-domain-btn:hover{filter:brightness(1.2)}
.lce-domain-btn:focus-visible{outline:2px solid var(--lce-accent,#8ab4f8);outline-offset:2px}
.lce-domain-add,.lce-domain-delete{width:104px;padding:0 6px}
.lce-domain-add{height:44px;background:var(--lce-accent,#4d86c6);color:#fff}
.lce-domain-delete{height:32px;border-color:#d84b4b;background:transparent;color:inherit}
.lce-domain-delete:hover{background:#d84b4b;color:#fff;filter:none}
.lce-domain-list{display:flex;flex:1;flex-direction:column;gap:8px;min-height:0;overflow:auto;touch-action:pan-x;padding-block:16px;cursor:grab}
.lce-domain-list.lce-drag-scrolling{cursor:grabbing;user-select:none}
.lce-domain-row{display:flex;flex:none;align-items:center;gap:16px;min-height:50px;padding:8px 10px 8px 16px;border:1px solid #ffffff18;border-radius:10px;background:#ffffff0d}
.lce-domain-row:hover{border-color:#ffffff40}
.lce-domain-origin{flex:1;min-width:0;overflow-wrap:anywhere;font-family:ui-monospace,Consolas,monospace}
.lce-domain-scheme{opacity:.55}
.lce-domain-empty{display:flex;flex:1;align-items:center;justify-content:center;padding:24px;border:1px dashed #ffffff30;border-radius:12px;text-align:center;opacity:.7}
`;
    document.head.appendChild(style);
}

export function closeTrustedDomainManager() { document.getElementById(ROOT_ID)?.remove(); }
export function isTrustedDomainManagerOpen() { return !!document.getElementById(ROOT_ID); }
export function positionTrustedDomainManager() { positionPanel(ROOT_ID, PANEL_X, PANEL_Y, PANEL_W, PANEL_OVERLAY_H); }

export function openTrustedDomainManager() {
    closeTrustedDomainManager(); injectStyle();
    const root = document.createElement('section'); root.id = ROOT_ID; root.setAttribute('aria-label', T('trusted_domains_title'));
    const toolbar = document.createElement('div'); toolbar.className = 'lce-domain-toolbar';
    const input = document.createElement('input'); input.className = 'lce-domain-input'; input.type = 'text'; input.placeholder = T('trusted_domains_placeholder');
    const add = document.createElement('button'); add.type = 'button'; add.className = 'lce-domain-btn lce-domain-add'; add.textContent = T('trusted_domains_add');
    const list = document.createElement('div'); list.className = 'lce-domain-list';
    const render = () => {
        list.replaceChildren();
        const origins = getTrustedOrigins();
        if (!origins.length) {
            const empty = document.createElement('div'); empty.className = 'lce-domain-empty'; empty.textContent = T('trusted_domains_empty'); list.appendChild(empty); return;
        }
        for (const origin of origins) {
            const row = document.createElement('article'); row.className = 'lce-domain-row';
            const text = document.createElement('span'); text.className = 'lce-domain-origin';
            const host = origin.indexOf('://') + 3;
            const scheme = document.createElement('span'); scheme.className = 'lce-domain-scheme'; scheme.textContent = origin.slice(0, host);
            text.append(scheme, origin.slice(host));
            const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'lce-domain-btn lce-domain-delete'; remove.textContent = T('trusted_domains_delete');
            remove.addEventListener('click', () => { removeTrustedOrigin(origin); render(); });
            row.append(text, remove); list.appendChild(row);
        }
    };
    const addValue = () => {
        if (!addTrustedOrigin(input.value)) {
            // 原生提示泡泡不佔版面，取代原本固定留白的錯誤列
            input.setAttribute('aria-invalid', 'true'); input.setCustomValidity(T('trusted_domains_invalid')); input.reportValidity();
            return;
        }
        input.value = ''; render(); input.focus();
    };
    input.addEventListener('input', () => { input.removeAttribute('aria-invalid'); input.setCustomValidity(''); });
    add.addEventListener('click', addValue);
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addValue(); } });
    toolbar.append(input, add); root.append(toolbar, list); document.body.appendChild(root);
    enableMomentumScroll(list); positionTrustedDomainManager(); render(); input.focus();
}
