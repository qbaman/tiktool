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
    if ((next.phase === 'reading' && next.test) || next.failedCheck) update.passed = null
    if (state?.phase === 'checking' && next.phase === 'finished' && next.test && next.input === 'cdp1' &&
        next.done === 10 && next.verified === 10 && next.remaining === next.count - 10)
      update.passed = next.handle
    await chrome.storage.local.set(update)
    reply(revision)
  }).catch(() => reply(false))
  return true
})

// Accept only an isolated top-frame request for the pending queue entry.
async function pressBookmark(sender, revision) {
  const tabId = sender.tab?.id
  if (!tabId || sender.frameId !== 0 || !sender.documentId) throw Error('Invalid tab.')
  const target = {tabId}
  async function validate() {
    const [{state}, tab] = await Promise.all([
      chrome.storage.local.get('state'), chrome.tabs.get(tabId)
    ])
    if (!tab.active || !(await chrome.windows.get(tab.windowId)).focused ||
        state?.revision !== revision || state.phase !== 'pending' ||
        state.owner !== await identify(tabId) || state.input !== 'cdp1' ||
        !state.item.url.startsWith('https://www.tiktok.com/@') ||
        tab.url !== sender.url || new URL(tab.url).pathname !== new URL(state.item.url).pathname)
      throw Error('Session, tab or video changed.')
  }
  await validate()
  await chrome.debugger.attach(target, '1.3')
  try {
    const locate = () => chrome.tabs.sendMessage(tabId, {action: 'locate', revision},
      {documentId: sender.documentId})
    const point = await locate()
    if (!point) throw Error('Bookmark obscured or unavailable.')
    const mouse = (type, buttons) => chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent',
      {type, x: point.x, y: point.y, button: 'left', buttons, clickCount: 1})
    await validate()
    const again = await locate()
    if (!again || again.x !== point.x || again.y !== point.y) throw Error('Bookmark moved.')
    await mouse('mousePressed', 1)
    await mouse('mouseReleased', 0)
  } finally {
    await chrome.debugger.detach(target).catch(() => {})
  }
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg.action !== 'pressBookmark') return
  pressBookmark(sender, msg.revision).then(() => reply({sent: true}),
    error => reply({error: error.message}))
  return true
})
