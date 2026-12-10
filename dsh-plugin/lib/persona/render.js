/**
 * 注入分层装配（批次 2 起为渲染层入口）：把编译器产出的五块文本，按"两段"装成 C1/C2。
 *
 * 设计（§3.1 / §5）：
 *   - **C1**（章程之前）：core + lore 索引 —— 只放稳定事实，越短越好；
 *   - **C2**（整轮末尾）：state + samples + tail —— 行为贴生成点，越靠后越有效。
 *
 * 纯函数：同一 (card, state, bank, roundId, modes, degrade) 必得同一 c1/c2 字节。
 * `buildDutyPrompt` 只做"取数 → 调这里 → 拼装"，编译器细节全部留在 compile.js。
 * 旧入口 `layers.js` 保留同名薄转发，避免控制台/测试同时大改（§3.2）。
 */
import { compilePersona, buildCore, buildTail, buildState, renderPersonaText } from './compile.js'
import { POSITION_DEFAULTS, RENDER_POSITIONS, resolveBudget } from './budget.js'

export { compilePersona, buildCore, buildTail, buildState, renderPersonaText }

/** 人设两段的块标题（与升级前逐字一致，改动会改变注入字节）。 */
export const LAYER_TITLES = Object.freeze({
  // 2026-12-10：标题不再带版本号与"按这个来说话"的指令口吻——那是"你在扮演"的自我暗示。
  core: () => '我记得的自己',
  lore: () => '你的生活（相关时才用；要用先读正文）',
  state: () => '你这会儿的状态',
  samples: () => '手感（看落点，别抄内容）',
  tail: () => '写之前，最后看几行',
})

/** 块标题的固定顺序（决定 c1/c2 内部顺序，与编译器的五块顺序同源）。 */
const BLOCK_ORDER = Object.freeze(['core', 'lore', 'state', 'samples', 'tail'])

const banner = (title) => `\n\n===== ${title} =====\n`
const END = '===== 人设结束 =====\n'

/**
 * 解析注入位置：读卡 `render.position` 优先，缺省看 POSITION_DEFAULTS。
 * 未知值按缺省处理（校验由 validateCard 负责，运行时不让坏配置把 prompt 拆坏）。
 */
export const resolvePosition = (card = {}) => {
  const raw = card?.render?.position
  const out = { ...POSITION_DEFAULTS }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const k of BLOCK_ORDER) {
      if (RENDER_POSITIONS.includes(raw[k])) out[k] = raw[k]
    }
  }
  return out
}

const isBefore = (pos) => String(pos || '').startsWith('before')

/**
 * 装配两段注入。
 *
 * @param {object} opts
 * @param {object} opts.card 生效卡
 * @param {object} opts.state deriveState 的结果
 * @param {object|null} [opts.bank] 表达库
 * @param {Date} [opts.now] 时间（透传给编译器/抽样；抽样实际用 roundId seed）
 * @param {object|null} [opts.modes] 场域字数（W1-2）；null = 旧口径单一 modeMax
 * @param {object|null} [opts.budget] 生效五块预算（缺省读卡 render.budget）
 * @param {string[]} [opts.degrade] 降级动作（W1-5）
 * @param {object|null} [opts.used] 预留给调用方传入的已用素材（本轮不消费，冷却表仍在 state 里）
 * @param {string} [opts.roundId] 抽样 seed / 逐轮复现
 * @param {string} [opts.loreDir] 见闻正文目录（绝对路径提示）
 * @param {string} [opts.memoryText] W7-1 记忆段（已在 load 阶段按相关性/半衰期算好并渲染）
 * @param {string} [opts.selfCorrect] W7-3 体检自纠（一句动作提示）
 * @returns {{c1:string, c2:string, used:object, stats:object, blocks:object,
 *            notes:string[], targetForm:string, degraded:string[], tag:string, position:object, budget:object}}
 */
export const buildLayers = ({
  card = {}, state = {}, bank = null, now = new Date(), modes = null, budget = null,
  degrade = [], used = null, roundId = 'round', loreDir = 'persona/lore', memoryText = '', selfCorrect = '',
} = {}) => {
  const position = resolvePosition(card)
  const effBudget = budget || resolveBudget(card)
  const compiled = compilePersona(card, { state, bank, now, roundId, modes, budget: effBudget, degrade, loreDir, memoryText, selfCorrect })
  const tag = `${card.id}@${card.version}`
  const titleOf = (k) => LAYER_TITLES[k](tag)
  const textOf = (k) => compiled.blocks?.[k]?.text || ''

  const beforeKeys = BLOCK_ORDER.filter((k) => isBefore(position[k]))
  const afterKeys = BLOCK_ORDER.filter((k) => !isBefore(position[k]))

  // C1：章程之前。core 恒出标题（身份是常驻的，空也占位），其余块有内容才出；
  //     块与块之间多一个空行（与升级前的 before 逐字节一致）。
  let c1 = ''
  let first = true
  for (const k of beforeKeys) {
    const text = textOf(k)
    if (k !== 'core' && !text) continue
    c1 += `${first ? '' : '\n'}${banner(titleOf(k))}${text}\n`
    first = false
  }
  if (c1) c1 += END

  // C2：整轮末尾。只出有内容的块；banner 自带前导空行（与升级前的 after 逐字节一致）。
  let c2 = ''
  for (const k of afterKeys) {
    const text = textOf(k)
    if (!text) continue
    c2 += `${banner(titleOf(k))}${text}\n`
  }

  return {
    c1,
    c2,
    used: used || compiled.used || { loreIds: [], canonKeys: [], expressionIds: [] },
    stats: compiled.stats,
    blocks: compiled.blocks,
    notes: compiled.notes || [],
    targetForm: compiled.targetForm,
    degraded: compiled.degraded || [],
    tag,
    position,
    budget: effBudget,
  }
}
