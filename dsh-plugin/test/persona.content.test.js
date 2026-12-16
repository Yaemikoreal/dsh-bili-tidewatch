// dsh-plugin/test/persona.content.test.js
// 批次 3 内容与选择的结构评测（设计 §4.3 / §9.1 / §9.3）：
// 仓库 seed 体量与字段、第一人称内容、P4 1–2 条原文、尾注 3 行、扩库合并。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

import { compilePersona } from '../lib/persona/compile.js'
import { deriveState } from '../lib/persona/state.js'
import { BUCKETS, EXPRESSION_LIMITS, normalizeBank } from '../lib/persona/expression.js'
import { mergeBanks, BANK_BUCKET_MAX } from '../lib/persona/store.js'
import { resolveBudget, TOTAL_MAX } from '../lib/persona/budget.js'

const readJson = (rel) => JSON.parse(readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8'))
const seed = readJson('../prompts/persona/expression-bank.seed.json')
const whale = readJson('../prompts/persona/whale.card.json')
const loreDir = fileURLToPath(new URL('../prompts/persona/lore', import.meta.url))

test('seed 库体量与字段：100–150 条、15–25/形态、≤50 字且无重复', () => {
  const all = BUCKETS.flatMap((form) => (seed.buckets[form] || []).map((e) => ({ form, ...e })))
  assert.ok(all.length >= 100 && all.length <= 150, `seed 总数 ${all.length} 应在 100–150`)
  for (const form of BUCKETS) {
    const list = seed.buckets[form] || []
    assert.ok(list.length >= 15 && list.length <= 25, `${form} ${list.length} 条应在 15–25`)
  }
  const texts = new Set()
  for (const e of all) {
    assert.ok(typeof e.text === 'string' && e.text.trim(), `${e.form} 缺 text`)
    assert.ok([...e.text].length <= EXPRESSION_LIMITS.seedMaxChars, `${e.form} 超 50 字：${e.text}`)
    assert.ok(!/[\r\n]/.test(e.text), `${e.form} 文本不能含换行：${e.text}`)
    assert.ok(typeof e.source === 'string' && e.source.trim(), `${e.form} 缺 source：${e.text}`)
    assert.ok(!/@|https?:\/\/|www\./i.test(e.text), `${e.form} 文本含链接或 @：${e.text}`)
    assert.ok(typeof e.situation === 'string' && e.situation.trim(), `${e.form} 缺 situation：${e.text}`)
    assert.ok(typeof e.style === 'string' && e.style.trim(), `${e.form} 缺 style：${e.text}`)
    assert.ok([...e.situation].length <= EXPRESSION_LIMITS.situationMax, `${e.form} situation 超 20 字`)
    assert.ok([...e.style].length <= EXPRESSION_LIMITS.styleMax, `${e.form} style 超 20 字`)
    assert.ok(!texts.has(e.text), `seed 文本重复：${e.text}`)
    texts.add(e.text)
  }
  assert.equal(seed.spec, 'bili-fenshen.expression-bank/v1')
})

test('第一人称不变量：卡的身份/背景/自述与 6 条 lore 正文、facts 都含「我」', () => {
  for (const key of ['oneLiner', 'background', 'selfAwareness']) {
    assert.ok(String(whale.identity[key]).includes('我'), `whale.identity.${key} 必须是第一人称`)
  }
  assert.equal(whale.loreIndex.length, 6)
  const files = readdirSync(loreDir).filter((f) => f.endsWith('.md'))
  assert.equal(files.length, 6, 'lore 正文应为 6 条')
  for (const l of whale.loreIndex) {
    assert.ok(l.oneLine.length <= 30, `${l.id} oneLine 超 30 字`)
    // 演员脑版卡用 3–6 个触发词（3329768）；旧的批三口径是 2–4。
    assert.ok(l.keys.length >= 2 && l.keys.length <= 6, `${l.id} keys 应为 2–6 个`)
    assert.ok(files.includes(`${l.id}.md`), `${l.id} 缺正文文件`)
  }
  for (const f of files) {
    const raw = readFileSync(`${loreDir}/${f}`, 'utf8')
    // 兼容 Windows 工作区的 CRLF（core.autocrlf=true）：把 \r\n 归一成 \n 再匹配。
    const m = /^---\n([\s\S]*?)\n---\n\n([\s\S]*)$/.exec(raw.replace(/\r\n/g, '\n'))
    assert.ok(m, `${f} frontmatter 格式不对`)
    // 演员脑：自称「本鱼」与「我」一样是第一人称，两种自称都接受（3329768）。
    const selfFirst = (t) => String(t).includes('我') || String(t).includes('本鱼')
    assert.ok(selfFirst(m[2]), `${f} 正文必须是第一人称`)
    const factsLine = m[1].match(/^facts:\s*(\[.*\])$/m)
    assert.ok(factsLine, `${f} 缺 facts`)
    const facts = JSON.parse(factsLine[1])
    // 演员脑：facts 可以是第一人称或无主语句（隐含主语=我），不再强制出现「我」。
    assert.ok(facts.length > 0, `${f} facts 至少一条`)
  }
})

test('P4（演员脑）：不再注入种子样本——samples 块恒为空', () => {
  const now = new Date(2026, 11, 8, 15, 0)
  const state = deriveState({ events: [], card: whale, now })
  const bank = normalizeBank(seed)
  const out = compilePersona(whale, { state, bank, roundId: 'content-P4', now })
  // 演员脑：模型靠角色语言自己说话，不再照抄示例（3329768）。
  assert.equal(out.blocks.samples.text, '', 'samples 块应为空')
  assert.equal(out.blocks.samples.len, 0, 'samples 块长度应为 0')
  assert.ok(out.blocks.samples.len <= out.budget.samples, 'P4 不超块预算')
})

test('尾注（演员脑）：兴趣优先 + 红线 2 行 + 预算合计不超总上限', () => {
  const now = new Date(2026, 11, 8, 15, 0)
  const state = deriveState({ events: [], card: whale, now })
  const out = compilePersona(whale, { state, bank: null, roundId: 'content-tail', now })
  const tail = out.blocks.tail.text
  // 演员脑：尾注只留「兴趣优先 + 红线」，自审/场域/剧院行全部移出（3329768）
  assert.equal(tail.split('\n').length, 2)
  assert.match(tail, /死也不碰/)
  assert.ok(tail.includes(whale.behaviorStyle.interestFirst))
  const budget = resolveBudget(whale)
  assert.ok(Object.values(budget).reduce((a, b) => a + b, 0) <= TOTAL_MAX, '五块预算合计超总上限')
  assert.equal(out.budget.core, budget.core)
})

test('本机扩库：按 id 覆盖、按 text 并入，超 500/桶显式记 trimmed', () => {
  const base = { spec: 'b', buckets: { reaction: [{ id: 'a', text: '旧句' }, { text: '无 id 旧句' }] } }
  const extra = { spec: 'x', buckets: { reaction: [{ id: 'a', text: '覆盖句' }, { text: '无 id 旧句', heat: 9 }, { text: '新句' }] } }
  const merged = mergeBanks(base, extra)
  assert.equal(merged.spec, 'x')
  assert.deepEqual(merged.buckets.reaction.map((e) => e.text), ['覆盖句', '无 id 旧句', '新句'])
  assert.equal(merged.buckets.reaction[1].heat, 9)

  const many = { buckets: { reaction: Array.from({ length: BANK_BUCKET_MAX + 2 }, (_, i) => ({ text: `e${i}` })) } }
  const out = mergeBanks({ buckets: {} }, many)
  assert.equal(out.buckets.reaction.length, BANK_BUCKET_MAX)
  assert.equal(out.trimmed.reaction, 2)
})

// 防回归：seed 是 JSON，不允许被某种脚本写坏；用 node 自身再解析一次（不依赖测试进程的 import 缓存）。
test('seed JSON 可被独立进程解析', () => {
  const file = fileURLToPath(new URL('../prompts/persona/expression-bank.seed.json', import.meta.url))
  const out = execFileSync(process.execPath, ['-e', `JSON.parse(require('fs').readFileSync(${JSON.stringify(file)},'utf8'));console.log('ok')`], { encoding: 'utf8' })
  assert.equal(out.trim(), 'ok')
})
