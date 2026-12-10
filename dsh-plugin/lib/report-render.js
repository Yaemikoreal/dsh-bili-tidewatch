/**
 * 轮末确定性渲染（PLAN-2026-12-09-PROMPT-OFFLOAD Batch 3）。
 *
 * 为什么：日报 `out/<日期>.md` 与判重档案 `seen.md` 过去由模型手写、宿主再用正则回填账本——
 * 双源割裂、串轮、幽灵点赞都在这里出过。现在账本（ledger.jsonl）是唯一事实源，
 * 这两个文件降级为**轮末由宿主从账本确定性生成的派生视图**（模型零感知）。
 *
 * 纯函数：不碰 IO、不读全局状态（时钟由 opts.now 注入），`node --test` 全覆盖。
 */
import { dayKeyOf } from './activity.js'

// 同 mcp_server._BV_FULL_RE：BV + 8–12 位字母数字（测试夹具 BV1aaaa11111 等必须能过）
const BV_RE = /^BV[0-9A-Za-z]{8,12}$/

/**
 * 时段名（与旧章程「凌晨轮/上午轮/…」口径一致，报告标题用）。
 * @param {Date} date
 * @returns {string}
 */
export function periodLabelOf(date = new Date()) {
  const h = date.getHours()
  if (h <= 5) return '凌晨轮'
  if (h <= 11) return '上午轮'
  if (h <= 13) return '中午轮'
  if (h <= 17) return '下午轮'
  if (h <= 19) return '傍晚轮'
  return '深夜轮'
}

const bvidOfEvent = (e) => {
  const bv = String(e?.bvid || '')
  return BV_RE.test(bv) ? bv : ''
}

const eventMs = (e) => {
  const t = Date.parse(String(e?.t || ''))
  return Number.isFinite(t) ? t : 0
}

const hhmmOf = (e) => {
  const t = eventMs(e)
  if (!t) return ''
  const d = new Date(t)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** 秒 → MM:SS（未知时返回空串）。 */
const fmtDuration = (sec) => {
  const n = Number(sec)
  if (!Number.isFinite(n) || n <= 0) return ''
  const s = Math.floor(n)
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

/** 播放量 → 中文熟悉的数量级（12.3万 / 3.4亿）。 */
const fmtViews = (n) => {
  const v = Number(n)
  if (!Number.isFinite(v) || v <= 0) return ''
  if (v >= 1e8) return `${(v / 1e8).toFixed(1).replace(/\.0$/, '')}亿`
  if (v >= 1e4) return `${(v / 1e4).toFixed(1).replace(/\.0$/, '')}万`
  return String(Math.floor(v))
}

const shortText = (text, max = 60) => {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max)}…` : t
}

/**
 * 单条短视频的「动作摘要」（brief 版一行用）。
 * @param {object[]} evs 该 BV 的事件（已排序）
 * @returns {string}
 */
function actionSummaryOf(evs) {
  const parts = []
  const type = (t) => evs.filter((e) => e.type === t)
  if (type('like').length) parts.push('点赞')
  for (const c of type('comment')) parts.push(`评论${c.rpid ? `（rpid ${c.rpid}）` : ''}：\`${shortText(c.text, 40)}\``)
  for (const r of type('reply-out')) {
    const pre = r.kind === 'proactive' ? '接话' : '跟进'
    parts.push(`${pre}${r.parent ? `（→ rpid ${r.parent}）` : ''}：\`${shortText(r.text, 40)}\``)
  }
  const scans = type('reply-scan')
  if (scans.some((s) => s.decision === 'posted')) {
    // posted 的扫描与 reply-out 重复：已在上面表达，这里不重复出声
  } else if (scans.length) {
    const cands = scans.reduce((n, s) => n + (Array.isArray(s.candidates) ? s.candidates.length : 0), 0)
    parts.push(cands ? `接话扫描（候选 ${cands} · 未接）` : '接话扫描（候选 0 · 未接）')
  }
  if (type('dynamic').length) parts.push('分享动态')
  if (type('skip').length) parts.push(`跳过${type('skip')[0].reason ? `·${type('skip')[0].reason}` : ''}`)
  if (!parts.length) parts.push(type('view').length ? '看过' : '见过')
  return parts.join(' / ')
}

/**
 * 渲染一轮日报 Markdown（追加进 out/<日期>.md 的一段）。
 *
 * @param {string} roundId 轮次 id
 * @param {object[]} events 全量账本事件
 * @param {{now?:Date, reportLevel?:string, code?:number|string, durationMs?:number, roundError?:string, personaTag?:string}} opts
 * @returns {string} 空串 = 该档位不生成日报（reportLevel === 'off'）
 */
