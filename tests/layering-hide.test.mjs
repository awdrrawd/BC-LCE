import test from 'node:test';
import assert from 'node:assert/strict';
import { runtime, Element } from './helpers/runtime.mjs';

async function setup({ self = true, capable = false, hide = [], propertyHide = [] } = {}) {
    const styles = [];
    const character = { IsPlayer: () => self, BCECapabilities: capable ? ['layeringHide'] : [] };
    const layering = { Character: character, Asset: { Hide: hide }, Item: { Property: { Hide: propertyHide } }, ID: { root: 'layering' }, _CharacterRefresh() {} };
    const rt = runtime({
        globals: { Player: {}, Layering: layering, CurrentScreen: 'Appearance', GameVersion: 'R133' },
        mocks: {
            'src/core/feature-settings.js': { getFeature: () => true },
            'src/core/wce-compat.js': { isWceFeatureEnabled: () => false, shouldLceHandle: () => true },
            'src/core/util.js': { injectStyle(id, css) { styles.push(css); }, removeStyle() {} },
        },
    });
    const create = options => {
        if (options instanceof Element) return options;
        if (typeof options === 'string') return options;
        const element = new Element(options.tag);
        for (const [key, value] of Object.entries(options.attributes ?? {})) {
            if (key === 'id') element.id = value;
            element.setAttribute(key, value);
        }
        element.classList.add(...(options.classList ?? []));
        element.append(...(options.children ?? []).map(create));
        return element;
    };
    Object.assign(rt.context, {
        ElementCreate: create,
        ElementCheckbox: { Create: (id, change, options) => {
            const input = new Element('input'); input.id = id;
            Object.assign(input, options); input.change = change;
            return input;
        } },
        ElementButton: { Create: (id, click) => {
            const button = new Element('button'); button.id = id; button.click = click;
            return button;
        } },
    });
    const root = create({ tag: 'div', attributes: { id: 'layering' }, children: [
        { tag: 'div', children: [{ tag: 'button', attributes: { id: 'layering-tab-rotate' } }] },
        { tag: 'div', attributes: { id: 'layering-content-container' } },
    ] });
    const rotate = root.querySelector('#layering-tab-rotate');
    rotate.after = node => rotate.parentElement.append(node);
    rt.document.body.append(root);
    (await rt.load('src/features/wardrobe/layering-hide.js')).installLayeringHide();
    await rt.hooks.get('Layering.Load')([], async () => {});
    return { rt, root, layering, styles };
}

test('R133 self layering adds a Hide tab for property-based hiding without a remote capability', async () => {
    const { rt, root } = await setup({ propertyHide: ['Bra', 'Panties'] });
    root.querySelector('#layering-tab-lce-hide').click();
    assert.equal(root.querySelectorAll('input').length, 2);
    const contents = rt.hooks.get('Layering._GetTabContents')(['lce-hide'], () => { throw Error('unknown native tab'); });
    assert.equal(contents.length, 1);
    assert.equal(contents[0].querySelectorAll('input').length, 2);
    assert.deepEqual(rt.warnings, []);
});

test('hide choices combine asset and property slots without duplicates', async () => {
    const { root } = await setup({ hide: ['Bra'], propertyHide: ['Bra', 'Panties'] });
    root.querySelector('#layering-tab-lce-hide').click();
    assert.deepEqual(root.querySelectorAll('input').map(input => input.value), ['Bra', 'Panties']);
});

test('other characters still require capabilities before a Hide tab is offered', async () => {
    const { root } = await setup({ self: false, hide: ['Bra'] });
    assert.equal(root.querySelector('#layering-tab-lce-hide'), null);
    const { root: capableRoot } = await setup({ self: false, capable: true, hide: ['Bra'] });
    assert.ok(capableRoot.querySelector('#layering-tab-lce-hide'));
});

test('items without hideable slots still get a Hide tab that shows the empty notice', async () => {
    const { rt, root } = await setup();
    const tab = root.querySelector('#layering-tab-lce-hide');
    assert.ok(tab, 'Hide tab must exist even when the item hides nothing');
    assert.equal(tab.innerText, 'layeringHide_tab', 'tab label goes through T() (harness T returns the key)');
    tab.click();
    assert.equal(root.querySelectorAll('input').length, 0);
    assert.equal(root.querySelectorAll('.layering-wce-hide-empty').length, 1);
    const contents = rt.hooks.get('Layering._GetTabContents')(['lce-hide'], () => { throw Error('unknown native tab'); });
    assert.equal(contents.length, 1);
    assert.equal(contents[0].querySelectorAll('input').length, 0);
    assert.equal(contents[0].querySelectorAll('.layering-wce-hide-empty').length, 1);
    assert.deepEqual(rt.warnings, []);
});

