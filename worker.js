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
  const route = raw => {
    try {
      const url = new URL(raw)
      return {origin: url.origin, path: url.pathname.replace(/\/+$/, '') || '/'}
    } catch { return {origin: '(invalid)', path: String(raw || '(missing)').slice(0, 100)} }
  }
  async function validate(requireFocus) {
    const [{state}, tab] = await Promise.all([
      chrome.storage.local.get('state'), chrome.tabs.get(tabId)
    ])
    const expected = route(state?.item?.url)
    const actualTab = route(tab.url)
    const actualDocument = route(sender.url)
    const owner = await identify(tabId)
    const reasons = []
    if (!tab.active) reasons.push('tab inactive')
    if (requireFocus && !(await chrome.windows.get(tab.windowId)).focused) reasons.push('Chrome window unfocused')
    if (state?.revision !== revision) reasons.push('revision expected ' + revision + ' got ' + (state?.revision || '(none)'))
    if (state?.phase !== 'pending') reasons.push('phase expected pending got ' + (state?.phase || '(none)'))
    if (state?.owner !== owner) reasons.push('owner expected current tab got ' + (state?.owner || '(none)'))
    if (state?.input !== 'cdp1') reasons.push('input mode expected cdp1 got ' + (state?.input || '(none)'))
    if (!state?.item?.url) reasons.push('queued video missing')
    else if (expected.origin !== 'https://www.tiktok.com') reasons.push('expected origin ' + expected.origin + ' is not TikTok')
    if (actualTab.origin !== expected.origin || actualTab.path !== expected.path)
      reasons.push('tab URL expected ' + expected.origin + expected.path + ' got ' + actualTab.origin + actualTab.path)
    if (actualDocument.origin !== expected.origin || actualDocument.path !== expected.path)
      reasons.push('content URL expected ' + expected.origin + expected.path + ' got ' + actualDocument.origin + actualDocument.path)
    if (reasons.length) throw Error('Bookmark input blocked · tab ' + tabId + ' · ' + reasons.join(' · '))
  }
  await validate(true)
  await chrome.debugger.attach(target, '1.3')
  try {
    const locate = () => chrome.tabs.sendMessage(tabId, {action: 'locate', revision},
      {documentId: sender.documentId})
    const point = await locate()
    if (!point) throw Error('Bookmark obscured or unavailable.')
    const mouse = (type, buttons) => chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent',
      {type, x: point.x, y: point.y, button: 'left', buttons, clickCount: 1})
    // Attaching DevTools can move focus to Chrome's debugger notice. The
    // focused-window requirement was checked before attach; still recheck the
    // live session, active tab and expected video route before sending input.
    await validate(false)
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