export function renderRoundReport(roundId, events, opts = {}) {
  const { now = new Date(), reportLevel = 'full', code = 0, durationMs = 0, roundError = '', personaTag = '' } = opts
  if (reportLevel === 'off') return ''
  if (!roundId) return ''

  const mine = (Array.isArray(events) ? events : []).filter((e) => e && e.round === roundId)
  const byBvid = new Map()
  const skips = []
  const pureDynamics = []
  const notes = []
  for (const e of mine) {
    if (!e || typeof e !== 'object') continue
    const bv = bvidOfEvent(e)
    if (e.type === 'skip') {
      if (bv) skips.push(e)
      continue
    }
    if (e.type === 'dynamic' && !bv) {
      pureDynamics.push(e)
      continue
    }
    if (e.type === 'note' && e.text) {
      notes.push(e)
      continue
    }
    if (!bv) continue
    if (!byBvid.has(bv)) byBvid.set(bv, [])
    byBvid.get(bv).push(e)
  }
  for (const evs of byBvid.values()) evs.sort((a, b) => eventMs(a) - eventMs(b))

  const lines = []
  // 本轮没有 view 的 BV（跨轮跟进/跳过的旧视频）：从全量账本回查最近一条 view 补展示字段，动作计数不受影响
  const historyView = (bv) => {
    let best = null
    for (const e of Array.isArray(events) ? events : []) {
      if (!e || e.type !== 'view' || e.bvid !== bv) continue
      if (!best || eventMs(e) > eventMs(best)) best = e
    }
    return best || {}
  }
  const head = `## ${periodLabelOf(now)}（round id ${roundId}）`
  lines.push(head)
  if (personaTag) lines.push(`人设：${personaTag}`)
  lines.push('')

  const hasWork = byBvid.size > 0 || skips.length > 0 || pureDynamics.length > 0
  if (!hasWork) {
    // ⭐ 空轮也必须留痕：out/ 空着 ⇒ 主人看不到这轮发生了什么（替代原 stubReportIfMissing）
    const err = roundError ? `；${roundError}` : ''
    lines.push(`> 本轮未产生互动（退出码：${code ?? '未知'}${err}）。`)
    for (const n of notes) lines.push(`> ${n.text}`)
    lines.push('')
    return lines.join('\n')
  }

  let viewCount = 0
  let likeCount = 0
  let commentCount = 0
  let proactiveCount = 0
  let followupCount = 0
  let dynamicCount = pureDynamics.length

  for (const [bvid, evs] of byBvid) {
    const view = evs.find((e) => e.type === 'view') || {}
    const skip = skips.find((s) => s.bvid === bvid)
    const hist = historyView(bvid)
    const title = String(view.title || evs.find((e) => e.title)?.title || skip?.title || hist.title || '')
    const author = String(view.author || evs.find((e) => e.author)?.author || hist.author || '')
    const views = fmtViews(view.views ?? evs.find((e) => e.views)?.views ?? hist.views)
    const dur = fmtDuration(view.duration ?? evs.find((e) => e.duration)?.duration ?? hist.duration)
    const likes = evs.filter((e) => e.type === 'like').length
    const comments = evs.filter((e) => e.type === 'comment')
    const outs = evs.filter((e) => e.type === 'reply-out')
    const proactive = outs.filter((e) => e.kind === 'proactive')
    const followups = outs.filter((e) => e.kind !== 'proactive')
    const hasView = !!view.type
    if (hasView) viewCount += 1
    likeCount += likes
    commentCount += comments.length
    proactiveCount += proactive.length
    followupCount += followups.length

    if (reportLevel === 'brief') {
      lines.push(`- ${bvid}（${title || '-'}${author ? ` · ${author}` : ''}）：${actionSummaryOf(evs)}`)
      continue
    }

    lines.push(`### ${bvid}`)
    lines.push(`- 标题：${title || '-'}`)
    const meta = [author || '-', views ? `${views}播放` : '', dur].filter(Boolean).join(' · ')
    lines.push(`- UP：${meta}`)
    lines.push(`- 链接：https://www.bilibili.com/video/${bvid}`)
    if (skip) lines.push(`- 跳过：${skip.reason || '未说明'}`)
    if (hasView) lines.push('- 看过')
    if (likes) lines.push(`- 点赞${likes > 1 ? ` ×${likes}` : ''}`)
    for (const c of comments) {
      lines.push(`- 评论${c.venue ? `（${c.venue}）` : ''}${c.rpid ? `（rpid ${c.rpid}）` : ''}：\`${shortText(c.text, 120)}\``)
    }
    for (const r of proactive) {
      lines.push(`- 接话（→ rpid ${r.parent}${r.venue ? ` · ${r.venue}` : ''}）${r.rpid ? `（自己 rpid ${r.rpid}）` : ''}：\`${shortText(r.text, 120)}\``)
    }
    for (const r of followups) {
      lines.push(`- 跟进（→ rpid ${r.parent}）${r.rpid ? `（自己 rpid ${r.rpid}）` : ''}：\`${shortText(r.text, 120)}\``)
    }
    const scans = evs.filter((e) => e.type === 'reply-scan')
    if (scans.length && !scans.some((s) => s.decision === 'posted')) {
      const cands = scans.reduce((n, s) => n + (Array.isArray(s.candidates) ? s.candidates.length : 0), 0)
      lines.push(`- 接话扫描（候选 ${cands} · 未接${scans.find((s) => s.reason)?.reason ? `：${scans.find((s) => s.reason).reason}` : ''}）`)
    }
    lines.push('')
  }

  // 纯被跳过、没看过/没动作的视频（账本里只有 skip）
  for (const s of skips) {
    if (byBvid.has(s.bvid)) continue
    if (reportLevel === 'brief') {
      lines.push(`- ${s.bvid}（${s.title || '-'}${s.author ? ` · ${s.author}` : ''}）：跳过`)
    }
  }

  if (pureDynamics.length) {
    lines.push('### 纯文本动态')
    for (const d of pureDynamics) lines.push(`- \`${shortText(d.text, 120)}\`${d.id ? `（id ${d.id}）` : ''}`)
    lines.push('')
  }

  if (skips.length) {
    lines.push('跳过记录：')
    for (const s of skips) {
      lines.push(`- ${s.bvid}（${s.title || s.author || '-'}）：${s.reason || '未说明'}`)
    }
    lines.push('')
  }

  if (notes.length) {
    for (const n of notes) lines.push(`> ${n.text}`)
    lines.push('')
  }

  const sec = Math.max(0, Math.round(Number(durationMs) || 0) / 1000)
  for (const evs of byBvid.values()) dynamicCount += evs.filter((e) => e.type === 'dynamic').length
  lines.push(`> 总结：耗时 ${sec}s · 看 ${viewCount} 条 · 赞 ${likeCount} · 评 ${commentCount} · 接话 ${proactiveCount} · 跟进 ${followupCount} · 动态 ${dynamicCount} · 跳过 ${skips.length}`)
  return lines.join('\n')
}

