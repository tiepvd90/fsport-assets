const test = require('node:test')
const assert = require('node:assert/strict')
const rules = require('../js/feed-rules.js')

let seq = 0
function post(category, extra) {
  seq += 1
  return Object.assign({ id: 'p' + seq, slug: 's' + seq, title: 'Bài ' + seq, category, images: [{ url: 'https://img/' + seq + '.webp' }], tags: [] }, extra || {})
}
const ids = list => list.map(item => item.id)

test('R2: block follows recency and does not demote videos', () => {
  const video = post('pickleball', { video_id: 'abcdefghijk' })
  const older = [post('pickleball'), post('pickleball'), post('pickleball'), post('pickleball')]
  const picked = rules.pickBlock([video].concat(older), { size: 5 })
  assert.deepEqual(ids(picked), ids([video].concat(older)))
})

test('R3: hero needs its own cover; newer YouTube-only post moves to first side slot', () => {
  const ytOnly = post('running', { images: [], video_id: 'abcdefghijk' })
  const covered = post('running')
  const rest = [post('running'), post('running')]
  const picked = rules.pickBlock([ytOnly, covered].concat(rest), { size: 5 })
  assert.deepEqual(ids(picked), [covered.id, ytOnly.id].concat(ids(rest)))
})

test('R3: posts without any image are never placed in a block', () => {
  const noImage = post('running', { images: [] })
  const picked = rules.pickBlock([noImage, post('running')], { size: 5 })
  assert.ok(!ids(picked).includes(noImage.id))
})

test('R1: posts already used on the page are skipped', () => {
  const a = post('running'); const b = post('running')
  const picked = rules.pickBlock([a, b], { size: 5, used: new Set([a.id]) })
  assert.deepEqual(ids(picked), [b.id])
})

test('R4: editor pins keep their slot; auto-fill caps each sport', () => {
  const pin3 = post('running', { tags: ['home-hot', 'home-hot-3'] })
  const latest = [post('running'), post('running'), post('running'), post('pickleball'), post('football')]
  const picked = rules.pickBlock(latest, { size: 5, pinned: [pin3], maxPerSport: 2 })
  assert.equal(picked[2].id, pin3.id)
  assert.deepEqual(ids(picked), [latest[0].id, latest[1].id, pin3.id, latest[3].id, latest[4].id])
})

test('R4: 7-day pins expire by Vietnam date; pins without expiry are permanent', () => {
  const timed = post('running', { tags: ['home-hot', 'home-hot-1', 'home-hot-until-20261217'] })
  const permanent = post('pickleball', { tags: ['home-hot', 'home-hot-2'] })
  const latest = [post('football'), post('tennis')]
  // 16/12 23:59 giờ VN (16:59 UTC): còn hạn.
  const before = rules.pickBlock(latest, { size: 3, pinned: [timed, permanent], now: Date.UTC(2026, 11, 16, 16, 59) })
  assert.deepEqual(ids(before), [timed.id, permanent.id, latest[0].id])
  // 17/12 00:00 giờ VN (16/12 17:00 UTC): hết hạn, ô 1 tự động.
  const after = rules.pickBlock(latest, { size: 3, pinned: [timed, permanent], now: Date.UTC(2026, 11, 16, 17, 0) })
  assert.deepEqual(ids(after), [latest[0].id, permanent.id, latest[1].id])
})

test('R5: sections ordered by freshest post, ysandal counts as running, thin sports hidden', () => {
  const rows = ['tennis', 'ysandal', 'running', 'tennis', 'running', 'tennis', 'pickleball', 'pickleball', 'pickleball', 'badminton', 'weird', 'weird', 'weird']
    .map(category => ({ category }))
  assert.deepEqual(rules.orderSports(rows), ['tennis', 'running', 'pickleball'])
})

test('Server and client post shapes are both accepted', () => {
  const raw = { id: 1, slug: 'a', title: 'A', category: 'ysandal', images: '[{"url":"https://img/a.webp"}]', tags: [] }
  const normalized = { id: '2', slug: 'b', title: 'B', rawCategory: 'pickleball', category: 'pickleball', images: [], videoId: 'abcdefghijk', tags: [] }
  assert.equal(rules.postSport(raw), 'running')
  assert.equal(rules.hasOwnCover(raw), true)
  assert.deepEqual(rules.pickBlock([normalized, raw], { size: 2 }).map(p => String(p.id)), ['1', '2'])
})
