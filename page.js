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
  const count = posts ? Number(words(posts).replace(/\D/g, '')) : null
  return {handle, fav, posts, count}
}

chrome.runtime.onMessage.addListener((action, sender, reply) => {
  if (action !== 'read') return
  const {handle, count} = profile()
  reply({handle, count})
})