test('empty notice is styled white so it stays readable on the dark layering menu', async () => {
    const { styles } = await setup();
    const css = styles.join('\n');
    assert.match(css, /\.layering-wce-hide-empty\s*\{[^}]*color:\s*#fff/);
});

test('items with hideable slots show checkboxes and no empty notice', async () => {
    const { root } = await setup({ hide: ['Bra'] });
    root.querySelector('#layering-tab-lce-hide').click();
    assert.equal(root.querySelectorAll('input').length, 1);
    assert.equal(root.querySelectorAll('.layering-wce-hide-empty').length, 0);
});

test('R134: ItemPropertiesValidate 洗掉 wceOverrideHide 後，合法的值會被還原；非法內容不還原', async () => {
    const { rt } = await setup({ hide: ['Bra'] });
    rt.context.AssetGroupGet = (_family, name) => (['Bra', 'Panties'].includes(name) ? { Name: name } : null);
    const validate = rt.hooks.get('ItemPropertiesValidate');
    // 模擬 R134：未登記欄位被丟掉，回傳全新物件
    const dropped = () => ({ value: { TranslationX: 1 }, status: 'ok' });

    let ret = validate([{ wceOverrideHide: ['Bra'] }], dropped);
    assert.deepEqual(ret.value.wceOverrideHide, ['Bra']);

    for (const bad of [['Nope'], 'Bra', [{ x: 1 }], Array(200).fill('Bra'), null]) {
        ret = validate([{ wceOverrideHide: bad }], dropped);
        assert.equal(ret.value.wceOverrideHide, undefined);
    }
    // 驗證已保留該欄位時不覆寫
    ret = validate([{ wceOverrideHide: ['Bra'] }], () => ({ value: { wceOverrideHide: ['Panties'] } }));
    assert.deepEqual(ret.value.wceOverrideHide, ['Panties']);
});

test('R135: 重設只在 LCE 的 Hide 分頁清除 wceOverrideHide，原生分頁的重設不能洗掉它', async () => {
    const { rt, layering } = await setup({ hide: ['Bra', 'Panties'] });
    const reset = rt.hooks.get('Layering._ResetClickListener');
    for (const tab of ['priority', 'translation', 'scale', 'rotate']) {
        layering.activeTab = tab;
        layering.Item.Property.wceOverrideHide = ['Bra'];
        let called = 0;
        reset([{}], () => { called++; });
        assert.deepEqual(layering.Item.Property.wceOverrideHide, ['Bra'], `${tab} 分頁的重設不該動隱藏設定`);
        assert.equal(called, 1, `${tab} 分頁仍要交給原生重設`);
    }
    layering.activeTab = 'lce-hide';
    layering.Item.Property.wceOverrideHide = ['Bra'];
    let called = 0;
    reset([{}], () => { called++; });
    assert.equal(layering.Item.Property.wceOverrideHide, undefined);
    assert.equal(called, 1, 'Hide 分頁也要呼叫原生重設（原生對未知分頁只會刷新角色）');
    assert.deepEqual(rt.warnings, []);
});

test('R135: ItemPropertiesValidate 已原樣保留 wceOverrideHide 時不重複覆寫', async () => {
    const { rt } = await setup({ hide: ['Bra'] });
    rt.context.AssetGroupGet = (_family, name) => (['Bra', 'Panties'].includes(name) ? { Name: name } : null);
    const validate = rt.hooks.get('ItemPropertiesValidate');
    const passthrough = { value: { wceOverrideHide: ['Bra'], TranslationX: 1 }, status: 'ok', errorDescriptions: {} };
    const ret = validate([{ wceOverrideHide: ['Bra'] }], () => passthrough);
    assert.equal(ret, passthrough);
    assert.deepEqual(ret.value.wceOverrideHide, ['Bra']);
});

test('Hide tab label and empty notice exist in every translation', async () => {
    const fs = await import('node:fs');
    for (const lang of ['CN', 'DE', 'EN', 'FR', 'RU', 'TW', 'UA']) {
        const table = JSON.parse(fs.readFileSync(`Translation/${lang}.json`, 'utf8'));
        for (const key of ['layeringHide_tab', 'layeringHide_empty']) {
            assert.ok(typeof table[key] === 'string' && table[key].length > 0, `${lang} missing ${key}`);
        }
    }
});
