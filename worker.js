// A tab id can survive a page reload. The session key expires on browser exit.
chrome.runtime.onMessage.addListener((request, sender, reply) => {
  if (request !== 'tabKey' || !sender.tab) return
  identify(sender.tab.id).then(reply)
  return true
})

let browserKey
async function identify(id) {
  browserKey ??= (async () => {
    const {key} = await chrome.storage.session.get('key')
    if (key) return key
    const fresh = crypto.randomUUID()
    await chrome.storage.session.set({key: fresh})
    return fresh
  })()
  return (await browserKey) + ':' + id
}

// Serialize controls and progress so an old tab cannot overwrite a stop.
let writes = Promise.resolve()
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg.commit) return
  writes = writes.then(async () => {
    const {state} = await chrome.storage.local.get('state')
    if (state?.revision !== msg.previous) return reply(false)
    const revision = crypto.randomUUID()
    const next = {...msg.commit, revision}
    const update = {state: next}
    if (next.phase === 'reading' && next.test || next.failedCheck) update.passed = null
    if (next.phase === 'finished' && next.test && next.input === 'cdp1' &&
        next.done === 10 && next.verified === 10 && next.remaining === next.count - 10)
      update.passed = next.handle
    await chrome.storage.local.set(update)
    reply(revision)
  }).catch(() => reply(false))
  return true
})
