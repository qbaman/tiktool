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
