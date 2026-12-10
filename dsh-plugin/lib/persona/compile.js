/**
 * 编译器：人设卡 → 五块注入文本（P1 常驻 / P2 见闻索引 / P3 今日状态 / P4 语料样本 / P5 最后一公里）。
 *
 * 位置即设计（酒馆规范 + 我们的日志实测）：
 *   - **事实常驻、行为末尾**：身份/口味/红线在 P1（缺了必错）；"别收在判断上"在 P5（越靠近生成点越强）。
 *   - **示例靠后、数量极少**：P4 只给同形态 3–5 条，多了会变模板、被逐字复读。
 *   - **末尾位是竞争性资源**：P5 只写约束、**不写具体句子**（给"标准收尾 5 选 1"会让 6 句里 5 句同格）。
 *   - **欠账是数据**："最近 5 条欠哪种形态"由宿主算，不让模型自己数。
 *   - **场域不同、字数不同**：评论 100 / 楼中楼 40 / 动态 60（W1-2），与时段上限取更严。
 *
 * 纯函数：同一 (card, state, bank, roundId, modes, degrade) 必得同一输出。
 */
import { fitBlock, summarize, resolveBudget } from './budget.js'
import { resolveLoreIndex, renderLoreIndex } from './lore.js'
import { usedToday } from './state.js'

const wrap = (title, body) => (body ? `===== ${title} =====\n${body}\n` : '')

/**
 * 说话方式（常驻）：只留"我说话是什么样"的描述，**不写任何数字规则**。
 *
 * 2026-12-10（A 方案）：字数/标点/表情次数全部移出 prompt——它们是质量门的判据
 * （lint.js 读同一份卡），写进人设只会让模型边写边数，反而更像照着规范答题。
 * 低频词 `jargon.allow` 仍保留：它不是判据而是"我偶尔会用的词"。
 */
const renderVoice = (v = {}) => {
  const bits = []
  if (Array.isArray(v.register) && v.register.length) bits.push(`我说话${v.register.join('、')}`)
  if (Array.isArray(v.jargon?.allow) && v.jargon.allow.length) {
    bits.push(`低频词可用但少用：${v.jargon.allow.join('、')}`)
  }
  const lines = []
  if (bits.length) lines.push(bits.join('；') + '。')
  const i = v.intensity || {}
  if (i['轻'] || i['中'] || i['重']) {
    lines.push(`有点反应时喊「${i['轻'] || ''}」，有点意思喊「${i['中'] || ''}」，真绷不住就「${i['重'] || ''}」。`)
  }
  return lines.join('\n')
}

/**
 * canon 的"今天用过了吗"判定。
 *
 * 冷却表里 canonUsed 存的是**日期**（`YYYY-MM-DD`，见 state.js recordUsage），与 lore 存时间戳不同。
 * 优先用 `state.date`（deriveState 派生，纯函数可复现）；拿不到就退回 usedToday 的当天口径。
 */
export const canonUsedOn = (state, key) => {
  const at = state?.canonUsed?.[key]
  if (typeof at !== 'string') return false
  const day = state?.date
  return day ? at.slice(0, 10) === day : usedToday(state?.canonUsed, key)
}

/**
 * 挑选本轮要注入的 canon（最多 6 条，且跳过今天已经讲过的）。
 *
 * 为什么必须有这一步：`state.js:167` 一直在写 `canonUsed`，但全仓没有读取方 ⇒
 * canon 的"同一天不重复讲同一个梗"是空转的（W0-1 T2）。
 * 为什么是 6 而不是 4：卡里 6 条 canon 各有触发场景（问 AI / 夸可爱 / 骂营销号 / 问运营 /
 * 求三连 / 问画师），截到 4 会把后两条（求三连、问画师）永远丢掉——这两条正是 md 里有的
 * （W1-6 diff B12）。core 预算 1500 装得下（实测 core 仍 <1300）。
 */
export const pickCanon = (card = {}, state = {}) =>
  (card?.canon || [])
    .filter((c) => c && c.when && c.say)
    .filter((c) => !canonUsedOn(state, c.when))
    .slice(0, 6)

/* ───────────────── 核心块：叙述流（A 方案 2026-12-10） ─────────────────
 * 形状从"标签 + 条款"改成"我在说话"：
 *   外层（普通网友在场感，card.actor.outer）→ 我是谁 → 我怎么说 → 我在意什么 → 我不干什么 → 有人问起我
 * 为什么：卡里数据本来是第一人称人话，旧实现用 `性格：/矛盾：/红线：` 类目标签去串，
 * 模型读到的是"关于一个角色的设定清单"，不是"一个角色的自我认知"——这是"生硬扮演"的根因。
 * 纯函数、零新增字段：只重组既有数据。 */

