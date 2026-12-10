/**
 * 重生成 whale 编译快照（`test/fixtures/persona/whale.compile.snapshot.json`）。
 *
 * 只在**卡内容或编译口径有意变更**后手动跑；生成后必须 `npm test` 通过，
 * 并在提交信息里逐条说明 c1/c2 的变化（字节级锁的纪律见 persona.layers.test.js 头注释）。
 *
 * 用法：node scripts/regen-snapshot.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const { buildLayers } = await import('../lib/persona/layers.js')
const { compilePersona } = await import('../lib/persona/compile.js')
const { deriveState } = await import('../lib/persona/state.js')

const root = new URL('../', import.meta.url)
const card = JSON.parse(readFileSync(fileURLToPath(new URL('prompts/persona/whale.card.json', root)), 'utf8'))
const snapPath = fileURLToPath(new URL('test/fixtures/persona/whale.compile.snapshot.json', root))
const old = JSON.parse(readFileSync(snapPath, 'utf8'))

const now = old.meta.now
const roundId = old.meta.roundId
const state = deriveState({ events: [], card, now: new Date(now) })
const layer = buildLayers({ card, state, bank: null, roundId })
const out = compilePersona(card, { state, bank: null, roundId })

const next = {
  meta: { ...old.meta, card: `${card.id}@${card.version}`, updatedAt: new Date().toISOString() },
  c1: layer.c1,
  c2: layer.c2,
  compileText: out.text,
  used: out.used,
  blocks: Object.fromEntries(Object.entries(out.blocks).map(([k, b]) => [k, { len: b.len, max: b.max }])),
}
writeFileSync(snapPath, JSON.stringify(next, null, 2) + '\n', 'utf8')
console.log(`快照已更新：${snapPath}`)
console.log(`c1 ${old.c1.length} → ${next.c1.length} 字符；c2 ${old.c2.length} → ${next.c2.length} 字符`)
