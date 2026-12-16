// dsh-plugin/test/report-render.test.js
// PLAN-2026-12-09-PROMPT-OFFLOAD Batch 3：轮末确定性渲染（账本 → 日报段 / seen.md 档案行）。
// 纯函数测试：不碰 IO；与 lib/api.js 的 parseSeenRows 交叉验证格式兼容。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { periodLabelOf, renderRoundReport, renderSeenLines, seenHasRound, reportHasRound } from '../lib/report-render.js'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApiHandler } from '../lib/api.js'

const RID = '2026-12-09T02:10:00.000Z'
const t = (s) => `2026-12-09T02:1${s}.000Z`

const EVENTS = [
  { t: t(1), round: RID, type: 'persona-inject', personaTag: 'whale@1.0.0' },
  { t: t(1), round: RID, type: 'view', bvid: 'BV1aaaa11111', title: '一个测试视频', author: '测试UP', views: 123456, duration: 754, source: 'follow' },
  { t: t(2), round: RID, type: 'like', bvid: 'BV1aaaa11111' },
  { t: t(3), round: RID, type: 'comment', bvid: 'BV1aaaa11111', text: '我以为这是教学，结果是整活', rpid: 1001, venue: '普通区' },
  { t: t(4), round: RID, type: 'reply-scan', bvid: 'BV1aaaa11111', candidates: [{ rpid: 77, user: 'a', like: 3 }, { rpid: 78, user: 'b', like: 1 }], decision: 'posted', targetRpid: 77, postedRpid: 2002 },
  { t: t(5), round: RID, type: 'reply-out', bvid: 'BV1aaaa11111', parent: 77, text: '这句我也想问', rpid: 2002, kind: 'proactive', venue: '普通区' },
  { t: t(6), round: RID, type: 'view', bvid: 'BV2bbbb22222', title: '第二个', author: 'UP2', views: 9999, duration: 61 },
  { t: t(7), round: RID, type: 'reply-out', bvid: 'BV2bbbb22222', parent: 88, text: '多谢捧场', rpid: 2003 },
  { t: t(8), round: RID, type: 'dynamic', text: '今天看到的这个视频太离谱了' },
  { t: t(9), round: RID, type: 'skip', bvid: 'BV3cccc33333', title: '标题党', author: 'UP3', reason: '不看清单：UP3' },
  { t: '2026-12-09T02:20:00.000Z', round: 'other-round', type: 'view', bvid: 'BV9zzzz99999' },
]

test('periodLabelOf：六个时段', () => {
  const at = (h) => new Date(2026, 11, 9, h, 0, 0)
  assert.equal(periodLabelOf(at(3)), '凌晨轮')
  assert.equal(periodLabelOf(at(8)), '上午轮')
  assert.equal(periodLabelOf(at(12)), '中午轮')
  assert.equal(periodLabelOf(at(15)), '下午轮')
  assert.equal(periodLabelOf(at(18)), '傍晚轮')
  assert.equal(periodLabelOf(at(23)), '深夜轮')
})