const stripEnd = (s) => String(s || '').trim().replace(/[。.]$/, '')

/**
 * 叙述段：我是谁（oneLiner / background / selfAwareness / boundaries，本来就是第一人称）。
 *
 * boundaries 拼进这里而不是单开一节：它们读起来就是「我这个人承认什么、不装什么」，
 * 原先另起一段长罗列反而是最像审查条款的地方。整段 = 核心块里「我在意什么」的底色。
 */
const renderIdentity = (id = {}) => {
  const one = stripEnd(id.oneLiner)
  const bg = String(id.background || '').trim()
  // 一句身份 + 一段外形：中间补「。 」防止「本鱼」蓝发… 粘成一坨
  const head = one && bg ? `${one}。${bg}` : one || bg
  return [
    head,
    String(id.selfAwareness || '').trim(),
    (id.boundaries || []).filter(Boolean).join(''),
  ].filter(Boolean).join('')
}

/** 叙述段：我的性子（traits 取行为句 + 矛盾 + 破防，揉成自述，不带类目标签）。 */
const renderTemper = (m = {}) => {
  const behaviors = (m.traits || []).map((x) => x?.behaviors?.[0]).filter(Boolean)
  const bits = []
  if (behaviors.length) bits.push(behaviors.slice(0, 4).join('；'))
  if (m.contradictions?.length) bits.push(m.contradictions.slice(0, 2).join('；'))
  if (m.emotion?.breakingPoint) bits.push(m.emotion.breakingPoint)
  return bits.length ? bits.join('。') + '。' : ''
}

/** 叙述段：我在意什么（taste 品味 + 标准）。 */
const renderTaste = (t = {}) => {
  const watch = (t.watch || []).slice(0, 5)
  const bits = []
  if (watch.length) bits.push(`我平时爱看${watch.join('、')}`)
  if (t.criteria?.length) bits.push(t.criteria.slice(0, 2).join('；'))
  return bits.length ? bits.join('，') + '。' : ''
}

/** 叙述段：我的底线（stance + redlines；boundaries 归身份段）。 */
const renderValues = (card = {}) => {
  const lines = []
  for (const s of (card.stance || []).slice(0, 3)) {
    const att = String(s.attitude || '')
    // 「不站队」+「只说现象」→「AI 拉踩我不站队，只说现象，哪家差我不评。」
    const neg = att.startsWith('不') ? `${s.topic}我${att}` : `${s.topic}上我${att}`
    lines.push(`${neg}${s.how ? `，${s.how}` : ''}。`)
  }
  const red = (card.redlines || []).slice(0, 4)
    .map((r) => (r.rule && r.instead ? `${r.rule}我不碰也不感兴趣，${stripEnd(r.instead)}` : ''))
    .filter(Boolean)
  if (red.length) lines.push(red.join('；') + '。')
  return lines.join('\n')
}

/**
 * canon 触发场景前补主语：`被问 X` → `有人问 X`；`问 X` → `有人问 X`；
 * `有人 X` 原样。其余（`看到…` 这类）就前置「要是」。
 */
const canonLead = (when) => {
  const w = String(when || '').trim()
  if (w.startsWith('有人')) return w
  if (w.startsWith('被问')) return `有人问${w.slice(2)}`
  if (w.startsWith('被')) return `有人${w}`
  if (w.startsWith('问')) return `有人${w}`
  return w
}

/** 叙述段：有人问起我（canon 从 `when →「say」` 改成"有人问我…我就说…"）。 */
const renderCanon = (card = {}, state = {}) =>
  pickCanon(card, state).map((c) => `${canonLead(c.when)}，我就说「${stripEnd(c.say)}」。`).join('\n')

/**
 * P1 常驻核心（叙述流）：外层 + 我是谁 + 我怎么说 + 我的性子 + 我在意什么 + 我的底线 + 有人问起我。
 *
 * 内部按段用单行 + `\n` 分隔：超预算时 fitText 整行丢，丢掉一条叙述比腰斩一段好读。
 */
export const buildCore = (card = {}, { state = {} } = {}) => {
  const sections = [
    String(card.actor?.outer || '').trim(),
    renderIdentity(card.identity || {}),
    renderVoice(card.voice || {}),
    renderTemper(card.mindset || {}),
    renderTaste(card.taste || {}),
    renderValues(card),
    renderCanon(card, state),
  ].filter(Boolean)
  return sections.join('\n')
}

