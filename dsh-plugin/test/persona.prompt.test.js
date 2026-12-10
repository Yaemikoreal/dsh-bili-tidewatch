// P0/P1 关键回归：buildDutyPrompt 真的把（人设）拼进去了吗？
// 这是审计里 E1/E2 指出的空白 —— buildDutyPrompt 以前在 test/ 里 0 次调用。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HOME = mkdtempSync(join(tmpdir(), 'bf-persona-prompt-'))
process.env.BILI_FENSHEN_HOME = HOME

const { buildDutyPrompt } = await import('../index.js')
const { smokeCard } = await import('./fixtures/persona/smoke-card.js')

const whalePath = fileURLToPath(new URL('./fixtures/persona-whale.md', import.meta.url))
const baseCfg = {
  perDay: 5, commentsPerDay: 5, commentsPerRound: 2, likesPerDay: 10, dynamicsPerDay: 1, repliesPerRound: 2,
  keywords: [], followUids: [], avoidList: [], followAuto: false, followPerRound: 0,
}

test('legacy 人设：prompt 里有人设块（行为与升级前一致）', () => {
  const p = buildDutyPrompt({ ...baseCfg, personaPrompt: whalePath }, 'R-legacy')
  assert.match(p, /===== 人设（读自文件）/)
  assert.match(p, /值班简报/)
  assert.match(p, /本轮参数/)
  assert.ok(p.length < 24000, `prompt 过长：${p.length}`)
  // 注意：章程正文里也提到「你这会儿的状态」这个名字，所以要匹配**块标题**
  assert.doesNotMatch(p, /===== 你这会儿的状态 =====/, 'legacy 模式不该有 v2 后段')
})

test('v2 卡：prompt 有"前段（身份+生活）"和"后段（状态+手感+三行）"', () => {
  const card = smokeCard()
  const cardFile = join(HOME, 'persona', 'card.json')
  mkdirSync(join(HOME, 'persona'), { recursive: true })
  writeFileSync(cardFile, JSON.stringify(card, null, 2), 'utf8')
  writeFileSync(join(HOME, 'persona', 'active.json'), JSON.stringify({ mode: 'file', path: cardFile }), 'utf8')

  const p = buildDutyPrompt({ ...baseCfg, personaPrompt: '' }, 'R-card')
  // 2026-12-10：块标题去掉版本号与指令口吻
  assert.match(p, /===== 我记得的自己 =====/)
  assert.match(p, /一个测试用的普通网友/)
  assert.match(p, /===== 你这会儿的状态 =====/)
  assert.match(p, /===== 写之前，最后看几行 =====/)
  assert.doesNotMatch(p, /===== 手感（看落点） =====/, '演员脑：手感样本块已移出 prompt')
  // 位置纪律：身份在前段、尾注在整段最后
  assert.ok(p.indexOf('一个测试用的普通网友') < p.indexOf('值班简报'), '身份必须在简报之前')
  assert.ok(p.indexOf('写之前，最后看几行') > p.indexOf('本轮参数'), '尾注必须在参数之后')
  assert.ok(p.length < 24000, `prompt 过长：${p.length}`)
})

test('没有任何人设来源：降级为中性，不报错也不编人格', () => {
  // active 指向不存在的预设 ⇒ missing ⇒ 中性说明
  writeFileSync(join(HOME, 'persona', 'active.json'), JSON.stringify({ mode: 'preset', presetId: 'nope' }), 'utf8')
  const p = buildDutyPrompt({ ...baseCfg, personaPrompt: '' }, 'R-none')
  assert.match(p, /中性说话|没有拿到人设/)
  assert.match(p, /值班简报/)
})

test('本轮参数：主动接话改成单行配额说明（不再要求扫描留证）', () => {
  const p = buildDutyPrompt({ ...baseCfg, personaPrompt: '', replyOthersPerRound: 2 }, 'R-seen-empty')
  assert.match(p, /主动接话：从热评里挑值得接的进楼中楼（最多 2 条/, '接话要写成单行配额')
  assert.doesNotMatch(p, /接话扫描/, '接话扫描已从 prompt 删除（MCP 旁路自动记 reply-scan）')
  assert.doesNotMatch(p, /不写扫描 = 本轮不合规/, '不再用合规压力驱动扫描')
})
/* 2026-10-29 真实日志：配置 followPerRound=40，模型在「先扫哪几个 UP」上反复权衡，
 * 20 次工具预算先烧掉一截。注入时收口到 8（演员脑不再暴露“配置写了几”的收口说明）。 */
test('本轮参数：每轮抽查 40 收口到前 8 个 UP', () => {
  const p = buildDutyPrompt({ ...baseCfg, personaPrompt: '', followAuto: true, followPerRound: 40 }, 'R-follow')
  assert.match(p, /前 8 个/)
  assert.doesNotMatch(p, /前 40 个/)
})

test('本轮参数：已看过清单不再注入（判重已下沉到 MCP 工具层）', () => {
  const day = 86400_000
  const ev = (type, bvid, daysAgo) => ({ t: new Date(Date.now() - daysAgo * day).toISOString(), round: 'r', type, bvid })
  const events = [ev('view', 'BV1SeEnA0001', 1), ev('skip', 'BV1SeEnA0002', 3), ev('view', 'BV1SeEnA0003', 20)]
  const p = buildDutyPrompt({ ...baseCfg, personaPrompt: '' }, 'R-seen-filled', events)
  assert.doesNotMatch(p, /已看过清单/, '已看过清单不再进入 prompt')
  assert.doesNotMatch(p, /BV1SeEnA0001/, '账本 BV 列表不再拼进 prompt')
  assert.match(p, /系统已自动过滤、拦重复/, '要告诉模型判重由系统完成')
})
test('本轮参数：已回复清单不再注入，bili_reply 工具层硬拦（提示词瘦身）', () => {
  const day = 86400_000
  const iso = (d) => new Date(Date.now() - d * day).toISOString()
  const events = [
    { t: iso(1), round: 'r-a', type: 'reply-out', bvid: 'BV1TisX6dEFS', parent: 318480411329, text: '跟进话', rpid: 111 },
    { t: iso(1), round: 'r-a', type: 'reply-out', bvid: 'BV1Qsnt6HExf', parent: 318012908193, kind: 'proactive', text: '接话', rpid: 222 },
  ]
  const p = buildDutyPrompt({ ...baseCfg, personaPrompt: '' }, 'R-followup-list', events)
  assert.doesNotMatch(p, /已回复清单/, '已回复清单不再进入 prompt')
  assert.doesNotMatch(p, /318480411329/, '回复过的 rpid 不再拼进 prompt')
})

test('prompt 瘦身：不再出现账本/报告/判重等会计字眼', () => {
  const p = buildDutyPrompt({ ...baseCfg, personaPrompt: '', avoidList: ['某UP主'], replyOthersPerRound: 2 }, 'R-slim')
  for (const word of ['ledger.jsonl', 'seen.md', 'bili_ledger_append', 'bili_report_append',
    '报告契约', '记账契约', '判重表', '接话扫描', '报告头照抄']) {
    assert.equal(p.includes(word), false, `prompt 里不该再有「${word}」`)
  }
  assert.match(p, /系统已自动过滤、拦重复|自动记账归档/, '要明确告诉模型过滤/记账由系统完成')
  // 演员脑：自审口径（长度/收尾/原A是B）不再进 prompt
  for (const tell of ['收在判断上', '原来 A 是 B', '第一句单独拿出来']) {
    assert.equal(p.includes(tell), false, `自审口径「${tell}」应移出 prompt`)
  }
})