test('renderRoundReport(full)：标题带 round id、同 BV 多动作合并、人设行、跳过清单、总结', () => {
  const md = renderRoundReport(RID, EVENTS, {
    now: new Date(2026, 11, 9, 2, 30), reportLevel: 'full', code: 0, durationMs: 95000, personaTag: 'whale@1.0.0',
  })
  assert.match(md, /^## 凌晨轮（round id 2026-12-09T02:10:00\.000Z）/)
  assert.match(md, /人设：whale@1\.0\.0/)
  assert.ok(!md.includes('BV9zzzz99999'), '别的 round 的事件不渲染')
  // 第一个 BV 小节：看过 + 点赞 + 评论 + 接话，且不重复输出 posted 扫描
  const sec1 = md.slice(md.indexOf('### BV1aaaa11111'), md.indexOf('### BV2bbbb22222'))
  assert.match(sec1, /- 看过/)
  assert.match(sec1, /- 点赞/)
  assert.match(sec1, /- 评论（普通区）（rpid 1001）：`我以为这是教学，结果是整活`/)
  assert.match(sec1, /- 接话（→ rpid 77 · 普通区）（自己 rpid 2002）：`这句我也想问`/)
  assert.ok(!sec1.includes('接话扫描'), 'posted 的扫描与接话重复，不该再列一次')
  assert.match(sec1, /12\.3万播放 · 12:34/)
  // 跟进
  assert.match(md, /- 跟进（→ rpid 88）（自己 rpid 2003）：`多谢捧场`/)
  // 纯文本动态段
  assert.match(md, /### 纯文本动态/)
  // 跳过清单
  assert.match(md, /跳过记录：/)
  assert.match(md, /- BV3cccc33333（标题党）：不看清单：UP3/)
  // 总结行
  assert.match(md, /> 总结：耗时 95s · 看 2 条 · 赞 1 · 评 1 · 接话 1 · 跟进 1 · 动态 1 · 跳过 1/)
})

test('renderRoundReport：本轮无 view 的旧视频，从全量账本回查标题与作者', () => {
  const events = [
    { t: '2026-12-08T10:00:00.000Z', round: 'old', type: 'view', bvid: 'BV1aaaa11111', title: '老视频', author: '老UP', views: 4200, duration: 300 },
    { t: t(2), round: RID, type: 'reply-out', bvid: 'BV1aaaa11111', parent: 900, text: '跟一句', rpid: 3001 },
  ]
  const md = renderRoundReport(RID, events, { now: new Date(2026, 11, 9, 2, 30), reportLevel: 'full' })
  const sec = md.slice(md.indexOf('### BV1aaaa11111'))
  assert.match(sec, /- 标题：老视频/)
  assert.match(sec, /- UP：老UP · 4200播放 · 05:00/)
  assert.ok(!sec.includes('- 看过'), '历史 view 只补展示字段，不算本轮看过')
})

test('renderRoundReport(brief)：每个 BV 一行', () => {
  const md = renderRoundReport(RID, EVENTS, { reportLevel: 'brief' })
  assert.match(md, /^- BV1aaaa11111（一个测试视频 · 测试UP）：点赞 \/ 评论（rpid 1001）：`我以为这是教学，结果是整活` \/ 接话（→ rpid 77）：`这句我也想问`$/m)
  assert.match(md, /^- BV2bbbb22222（第二个 · UP2）：跟进（→ rpid 88）：`多谢捧场`$/m)
})

test('renderRoundReport(off)：返回空串', () => {
  assert.equal(renderRoundReport(RID, EVENTS, { reportLevel: 'off' }), '')
})

test('renderRoundReport：空轮异常也留一行可追踪记录（含退出码与原因）', () => {
  const md = renderRoundReport(RID, [{ t: t(1), round: RID, type: 'round-end', code: 'timeout' }], {
    reportLevel: 'full', code: 'timeout', roundError: '硬超时（20 分钟）被强杀',
    now: new Date(2026, 11, 9, 2, 30),
  })
  assert.match(md, /## 凌晨轮（round id 2026-12-09T02:10:00\.000Z）/)
  assert.match(md, /> 本轮未产生互动（退出码：timeout；硬超时（20 分钟）被强杀）。/)
})

test('renderRoundReport：只有 skip 的 round 不渲染空小节，只进跳过清单', () => {
  const md = renderRoundReport(RID, [EVENTS.find((e) => e.type === 'skip')], { reportLevel: 'full' })
  assert.ok(!md.includes('### BV3cccc33333'), '纯跳过不生成视频小节')
  assert.match(md, /跳过记录：/)
})

test('renderSeenLines：轮次标记 + 每 BV 一行，动作标签与旧口径一致', () => {
  // 轮次标记的日期/时刻取自 round id 本身（ISO 的 UTC 字段），与报告头（本地时段）口径不同
  const text = renderSeenLines(RID, EVENTS)
  const lines = text.split('\n')
  // 轮次标记的日期/时刻取自 round id 字段本身（凌晨 UTC ⇒ 本地可能是另一个小时），只锁格式
  assert.match(lines[0], /^- \d{4}-\d{2}-\d{2} · \d{2}:\d{2} · 轮次 2026-12-09T02:10:00\.000Z · -$/)
  assert.ok(lines.includes('- 2026-12-09 · BV1aaaa11111 · 看过+赞过+评论过rpid 1001+接话过rpid 77→2002 · 一个测试视频'))
  assert.ok(lines.includes('- 2026-12-09 · BV2bbbb22222 · 看过+跟进过rpid 88→2003 · 第二个'))
  assert.ok(lines.includes('- 2026-12-09 · BV3cccc33333 · 跳过·不看清单：UP3 · 标题党'))
})

test('renderSeenLines：与 lib/api.js 的 parseSeenRows 交叉验证（格式兼容）', async () => {
  const text = renderSeenLines(RID, EVENTS)
  const rows = await parseSeenViaApi(text)
  const a = rows.find((r) => r.bvid === 'BV1aaaa11111')
  assert.ok(a, 'BV1aaaa11111 必须能被解析出来')
  assert.match(a.action, /看过\+赞过\+评论过rpid 1001\+接话过rpid 77→2002/)
  assert.equal(a.title, '一个测试视频')
  const b = rows.find((r) => r.bvid === 'BV2bbbb22222')
  assert.match(b.action, /跟进过rpid 88→2003/)
  assert.equal(rows.filter((r) => !r.bvid).length, 1, '轮次标记行作为备注行保留')
  assert.equal(a.date, '2026-12-09')
})
test('幂等标记：seenHasRound / reportHasRound', () => {
  const seen = renderSeenLines(RID, EVENTS)
  assert.equal(seenHasRound(seen, RID), true)
  assert.equal(seenHasRound(seen, '2026-12-09T09:00:00.000Z'), false)
  const rep = renderRoundReport(RID, EVENTS, {})
  assert.equal(reportHasRound(rep, RID), true)
  assert.equal(reportHasRound('# 2026-12-09\n\n## 上午轮（round id 2026-12-09T09:00:00.000Z）', RID), false)
})

/* 无 DSH 宿主：把文本写进临时 seen.md，走路由工厂的 GET /seen 解析（不依赖内部导出）。 */
async function parseSeenViaApi(text) {
  const dir = mkdtempSync(join(tmpdir(), 'bf-render-seen-'))
  const seenFile = join(dir, 'seen.md')
  writeFileSync(seenFile, text, 'utf8')
  const handler = createApiHandler({ home: dir, seenFile })
  let body = ''
  const res = { writeHead() {}, end(s) { body = String(s || '') } }
  await handler({ method: 'GET', url: '/api/bili-fenshen/seen', headers: {} }, res)
  return JSON.parse(body || '{}').rows || []
}