/**
 * 渲染一轮的判重档案行（追加进 <家目录>/seen.md 的标准行格式）。
 *
 * 格式与 lib/api.js 的 parseSeenRows 兼容：
 *   - 2026-10-22 · 21:58 · 轮次 2026-10-22T13:58:00.000Z · -
 *   - 2026-10-22 · BV1xrnz6gEVD · 看过+赞过 · 标题
 *
 * 动作标签（与旧章程口径一致）：看过 / 赞过 / 评论过rpid N / 接话过rpid N→M / 跟进过rpid N→M / 分享过 / 跳过·原因
 *
 * @param {string} roundId 轮次 id
 * @param {object[]} events 全量账本事件
 * @param {{now?:Date}} opts
 * @returns {string}
 */
export function renderSeenLines(roundId, events, opts = {}) {
  if (!roundId) return ''
  const { now = new Date() } = opts
  const mine = (Array.isArray(events) ? events : []).filter((e) => e && e.round === roundId)
  const startMs = Date.parse(String(roundId))
  const startAt = Number.isFinite(startMs) ? new Date(startMs) : now
  const day = dayKeyOf(startAt.toISOString()) || dayKeyOf(now.toISOString())
  const hhmm = `${String(startAt.getHours()).padStart(2, '0')}:${String(startAt.getMinutes()).padStart(2, '0')}`
  const lines = [`- ${day} · ${hhmm} · 轮次 ${roundId} · -`]

  const byBvid = new Map()
  for (const e of mine) {
    const bv = bvidOfEvent(e)
    if (!bv || e.type === 'note') continue
    if (!byBvid.has(bv)) byBvid.set(bv, [])
    byBvid.get(bv).push(e)
  }
  for (const [bvid, evs] of byBvid) {
    const actions = []
    const push = (s) => { if (s && !actions.includes(s)) actions.push(s) }
    if (evs.some((e) => e.type === 'skip')) {
      const s = evs.find((e) => e.type === 'skip')
      // 只有跳过的视频带「跳过」；看过/互动过的视频跳过原因不写（跳过即没参与）
      if (!evs.some((e) => e.type !== 'skip')) {
        push(`跳过${s.reason ? `·${s.reason}` : ''}`)
      }
    }
    if (evs.some((e) => e.type === 'view')) push('看过')
    if (evs.some((e) => e.type === 'like')) push('赞过')
    for (const c of evs.filter((e) => e.type === 'comment')) push(c.rpid ? `评论过rpid ${c.rpid}` : '评论过')
    for (const r of evs.filter((e) => e.type === 'reply-out')) {
      const mine_rpid = r.rpid ?? '-'
      push(`${r.kind === 'proactive' ? '接话过' : '跟进过'}rpid ${r.parent}→${mine_rpid}`)
    }
    if (evs.some((e) => e.type === 'dynamic')) push('分享过')
    const view = evs.find((e) => e.type === 'view') || {}
    const title = String(view.title || evs.find((e) => e.title)?.title || '').replace(/\s+/g, ' ').trim()
    lines.push(`- ${day} · ${bvid} · ${actions.join('+') || '见过'} · ${title || '-'}`)
  }
  return lines.join('\n')
}

/** 供 index.js 复用：判重档案里该 round 是否已写过（幂等追加用）。 */
export const seenHasRound = (text, roundId) => !!roundId && String(text || '').includes(`轮次 ${roundId}`)

/** 同上：日报里该 round 是否已写过。 */
export const reportHasRound = (text, roundId) => !!roundId && String(text || '').includes(roundId)
