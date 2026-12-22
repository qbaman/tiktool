const all = (selector, root = document) => [...root.querySelectorAll(selector)]
const visible = node => node && node.getClientRects().length && getComputedStyle(node).visibility !== 'hidden'
const words = node => node?.innerText?.trim().replace(/\s+/g, ' ') || ''
const findText = (pattern, root = document) =>
  all('button, [role=tab], a, strong, span, div, p', root)
    .reverse().find(n => n.childElementCount < 4 && visible(n) && pattern.test(words(n)))

function profile() {
  const handle = location.pathname.match(/^\/@([\w.]+)\/?$/)?.[1]
  const own = all('[data-e2e="edit-profile-entrance"], button, a').some(n =>
    visible(n) && (n.dataset.e2e === 'edit-profile-entrance' || /^edit profile$/i.test(words(n))))
  const title = words(document.querySelector('[data-e2e="user-title"]')).replace(/^@/, '')
  if (!own || !handle || (title && title !== handle)) return {}
  const fav = findText(/^favou?rites(?:\s*[\d,.]+[km]?)?$/i)
  const posts = fav && findText(/^posts\s*(?:\(\s*)?(\d+|\d{1,3}(?:,\d{3})+)\s*\)?$/i)
  const inactive = '[aria-selected="false"], [aria-pressed="false"]'
  const liked = findText(/^liked$/i)
  if (!posts || fav.closest(inactive) || liked?.closest('[aria-selected="true"], [aria-pressed="true"]') ||
      !(fav.compareDocumentPosition(posts) & Node.DOCUMENT_POSITION_FOLLOWING))
    return {handle, fav}
  const count = posts ? Number(words(posts).replace(/\D/g, '')) : null
  return {handle, fav, posts, count}
}

chrome.runtime.onMessage.addListener((action, sender, reply) => {
  if (action !== 'read') return
  const {handle, count} = profile()
  reply({handle, count})
})

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(read, ms = 10000) {
  const end = Date.now() + ms
  do {
    const result = read()
    if (result) return result
    await wait(200)
  } while (Date.now() < end)
}

function warning() {
  if (document.hidden) return 'Keep the TikTok tab visible.'
  if (all('iframe[src*="captcha" i], [id*="captcha" i], [class*="captcha" i], [id*="verify-box"]').some(visible)
    || /tapping too fast|slow down|too many requests|take a break|drag the slider|complete the puzzle|verify (?:that )?you.re human|captcha/i.test(document.body.innerText))
    return 'TikTok warning or challenge. Check the tab before resuming.'
}

function grid() {
  const posts = profile().posts
  if (!posts || posts.closest('[aria-selected=false], [aria-pressed=false]')) return []
  const links = all('a[href*="/video/"], a[href*="/photo/"]').filter(visible)
  const items = new Map()
  for (const link of links) {
    if (!(posts.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING) ||
        link.closest('[data-e2e="user-liked-item-list"], [data-e2e="user-post-item-list"] [aria-hidden=true]')) continue
    const match = link.pathname.match(/^\/@([\w.]+)\/(video|photo)\/(\d+)\/?$/)
    if (!match || link.origin !== location.origin || link.closest('aside, nav, [role=dialog]')) continue
    const [, creator, kind, id] = match
    items.set(id, {url: link.origin + link.pathname, creator, kind, id, link})
  }
  return [...items.values()]
}

function bookmark(id) {
  if (location.pathname.split('/').filter(Boolean).at(-1) !== id) return {}
  const icons = all('[data-e2e="favorite-icon"], [data-e2e="bookmark-icon"], button[aria-label*="favorite" i] svg, button[aria-label*="favourite" i] svg')
    .filter(visible).filter(n => !n.parentElement.closest('[data-e2e="favorite-icon"], [data-e2e="bookmark-icon"]'))
    .filter(n => {
      const r = n.getBoundingClientRect()
      return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth
    })
  if (icons.length !== 1) return {}
  const icon = icons[0]
  if (icon.closest('[data-e2e="like-icon"], [data-e2e="share-icon"], [data-e2e="comment-icon"], a')) return {}
  const control = icon.closest('button, [role=button]') || icon
  const label = control.getAttribute('aria-label') || ''
  if (/like|follow|share|comment/i.test(label)) return {}
  const fills = all('path, use, polygon', icon).map(n => getComputedStyle(n).fill)
  const yellow = fills.some(fill => {
    const rgb = fill.match(/^rgba?\((\d+), (\d+), (\d+)/)
    return rgb && +rgb[1] >= 230 && +rgb[2] >= 165 && +rgb[3] < 110
  })
  const white = fills.some(fill => /^rgba?\(255, 255, 255[,)]/.test(fill))
  if (yellow && !white && !/add to favou?rites/i.test(label) && !control.matches('[aria-pressed=false]'))
    return {icon, saved: true}
  if (white && !yellow) return {icon, saved: false}
  return {}
}
