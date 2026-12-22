import test from 'node:test'
import assert from 'node:assert/strict'

test('client module registers a localized settings.section with a component', async () => {
  let definition = null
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
        register() { return () => {} },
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
  } finally {
    if (previousWindow === undefined) delete globalThis.window
    else globalThis.window = previousWindow
  }
})
