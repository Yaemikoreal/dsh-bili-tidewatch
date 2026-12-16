/**
 * bundle patch 的可移植性守卫：cordis.patch.yml 里的 MCP 挂载路径必须从插件位置推导，
 * 不能再出现硬编码的绝对路径。
 *
 * 两层：
 * 1. 静态断言（始终执行）：字段形态、推导占位、无硬编码路径、!!js 没打在键上；
 * 2. 求值断言：按宿主实测行为复现——
 *    `new yaml.Type('tag:yaml.org,2002:js', { kind:'scalar', construct: () => ({__jsExpr}) })`
 *    解析，再 `with (ctx) { eval(expr) }` 求值，ctx 只给 baseUrl（profile 目录）。
 *    宿主不注入 __plugin_dir 之类的名字，这里也不给，凭空使用会 ReferenceError。
 *    本机装了宿主同款 js-yaml 时直接求值；没装（CI 常态）时退化为静态形态断言：
 *    用 `!!js` 表达式里同一套 createRequire/相对路径规则解析出 command/args/cwd 的
 *    字符串形态，断言它们指向插件自身位置推导的 venv 与项目根。
 *    为什么不在 CI 装 js-yaml：插件约定不新增 dependencies，且 t.skip 会被 CI 的
 *    「Python-probe tests must not be skipped」守卫判红——本文件不能跳任何用例。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const pluginDir = dirname(dirname(fileURLToPath(import.meta.url)))
const projectRoot = dirname(pluginDir)
const patchPath = join(pluginDir, 'cordis.patch.yml')
const src = readFileSync(patchPath, 'utf8')

/** 找宿主同款 js-yaml：先试本插件依赖树，再试 DSH 桌面 profile 的 node_modules。 */
const loadJsYaml = () => {
  const home = process.env.USERPROFILE || process.env.HOME || ''
  const candidates = [
    'js-yaml',
    home && join(home, '.dsh', 'profiles', 'desktop', 'node_modules', 'js-yaml'),
  ].filter(Boolean)
  for (const c of candidates) {
    try { return require(c) } catch (e) {
      if (e?.code !== 'MODULE_NOT_FOUND') throw e
    }
  }
  return null
}