/**
 * P3 今日状态：只留「今天什么心情」+「记得的事」。
 *
 * 2026-12-09（演员脑）：形态欠账 / 最近说过 / 表情频率 / 字数口径**全部移出 prompt**——
 * 这些是宿主替模型做的算术、是写完再自审的东西。它们改由质量门（lint）在落地时校验，
 * 不合格就打回让模型重写；模型只该知道自己「今天是什么状态」，不该在写时同时兼审查员。
 *
 * @param {object} state deriveState 的输出
 * @param {object} [opts]
 * @param {boolean} [opts.shrink] 降级动作 `state:shrink`：丢掉记忆段，只保心情一句话
 * @param {string} [opts.memoryText] W7-1 记忆段（已渲染好的人话；空串=不注入）
 * @param {string} [opts.selfCorrect] W7-3 体检自纠（一句人话；空串=不注入）——保留它与记忆同理：
 *        它是「这一条别带表情」这类人话提醒，不是让模型自己数数字。
 */
export const buildState = (state = {}, { shrink = false, memoryText = '', selfCorrect = '' } = {}) => {
  if (!state) return ''
  const lines = []
  const mood = state.mood || {}
  const tod = state.timeOfDay || {}
  const head = [
    mood.label ? `今天${mood.label}` : '',
    mood.energy ? `精力 ${mood.energy}` : '',
    mood.patience ? `耐心 ${mood.patience}` : '',
    tod.label ? `时段：${tod.label}` : '',
    tod.note && tod.key && (tod.key === 'late' || tod.key === 'deep') ? tod.note : '',
  ].filter(Boolean)
  if (head.length) lines.push(head.join('，') + '。')

  // W7-1 记忆：放 C2 通道（状态块）；降级时也一起丢。
  if (!shrink && memoryText) lines.push(memoryText)
  // W7-3 体检自纠：一句动作提示（人话，不含数字）。
  if (!shrink && selfCorrect) lines.push(`⚠️ ${selfCorrect}`)
  return lines.join('\n')
}

/**
 * P5 最后一公里：越靠近生成点越有效，但**只写信念与约束，不教模型自审**。
 *
 * 2026-12-09（演员脑）：删掉了「别收在判断上 / 收法轮换 / 第一句自足 / 字数封顶」这些
 * 让模型写完再检查自己的行——它们改由质量门在落地时校验（不合格回打，见 lint.js + mcp _lint_precheck）。
 * 这里只剩真正属于「我这个人」的两件事：挑视频看兴趣，以及少数几条我死也不碰的线。
 *
 * @param {object} card
 */
