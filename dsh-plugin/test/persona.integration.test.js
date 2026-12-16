// 门面与存储：播种、legacy 直通、卡模式、缺失降级、保存与版本、预算守卫
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { TOTAL_MAX } from '../lib/persona/budget.js'

const HOME = mkdtempSync(join(tmpdir(), 'bf-persona-home-'))
process.env.BILI_FENSHEN_HOME = HOME

const {
  resolvePersona, previewPersona, personaHealth, seedIfEmpty, readActive, writeActive,
  loadCard, saveCard, listVersions, guardPrompt,
} = await import('../lib/persona/index.js')
const { smokeCard } = await import('./fixtures/persona/smoke-card.js')

const whalePath = fileURLToPath(new URL('./fixtures/persona-whale.md', import.meta.url))

test('播种：空家目录 ⇒ 默认 preset:whale（开箱即用）', () => {
  const r = seedIfEmpty({ legacyPrompt: '' })
  assert.equal(r.seeded, true)
  assert.equal(readActive().mode, 'preset')
  assert.equal(readActive().presetId, 'whale')
  const again = seedIfEmpty({ legacyPrompt: '' })
  assert.equal(again.seeded, false)
  assert.equal(again.reason, 'already-configured')
})

test('播种：配置了旧 personaPrompt 就不覆盖（legacy 优先）', () => {
  const home2 = mkdtempSync(join(tmpdir(), 'bf-persona-home2-'))
  const old = process.env.BILI_FENSHEN_HOME
  process.env.BILI_FENSHEN_HOME = home2
  try {
    const r = seedIfEmpty({ legacyPrompt: whalePath })
    assert.equal(r.seeded, false)
    assert.equal(r.reason, 'legacy-inline')
  } finally {
    process.env.BILI_FENSHEN_HOME = old
  }
})

test('legacy 直通：行为与升级前一致（人设块 + 读自文件 note）', () => {
  const r = resolvePersona({ cfg: { personaPrompt: whalePath }, roundId: 'R1' })
  assert.equal(r.mode, 'legacy')
  assert.match(r.before, /===== 人设（读自文件）/)
  assert.match(r.before, /按这个来说话/)
  assert.equal(r.after, '', 'legacy 模式没有后段')
})

test('legacy 直通：路径不存在 ⇒ 记警告并回落卡链路（W3-5 不再静默注入警告块）', () => {
  const r = resolvePersona({ cfg: { personaPrompt: join(HOME, 'nope.md') }, roundId: 'R1' })
  // 旧行为：mode='legacy' 并注入一段"没人设/按中性说话"的警告块 —— 主人会以为人设在生效。
  assert.notEqual(r.mode, 'legacy', '解析失败不该继续冒充 legacy 成功')
  assert.ok(r.mode === 'card' || r.mode === 'missing', `应回落卡链路，实际 ${r.mode}`)
  assert.ok(r.notes.some((n) => /personaPrompt 解析失败/.test(n)), '必须在 notes 里说清解析失败且已回落')
})

test('W3-5：personaPrompt 支持 preset:<id>（走卡链路，不 legacy 直通）', () => {
  const r = resolvePersona({ cfg: { personaPrompt: 'preset:whale' }, roundId: 'R1' })
  assert.equal(r.mode, 'card')
  assert.match(r.personaTag, /^whale@/)
  assert.match(r.before, /===== 我记得的自己 =====/)
})

test('W3-5：personaPrompt 支持相对路径（按插件根解析）', () => {
  const r = resolvePersona({ cfg: { personaPrompt: 'test/fixtures/persona-whale.md' }, roundId: 'R1' })
  assert.equal(r.mode, 'legacy', '相对路径能解析就仍走 legacy 直通（行为不变）')
  assert.match(r.before, /按这个来说话/)
  assert.match(r.before, /读自文件/)
})

test('W3-5：personaHealth 不再对 legacy 无条件 ok（路径写错要能看见）', () => {
  const bad = personaHealth({ cfg: { personaPrompt: join(HOME, 'nope.md') } })
  assert.equal(bad.ok, false, '路径不存在时健康检查必须是红的')
  assert.match(bad.detail, /解析失败|不存在/)
  const good = personaHealth({ cfg: { personaPrompt: whalePath } })
  assert.equal(good.ok, true)
  assert.match(good.detail, /读自文件/)
  const pre = personaHealth({ cfg: { personaPrompt: 'preset:whale' } })
  assert.equal(pre.mode, 'card')
  assert.equal(pre.ok, true)
})