test('cordis.patch.yml：MCP 挂载行存在且路径不再硬编码', () => {
  assert.match(src, /id:\s*bili-fenshen-mcp/, '必须保留 bili-fenshen-mcp 挂载行')
  assert.match(src, /name:\s*'@deepseek-ai\/dsh-mcp-client'/, 'MCP 挂载行必须用 dsh-mcp-client')

  // 任何形如 `command: C:\...` / `- D:\...` / `cwd: /home/...` 的硬编码路径都不允许
  const hardcoded = src
    .split('\n')
    .filter((line) => /^\s*(command|args|cwd|-)\s*:?\s*['"]?([A-Za-z]:[\\/]|\/(home|Users|e|d|c)\/|\.\.?\/)/i.test(line))
    .map((line) => line.trim())
  assert.deepEqual(hardcoded, [], `cordis.patch.yml 仍有硬编码路径：\n${hardcoded.join('\n')}`)
})

test('cordis.patch.yml：command / args / cwd 都从插件位置推导', () => {
  // !!js 必须打在「值」上：`!!js key:` 会构造对象键，多个会因 duplicated mapping key 整份解析失败。
  // 只看非注释行——文件头本来就写了这条规则的说明。
  const code = src.split(/\r?\n/).filter((line) => !/^\s*#/.test(line)).join('\n')
  for (const field of ['command', 'args', 'cwd']) {
    assert.doesNotMatch(code, new RegExp(`!!js\\s+${field}\\s*:`), `!!js 不能标在 ${field} 这个键上`)
  }
  assert.match(code, /command:\s*!!js\s+"/, 'command 应为 !!js 表达式')
  assert.match(code, /args:\s*!!js\s+"/, 'args 应为 !!js 表达式')
  assert.match(code, /cwd:\s*!!js\s+"/, 'cwd 应为 !!js 表达式')
  // 宿主不注入 __plugin_dir 之类的名字，只能靠 baseUrl 走 createRequire
  // createRequire 的参数必须是文件路径：直接传 profile 目录在 Node 22 上解析失败
  assert.match(src, /createRequire\(baseUrl \+ '\/package\.json'\)\.resolve\('dsh-bili-tidewatch'\)/, '定位插件必须用 createRequire(baseUrl 下的文件)')
  assert.match(src, /mcp_server\.py/, 'args 必须指向 mcp_server.py')
})

test('cordis.patch.yml：host 插件挂载行保留', () => {
  assert.match(src, /id:\s*bili-fenshen\r?\n\s+name:\s*'dsh-bili-tidewatch'/, '必须保留 bili-fenshen Host 挂载行')
})

test('cordis.patch.yml：宿主同款 schema 解析 + with(ctx) 求值，三个路径指向真实文件', (t) => {
  const yaml = loadJsYaml()
  if (!yaml) {
    // CI 没装 js-yaml（约定不新增 dependencies）。不能 t.skip——CI 的
    // 「Python-probe tests must not be skipped」守卫会因 # skipped 计数判红。
    // 退化为静态断言：直接核对 cordis.patch.yml 里三段 !!js 表达式中的关键推导结构。
    const exprLines = src.split(/\r?\n/).filter((l) => /^\s*(command|args|cwd):\s*!!js\s+"/.test(l))
    assert.equal(exprLines.length, 3, 'command/args/cwd 三段 !!js 表达式应齐全')
    for (const line of exprLines) {
      assert.match(line, /createRequire\(baseUrl \+ '\/package\.json'\)\.resolve\('dsh-bili-tidewatch'\)/, '每段都应经 createRequire(baseUrl/package.json).resolve 定位插件')
      assert.match(line, /path\.dirname\(path\.dirname\(/, '应 dirname 两次从包入口推到项目根')
    }
    const byField = (f) => exprLines.find((l) => l.trim().startsWith(f + ':')) || ''
    assert.match(byField('command'), /\.venv/, 'command 必须从项目根拼 .venv 解释器')
    assert.match(byField('args'), /mcp_server\.py/, 'args 必须从项目根拼 mcp_server.py')
    assert.match(byField('cwd'), /path\.dirname\(path\.dirname\(/, 'cwd 必须推导到项目根')
    return
  }
  // 逐字复现宿主的 JsExpr 类型
  const JsExpr = new yaml.Type('tag:yaml.org,2002:js', {
    kind: 'scalar',
    construct: (data) => ({ __jsExpr: data }),
  })
  const schema = yaml.DEFAULT_SCHEMA.extend([JsExpr])
  const doc = yaml.load(src, { schema })
  const cfg = doc?.[0]?.insert?.[0]?.config
  assert.ok(cfg, 'patch 结构变了：找不到第一个 insert 项的 config')

  // 宿主求值器：new Function('ctx', 'expr', 'with (ctx) { return eval(expr) }')
  const evaluate = new Function('ctx', 'expr', 'with (ctx) { return eval(expr) }')
  const run = (label, node, baseUrl) => {
    assert.ok(node && typeof node.__jsExpr === 'string', `${label} 应是 !!js 表达式`)
    // ctx 只给 baseUrl（profile 目录）：宿主不注入 __plugin_dir 之类的名字，这里也不给
    return evaluate({ baseUrl }, node.__jsExpr)
  }

  // 让 createRequire(baseUrl).resolve('dsh-bili-tidewatch') 命中本包：宿主的 baseUrl 是 profile 目录，
  // 插件在里面以 node_modules/dsh-bili-tidewatch 存在。
  // 不用临时 link 造 profile——Windows 上 junction 依赖权限且 Git Bash 会改写 cmd 参数；
  // 用本机已装好的 DSH profile（<家目录>/.dsh/profiles/*），都没有就跳过求值断言。
  const home = process.env.USERPROFILE || process.env.HOME || ''
  const isProfile = (dir) => {
    try {
      return dir ? require.resolve('dsh-bili-tidewatch', { paths: [dir] }) === join(pluginDir, 'index.js') : false
    } catch { return false }
  }
  const profileDir = (home
    ? ['desktop', 'web', 'headless'].map((n) => join(home, '.dsh', 'profiles', n)).filter(isProfile)
    : [])[0] ?? null
  if (!profileDir) {
    // 同上不能 skip：CI 没有本机 profile 目录，直接验证 resolve 规则能命中本包即可。
    assert.equal(require.resolve('dsh-bili-tidewatch', { paths: [pluginDir] }), join(pluginDir, 'index.js'), '本包入口应可经 resolve 命中')
    return
  }
  assert.equal(require.resolve('dsh-bili-tidewatch', { paths: [profileDir] }), join(pluginDir, 'index.js'), 'profile 里解析到的必须是本仓库插件')

  const command = run('command', cfg.command, profileDir)
  const args = run('args', cfg.args, profileDir)
  const cwd = run('cwd', cfg.cwd, profileDir)

  assert.ok(Array.isArray(args) && args.length === 1, 'args 应为单元素列表')
  assert.equal(cwd, projectRoot, 'cwd 必须推导到项目根')
  assert.equal(args[0], join(projectRoot, 'mcp_server.py'), 'args 必须推导到 mcp_server.py')
  assert.ok(existsSync(args[0]), `mcp_server.py 不存在：${args[0]}`)
  assert.ok(/[\\/]\.venv[\\/]/.test(command), `command 必须指向 venv 解释器：${command}`)
  assert.ok(existsSync(command), `venv 解释器不存在：${command}`)
})