export const buildTail = (card = {}) => {
  // 红线只取**短标签**：尾注是竞争性资源，整句抄进末尾会把行撑成一段。
  // 取第一个分隔符（：/（/、）之前的标签；标签本身太长才退回卡里的 id。
  const shortRule = (r) => {
    const label = String(r?.rule || '').split(/[：:（(]/)[0].replace(/[，,。；;\s]/g, '').trim()
    return label.length >= 2 && label.length <= 14 ? label : String(r?.id || label).trim()
  }
  const rules = (card.redlines || [])
    .filter((r) => r.severity === 'block')
    .slice(0, 3)
    .map(shortRule)
    .filter(Boolean)
  const lines = []
  // 兴趣优先：决定「这条值不值得我开口」——是信念，不是自审。
  const interestFirst = String(card.behaviorStyle?.interestFirst || '').trim()
  if (interestFirst) lines.push(interestFirst.replace(/[。.]$/, '') + '。')
  // 红线：少数几条我死也不碰的线。
  lines.push(`这几条线我死也不碰：${rules.length ? rules.join('、') : '政治地域性别饭圈；冒充真人'}。`)
  return lines.join('\n')
}

/**
 * 五块 → 单段文本（控制台预览 / 调试用；与 compilePersona(...).text 是同一份拼装）。
 * @param {object} blocks
 */
export const renderPersonaText = (blocks = {}) => [
  wrap('你是谁（按这个来）', blocks.core?.text),
  wrap('你的生活（相关时才用；要用先读正文）', blocks.lore?.text),
  wrap('你这会儿的状态', blocks.state?.text),
  wrap('写之前，最后看几行', blocks.tail?.text),
].filter(Boolean).join('\n')

/**
 * 编译整份人设。
 *
 * @param {object} card
 * @param {object} ctx
 * @param {object} ctx.state  deriveState 的结果
 * @param {object} [ctx.budget] 生效五块预算（缺省读卡 `render.budget`，再缺省 BUDGET）
 * @param {string[]} [ctx.degrade] 降级动作（W1-5）：lore:shrink / lore:drop / state:shrink / state:drop
 *        （samples:* 已无对象——演员脑不再注入样本块）
 * @param {string} [ctx.loreDir] 见闻正文目录（给索引提示绝对路径）
 * @param {string} [ctx.memoryText] W7-1 记忆段（人话）
 * @param {string} [ctx.selfCorrect] W7-3 体检自纠（一句人话）
 * @returns {{text:string, blocks:object, stats:object, notes:string[], targetForm:string, used:object,
 *            budget:object, loreIndex:Array, degraded:string[]}}
 */
export const compilePersona = (card = {}, ctx = {}) => {
  const {
    state = {}, budget = null, degrade = [],
    loreDir = 'persona/lore', memoryText = '', selfCorrect = '',
  } = ctx
  const notes = []
  const actions = Array.isArray(degrade) ? degradesOnly(degrade) : []
  const has = (a) => actions.includes(a)
  const effBudget = budget || resolveBudget(card)

  // 欠账（forms/debt）仍由宿主派生并记账——但**不再注入 prompt**，也不驱动抽样本。
  // 演员脑：模型不该知道自己「欠哪种形态」；形态分布与收尾由质量门在地面校验。

  // P2 见闻索引（正文按需读，这里只放索引 + 绝对路径提示）
  const loreEntries = resolveLoreIndex(card, state)
  const loreMax = has('lore:shrink') ? 5 : 8
  const loreText = renderLoreIndex(loreEntries, { dir: loreDir, maxItems: loreMax })
  const loreBlock = fitBlock('lore', has('lore:drop') ? '' : loreText, effBudget)

  const stateText = buildState(state, { shrink: has('state:shrink'), memoryText, selfCorrect })
  const blocks = {
    core: fitBlock('core', buildCore(card, { state }), effBudget),
    lore: loreBlock,
    state: fitBlock('state', has('state:drop') ? '' : stateText, effBudget),
    // samples 块保留字段（预算/统计/降级契约不变），但演员脑**不再往里塞样本**：
    // 模型靠角色语言自己说，不再照抄示例。表达库/卡内 samples 仍在，只是不进 prompt。
    samples: fitBlock('samples', '', effBudget),
    tail: fitBlock('tail', buildTail(card), effBudget),
  }

  let text = renderPersonaText(blocks)

  const stats = summarize(blocks)
  // 整轮 prompt 的降级由宿主在拼完 prompt 后按 guardPrompt 决定（这里只报块级统计）
  if (stats.over.length) notes.push(`块超预算：${stats.over.join(', ')}`)
  if (stats.overTotal) notes.push(`人设总长 ${stats.total} > ${stats.totalMax}`)
  if (actions.length) notes.push(`人设降级：${actions.join('、')}`)

  // ⭐ 冷却表的事实来源：这一轮"摆到台面上"的见闻索引 / canon / 语料条目。
  //    宿主在轮末用 recordUsage 回写；否则 usedToday 永远判 false，「同一天不重复讲同一件事」
  //    从未生效（recordUsage 此前只有测试调用）。
  const used = {
    loreIds: has('lore:drop')
      ? []
      // 只记**真正摆出来的那几条里**还没用过的（索引被截断时，后面的本来就没注入）
      : loreEntries.slice(0, loreMax).filter((e) => !e.usedToday).map((e) => e.id),
    // 只记**实际注入**的 canon（已按冷却表过滤），否则今天讲过的会被重复记一遍
    canonKeys: pickCanon(card, state).map((c) => c.when),
    // 演员脑不再往 prompt 塞表达库样本 ⇒ 冷却表没有「本轮用了哪些例句」可记
    expressionIds: [],
  }

  return {
    text, blocks, stats, notes, targetForm: '', used,
    budget: effBudget,
    loreIndex: loreEntries,       // W1-0 c3Hints 用：W6 生成期命中见闻正文的索引
    degraded: actions,            // W1-5：实际执行的降级动作（供 W2-1 写 persona-inject.degraded）
  }
}

/** 只保留已知降级动作（未知项忽略，避免脏输入把编译搞坏）。 */
const KNOWN_DEGRADE = ['lore:shrink', 'lore:drop', 'samples:half', 'samples:drop', 'state:shrink', 'state:drop']
const degradesOnly = (list) => list.map((x) => String(x)).filter((x) => KNOWN_DEGRADE.includes(x))