test('卡模式：before 含身份与标签，after 含状态/手感/尾注', () => {
  const card = smokeCard()
  const cardFile = join(HOME, 'persona', 'card.json')
  mkdirSync(join(HOME, 'persona'), { recursive: true })
  writeFileSync(cardFile, JSON.stringify(card, null, 2), 'utf8')
  writeActive({ mode: 'file', path: cardFile })

  const r = resolvePersona({ cfg: {}, roundId: 'R1', now: new Date(2026, 9, 26, 15, 0) })
  assert.equal(r.mode, 'card')
  assert.match(r.before, /===== 我记得的自己 =====/)
  assert.match(r.before, /一个测试用的普通网友/)
  assert.match(r.before, /你的生活/)
  assert.match(r.after, /你这会儿的状态/)
  assert.match(r.after, /写之前，最后看几行/)
  assert.ok(r.stats.total <= TOTAL_MAX)
})

test('卡模式：预设不存在 ⇒ missing 且不把路径当人设', () => {
  writeActive({ mode: 'preset', presetId: 'no-such-preset' })
  const r = resolvePersona({ cfg: {}, roundId: 'R1' })
  assert.equal(r.mode, 'missing')
  assert.match(r.before, /中性说话/)
  assert.ok(r.notes.length > 0)
})

test('保存：非法卡被拒，合法卡写版本快照并切到 file 模式', () => {
  const bad = smokeCard()
  bad.voice.moves = []
  const r1 = saveCard(bad)
  assert.equal(r1.ok, false)
  assert.ok(r1.errors.length > 0)

  const good = smokeCard()
  good.version = '2.0.1'
  const r2 = saveCard(good)
  assert.equal(r2.ok, true, JSON.stringify(r2.errors || []))
  assert.equal(readActive().mode, 'file')
  const loaded = loadCard(readActive())
  assert.equal(loaded.card.version, '2.0.1')
  assert.ok(listVersions().length >= 1)
  assert.ok(existsSync(join(HOME, 'persona', 'versions')))
})

test('预览：不落盘，返回编译文本 + L0 + 预算', () => {
  const r = previewPersona({ card: smokeCard(), roundId: 'P1' })
  assert.equal(r.ok, true)
  assert.ok(r.text.length > 100)
  assert.equal(r.l0.checks.length, 6)
  assert.ok(r.stats.total > 0)
})

test('健康度：卡模式能报出版本与字符数', () => {
  const h = personaHealth({ cfg: {} })
  assert.equal(h.mode, 'card')
  assert.match(h.detail, /@2\.0\.1/)
})

test('预览=生产：同源输入下 before/after/stats 与 resolvePersona 一致（P0-7）', () => {
  const now = new Date(2026, 9, 26, 15, 0)
  const events = Array.from({ length: 6 }, (_, i) => ({
    t: new Date(now.getTime() - (6 - i) * 60_000).toISOString(),
    type: 'comment',
    bvid: 'BV1Preview0001',
    text: i % 2 ? '这条太强了' : '我的猫也这样[doge]',
  }))
  const cfg = { keywords: ['猫'] }
  const live = resolvePersona({ cfg, events, now, roundId: 'P0-7', modes: 'card' })
  const preview = previewPersona({ cfg, events, now, roundId: 'P0-7', modes: 'card' })
  assert.equal(preview.ok, true)
  assert.equal(preview.before, live.before, 'C1 必须与生产逐字节一致')
  assert.equal(preview.after, live.after, 'C2 必须与生产逐字节一致')
  assert.equal(preview.stats.total, live.stats.total)
  assert.deepEqual(preview.memory, live.memory, '预览必须看到同一份记忆输入')
  assert.equal(preview.checkup.selfCorrect, live.checkup.selfCorrect, '预览必须看到同一份体检自纠')
})

test('prompt 预算守卫：ok / warn / over 三档', () => {
  assert.equal(guardPrompt('x'.repeat(100)).level, 'ok')
  assert.equal(guardPrompt('x'.repeat(20000)).level, 'ok')
  assert.equal(guardPrompt('x'.repeat(20001)).level, 'warn')
  assert.equal(guardPrompt('x'.repeat(24001)).level, 'over')
})
