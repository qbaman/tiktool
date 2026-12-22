const el = id => document.getElementById(id)
let tab
async function send(action) {
  return chrome.tabs.sendMessage(tab.id, action)
}

async function refresh() {
  try {
    ;[tab] = await chrome.tabs.query({active: true, currentWindow: true})
    const {handle, count} = await send('read')
    el('profile').textContent = handle ? '@' + handle + ' · ' +
      (count == null ? 'Open Favourites → Posts' : count.toLocaleString() + ' favourites')
      : 'Open your own TikTok profile'
    return {handle, count}
  } catch {
    el('profile').textContent = 'Open or refresh www.tiktok.com'
    return {}
  }
}
refresh()
async function start(test) {
  const {handle, count} = await refresh()
  if (!count) return el('status').textContent = 'Open Favourites → Posts with an exact count.'
  const limit = Math.min(count, 10)
  if (!confirm('@' + handle + ' has ' + count + ' favourite posts. Remove up to ' + limit +
    '? Unsaving is irreversible. Test 10 is recommended first.')) return
  const result = await send({action: 'begin', handle, count, limit})
  if (result?.error) el('status').textContent = result.error
}
el('test').onclick = () => start(true)
async function render() {
  const {state} = await chrome.storage.local.get('state')
  if (!state) return
  el('status').textContent = state.status
  el('stats').textContent = state.done + ' unsaved · ' + state.skipped.length + ' skipped'
}
chrome.storage.onChanged.addListener(render)
render()
