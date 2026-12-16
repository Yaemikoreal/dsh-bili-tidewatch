// 编译器：五块预算、位置纪律、确定性、语料库接入
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compilePersona, buildCore, buildTail, buildState } from '../lib/persona/compile.js'
import { BUDGET, TOTAL_MAX } from '../lib/persona/budget.js'
import { deriveState } from '../lib/persona/state.js'
import { smokeCard } from './fixtures/persona/smoke-card.js'

const stateAt = (hour, comments = []) => {
  const now = new Date(2026, 9, 26, hour, 10, 0) // 本地时间 2026-10-26
  const events = comments.map((text, i) => ({
    t: new Date(now.getTime() - (comments.length - i) * 60_000).toISOString(),
    type: 'comment',
    text,
  }))
  return deriveState({ events, card: smokeCard(), now })
}

test('五块都在预算内，总长不超上限', () => {
  const card = smokeCard()
  const out = compilePersona(card, { state: stateAt(15), bank: null, roundId: 'R1' })
  for (const [name, block] of Object.entries(out.blocks)) {
    assert.ok(block.len <= BUDGET[name], `${name} 超预算：${block.len} > ${BUDGET[name]}`)
  }
  assert.ok(out.stats.total <= TOTAL_MAX, `总长 ${out.stats.total} > ${TOTAL_MAX}`)
})

test('核心块：含身份与边界，且绝不泄露 creatorNotes', () => {
  const card = smokeCard()
  const core = buildCore(card)
  assert.match(core, /一个测试用的普通网友/)
  assert.match(core, /不是官方/)
  assert.ok(!core.includes('绝对不能被编译进 prompt'))
  const out = compilePersona(card, { state: stateAt(15), roundId: 'R1' })
  assert.ok(!out.text.includes('绝对不能被编译进 prompt'))
})

test('P5 最后一公里（演员脑）：只剩兴趣优先 + 红线，不再教自审', () => {
  const card = smokeCard()
  const tail = buildTail(card)
  const lines = tail.split('\n')
  assert.equal(lines.length, 2, '兴趣优先 1 行 + 红线 1 行')
  assert.match(tail, /兴趣优先/)
  assert.match(tail, /死也不碰/)
  // 自审口径已迁到质量门：尾注里不该再有这些
  assert.ok(!tail.includes('别收在判断上'), '收尾自审已移出门')
  assert.ok(!tail.includes('第一句'), '自足自审已移出门')
  assert.ok(!/\d+\)/.test(tail), '不再有编号清单')
})

test('P3 今日状态（演员脑）：只留心情与记忆，不含欠账/最近说过/字数', () => {
  const state = stateAt(2, ['欠得很', '原来是他自己切的屏', '我看完就记住这个了'])
  const block = buildState(state, { memoryText: '记得的事：吃过一碗饭' })
  assert.match(block, /时段：凌晨|今天/)
  assert.match(block, /记得的事/)
  // 形态欠账 / 最近说过 / 字数 / 表情提醒全部移出 prompt
  assert.ok(!block.includes('最近'), '最近说过已移出')
  assert.ok(!block.includes('优先「'), '欠账提醒已移出')
  assert.ok(!block.includes('字'), '字数口径已移出')
})

test('编译确定性：同一 (card,state,roundId) 输出完全一致', () => {
  const card = smokeCard()
  const state = stateAt(15)
  const a = compilePersona(card, { state, roundId: 'R1' })
  const b = compilePersona(card, { state, roundId: 'R1' })
  assert.equal(a.text, b.text)
})

test('演员脑：样本块不再注入（表达库与卡内样本都留库不进 prompt）', () => {
  const card = smokeCard()
  const bank = {
    spec: 'bili-fenshen.expression-bank/v1',
    buckets: {
      question: [{ text: '能隔空取奖杯吗？', status: 'active', source: 't' }],
    },
  }
  const out = compilePersona(card, { state: stateAt(15), bank, roundId: 'R1' })
  assert.equal(out.blocks.samples.text, '', '样本块应为空')
  assert.equal(out.used.expressionIds.length, 0, '不再记「本轮用过的例句」')
})
