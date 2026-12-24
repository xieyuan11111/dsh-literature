import test from 'node:test'
import assert from 'node:assert/strict'

test('client module registers a localized settings.section with a component', async () => {
  let definition = null
  const dictionaries = {}
  const previousWindow = globalThis.window
  globalThis.window = { __ModuleLoader__: { load(value) { definition = value } } }
  try {
    await import('../client.js')
    assert.equal(definition.id, '@local/dsh-literature')
    assert.equal(typeof definition.factory, 'function')
    const client = definition.factory((name) => {
      if (name === 'react') return {}
      throw new Error('unexpected client require: ' + name)
    })
    assert.deepEqual(client.inject, ['slots', 'locale'])
    let registered = null
    const ctx = {
      effect(fn) { return fn() },
      locale: {
        bind() { return key => key },
        register(namespace, locale, dict) {
          if (namespace === 'dsh-literature.settings') dictionaries[locale] = dict
          return () => {}
        },
      },
      slots: {
        inject(slotName, register) {
          assert.equal(slotName, 'settings.section')
          return register()
        },
        register(options, component) {
          registered = { options, component }
          return () => {}
        },
      },
    }
    client.apply(ctx)
    assert.equal(registered.options.name, 'settings.section')
    assert.equal(registered.options.id, 'dsh-literature')
    assert.equal(registered.options.order, 19)
    assert.equal(typeof registered.options.label(), 'string')
    assert.equal(typeof registered.component, 'function')
    assert.ok(dictionaries.en && dictionaries.zh)
    assert.deepEqual(Object.keys(dictionaries.en).sort(), Object.keys(dictionaries.zh).sort())
    for (const key of ['toolsHint', 'updateTitle', 'checkUpdate', 'updateNow', 'refreshUi', 'uiVersionMismatch', 'updateAppliedReloading']) {
      assert.equal(typeof dictionaries.en[key], 'string')
      assert.equal(typeof dictionaries.zh[key], 'string')
    }
  } finally {
    if (previousWindow === undefined) delete globalThis.window
    else globalThis.window = previousWindow
  }
})
