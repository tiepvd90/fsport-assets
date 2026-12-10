/*
 * F-SPORT Feed: quy tắc dàn trang dùng chung (trang nhất, trang bộ môn, server render).
 *
 * Nguyên tắc kiểu báo mini:
 *  R1. Một bài chỉ xuất hiện một lần trên một trang (dedupe toàn trang).
 *  R2. Thứ tự mặc định là thời gian (feed_order_at → published_at → id, do truy vấn DB quyết định).
 *      Không ưu tiên hay hạ hạng theo định dạng: bài viết và video xếp như nhau.
 *  R3. Mọi ô trong khối nổi bật phải có ảnh. Ô lớn (hero) ưu tiên bài có ảnh bìa riêng;
 *      bài mới hơn nhưng chỉ có thumbnail YouTube nhường hero và nằm ngay ô phụ đầu tiên.
 *  R4. Cụm Hot trang nhất: bài editor ghim (còn hạn) giữ đúng vị trí; ô trống bù bằng bài mới nhất,
 *      mỗi môn tối đa MAX_PER_SPORT_IN_HOT bài tự bù để trang nhất đa dạng.
 *  R5. Chuyên mục trên trang nhất xếp theo độ mới: môn có bài mới nhất lên trước.
 *      Môn cần tối thiểu MIN_SECTION_POSTS bài chưa dùng mới được hiện.
 *  R6. Khối sản phẩm đi sau chuyên mục cùng môn, không gắn cứng vị trí.
 *  R7. Trang bộ môn: khối nổi bật 5 bài theo R2/R3 (không ghim), sau đó luồng bài mới theo thời gian.
 */
;(function (root, factory) {
  var api = factory()
  if (typeof module === 'object' && module && module.exports) module.exports = api
  if (root) root.FSportFeedRules = api
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict'

  var BLOCK_SIZE = 5
  var MAX_PER_SPORT_IN_HOT = 2
  var MIN_SECTION_POSTS = 3
  var KNOWN_SPORTS = ['running', 'pickleball', 'badminton', 'football', 'tennis', 'basketball', 'fitness', 'other-sports']
  // Môn có khối sản phẩm trên trang nhất (R6).
  var COMMERCE_SPORTS = ['running', 'pickleball']

  function sportKey(category) {
    category = String(category || '')
    if (category === 'ysandal') return 'running'
    return KNOWN_SPORTS.indexOf(category) >= 0 ? category : 'other-sports'
  }

  // Chấp nhận cả row thô từ Supabase lẫn post đã normalize ở client.
  function postSport(post) {
    return sportKey(post && (post.rawCategory != null ? post.rawCategory : post.category))
  }

  function ownImage(post) {
    var images = post && post.images
    if (typeof images === 'string') {
      try { images = JSON.parse(images) } catch (e) { images = [] }
    }
    if (!Array.isArray(images)) return ''
    for (var i = 0; i < images.length; i += 1) {
      var url = typeof images[i] === 'string' ? images[i] : images[i] && images[i].url
      if (url) return url
    }
    return ''
  }

  function videoIdOf(post) { return post && (post.videoId || post.video_id) || '' }
  function hasOwnCover(post) { return !!ownImage(post) }
  function hasAnyImage(post) { return hasOwnCover(post) || !!videoIdOf(post) }
  function idOf(post) { return String(post && post.id != null ? post.id : '') }
  function usable(post) { return !!(post && post.slug && post.title && hasAnyImage(post)) }

  // Ngày theo giờ Việt Nam dạng YYYYMMDD.
  function vnDayKey(time) {
    return new Date(time + 7 * 3600 * 1000).toISOString().slice(0, 10).replace(/-/g, '')
  }

  // ERP ghi `home-hot-until-YYYYMMDD` khi editor chọn "Ghim 7 ngày"; không có tag = ghim cố định.
  function pinExpired(post, now) {
    var tags = post && Array.isArray(post.tags) ? post.tags : []
    for (var i = 0; i < tags.length; i += 1) {
      var match = /^home-hot-until-(\d{8})$/.exec(String(tags[i]))
      if (match) return vnDayKey(now == null ? Date.now() : now) >= match[1]
    }
    return false
  }

  function hotPosition(post, now) {
    var tags = post && Array.isArray(post.tags) ? post.tags : []
    if (pinExpired(post, now)) return 0
    for (var index = 1; index <= BLOCK_SIZE; index += 1) {
      if (tags.indexOf('home-hot-' + index) >= 0) return index
    }
    return 0
  }

  /*
   * Chọn một khối nổi bật (hero + ô phụ).
   * posts: ứng viên theo thứ tự thời gian (R2). options:
   *   size, used (Set id đã dùng trên trang), pinned (bài có tag home-hot-N),
   *   maxPerSport (giới hạn bài tự bù cùng môn).
   * Không ghi vào used; caller tự đánh dấu sau khi render.
   */
  function pickBlock(posts, options) {
    options = options || {}
    var size = options.size || BLOCK_SIZE
    var used = options.used || new Set()
    var maxPerSport = options.maxPerSport || Infinity
    var slots = new Array(size)
    var taken = new Set()
    var perSport = {}

    ;(options.pinned || []).forEach(function (post) {
      var position = hotPosition(post, options.now)
      var id = idOf(post)
      if (!position || position > size || slots[position - 1] || taken.has(id) || used.has(id) || !usable(post)) return
      slots[position - 1] = post
      taken.add(id)
    })

    var pool = (posts || []).filter(function (post) {
      var id = idOf(post)
      if (!usable(post) || used.has(id) || taken.has(id)) return false
      taken.add(id)
      return true
    })

    function take(predicate) {
      for (var i = 0; i < pool.length; i += 1) {
        var post = pool[i]
        var sport = postSport(post)
        if ((perSport[sport] || 0) >= maxPerSport) continue
        if (predicate && !predicate(post)) continue
        pool.splice(i, 1)
        perSport[sport] = (perSport[sport] || 0) + 1
        return post
      }
      return null
    }

    for (var slot = 0; slot < size; slot += 1) {
      if (slots[slot]) continue
      slots[slot] = (slot === 0 ? take(hasOwnCover) : null) || take(null)
    }
    return slots.filter(Boolean)
  }

  /*
   * R5: thứ tự chuyên mục trang nhất.
   * rows: danh sách {category} đã sắp theo thời gian giảm dần (mỗi bài một dòng).
   */
  function orderSports(rows, options) {
    options = options || {}
    var minPosts = options.minPosts || MIN_SECTION_POSTS
    var order = []
    var counts = {}
    ;(rows || []).forEach(function (row) {
      var raw = String(row && row.category || '')
      // Chuyên mục lạ không có trang môn tương ứng: không dựng khối trên trang nhất.
      if (raw !== 'ysandal' && KNOWN_SPORTS.indexOf(raw) < 0) return
      var key = sportKey(raw)
      if (!counts[key]) order.push(key)
      counts[key] = (counts[key] || 0) + 1
    })
    return order.filter(function (key) { return counts[key] >= minPosts })
  }

  return {
    BLOCK_SIZE: BLOCK_SIZE,
    MAX_PER_SPORT_IN_HOT: MAX_PER_SPORT_IN_HOT,
    MIN_SECTION_POSTS: MIN_SECTION_POSTS,
    COMMERCE_SPORTS: COMMERCE_SPORTS,
    sportKey: sportKey,
    postSport: postSport,
    ownImage: ownImage,
    hasOwnCover: hasOwnCover,
    hotPosition: hotPosition,
    pinExpired: pinExpired,
    pickBlock: pickBlock,
    orderSports: orderSports
  }
})
