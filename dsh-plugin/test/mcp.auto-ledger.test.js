// dsh-plugin/test/mcp.auto-ledger.test.js
// PLAN-2026-12-09-PROMPT-OFFLOAD Batch 2：MCP 层自动判重过滤、写工具硬拦截与旁路自动记账。
//
// 纪律：
//   1. 家目录隔离：BILI_FENSHEN_HOME 指向 mkdtemp，不碰真实 ~/.dsh/bili-fenshen；
//   2. 全程离线：monkeypatch bilibili_api 的搜索/热门/关注/评论/动态对象，没有任何 B站 请求；
//   3. 值班开关只通过环境变量打开；最后一段验证"未设置时行为 100% 不变"。
//   4. 没有 Python + bilibili_api/mcp 依赖时整体 skip。
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '..', '..')

const PYTHON = (() => {
  const candidates = [
    process.env.BILI_PYTHON,
    join(REPO_ROOT, '.venv', 'Scripts', 'python.exe'),
    join(REPO_ROOT, '.venv', 'bin', 'python'),
    'python',
    'python3',
  ].filter(Boolean)
  for (const bin of candidates) {
    if ((bin.includes('/') || bin.includes('\\')) && !existsSync(bin)) continue
    const probe = spawnSync(bin, ['-c', "import importlib.util as u, sys; sys.exit(0 if u.find_spec('bilibili_api') and u.find_spec('mcp') else 1)"], {
      cwd: REPO_ROOT, encoding: 'utf8', timeout: 30000,
    })
    if (probe.status === 0) return bin
  }
  return ''
})()

const ROOT = mkdtempSync(join(tmpdir(), 'bf-autoledger-'))
after(() => { try { rmSync(ROOT, { recursive: true, force: true }) } catch { /* 清理失败不掩盖结果 */ } })

const ROUND = '2026-12-09T03:00:00.000Z'
const CRED = join(ROOT, 'cred.json')
writeFileSync(CRED, JSON.stringify({ sessdata: 'test', bili_jct: 'test', buvid3: 'test', dedeuserid: '42' }), 'utf8')

const SCRIPT = `
import sys, os, json, asyncio
sys.path.insert(0, ${JSON.stringify(REPO_ROOT)})
os.environ['PYTHONUTF8'] = '1'

def fresh_home(name, env):
    """切家目录 + 清账本缓存 + 重置轮内状态，模拟一次新的值班子进程。"""
    d = os.path.join(${JSON.stringify(ROOT)}, name)
    os.makedirs(d, exist_ok=True)
    os.environ['BILI_FENSHEN_HOME'] = d
    for k in ('BILI_AUTO_LEDGER', 'BILI_DUTY_AUTO_FILTER', 'BILI_BAN_REPEAT', 'BILI_AVOID_LIST'):
        os.environ.pop(k, None)
    os.environ.update(env)
    import mcp_server as M
    install_mocks(M)  # 网络替身在切目录时就装好（bili_received_replies 会顺带做旁路复核）
    M._ledger_cache._sig = None
    M._ledger_cache._events = []
    for name_ in ('_session_seen_bvids', '_session_viewed_bvids', '_session_skipped_bvids',
                  '_session_liked_bvids', '_session_commented_bvids', '_session_proactive_posted',
                  '_notified_reply_rpids', '_session_replied_targets'):
        getattr(M, name_).clear()
    M._session_scanned_comments.clear()
    M._video_meta_cache.clear()
    M._seen_bvids.invalidate()  # 已看清单的内存缓存也要切到新家目录
    return M, d

def install_mocks(M):
    """monkeypatch 网络对象（bilibili_api 在本进程内共享同一模块对象）。"""
    class FakeSearch:
        @staticmethod
        async def search_by_type(**kw):
            # 第一页 3 条；后续页空 → num=10 时只会重复这 3 条
            return {'result': [
                {'bvid': 'BV1xrnz6gEVD', 'aid': 1, 'title': '新视频一', 'author': '阿甲', 'play': 100, 'review': 1, 'video_review': 0, 'duration': '03:04', 'description': ''},
                {'bvid': 'BV1AHnB6NEhM', 'aid': 2, 'title': '看过的', 'author': '阿乙', 'play': 2, 'review': 0, 'video_review': 0, 'duration': '01:00', 'description': ''},
                {'bvid': 'BV1XynB6EEiM', 'aid': 3, 'title': '某UP主的新片测评', 'author': '无关', 'play': 3, 'review': 0, 'video_review': 0, 'duration': '02:00', 'description': ''},
            ]}
    class FakeHot:
        @staticmethod
        async def get_hot_videos(pn=1, ps=20):
            return {'list': [
                {'bvid': 'BV1Qsnt6HExf', 'title': '热门新', 'owner': {'name': '热UP'}, 'stat': {'view': 5000}, 'duration': 300},
                {'bvid': 'BV1AHnB6NEhM', 'title': '看过的', 'owner': {'name': '热UP'}, 'stat': {'view': 1}},
            ]}
    # 只替换 Video.get_info（其余方法/类属性保持不变，bilibili_api 的内部校验不被打断）
    async def fake_get_info(self):
        return {'aid': 9, 'cid': 1, 'title': '详情标题', 'owner': {'name': '详情UP'}, 'stat': {'view': 123}, 'duration': 65, 'pages': []}
    M.video.Video.get_info = fake_get_info
    async def fake_like(self, status=True):
        return {'code': 0, 'data': {}}
    M.video.Video.like = fake_like
    M.video.Video.get_subtitle = lambda self, cid=0: (_ for _ in ()).throw(RuntimeError('no sub'))
    M.video.Video.get_danmakus = lambda self, page_index=0: []
    class FakeCommentApi:
        class CommentResourceType: VIDEO = 1
        @staticmethod
        async def send_comment(**kw):
            return {'rpid': 900000 + (kw.get('parent') or 0) % 1000}
    class FakeUser:
        def __init__(self, *a, **kw): pass
        async def get_followings(self, **kw):
            return {'list': [{'mid': 7, 'uname': '关注的UP'}], 'total': 1}
        async def get_videos(self, **kw):
            return {'list': {'vlist': [{'bvid': 'BV1TisX6dEFS', 'title': '关注流新', 'play': 1, 'comment': 0, 'created': 1, 'length': '1:05', 'description': ''}]}}
    class FakeSession:
        @staticmethod
        async def get_replies(credential=None):
            # 5501 在预置账本里已回过（reply-out.parent）⇒ 值班模式下应被过滤掉
            return {'items': [
                {'item': {'uri': 'https://www.bilibili.com/video/BV1AHnB6NEhM', 'source_id': 5501}, 'id': 1},
                {'item': {'uri': 'https://www.bilibili.com/video/BV1xrnz6gEVD', 'source_id': 5502}, 'id': 2},
            ]}
    class FakeDynamic:
        @staticmethod
        async def send_dynamic(info=None, credential=None):
            return {'dyn_id': '777123'}
    M.search.search_by_type = FakeSearch.search_by_type
    M.hot.get_hot_videos = FakeHot.get_hot_videos
    M.user.User = FakeUser
    M.session.get_replies = FakeSession.get_replies
    M.comment.send_comment = FakeCommentApi.send_comment
    M.dynamic.send_dynamic = FakeDynamic.send_dynamic

def read_ledger(d):
    p = os.path.join(d, 'ledger.jsonl')
    if not os.path.exists(p):
        return []
    out = []
    for line in open(p, encoding='utf-8').read().splitlines():
        if line.strip():
            out.append(json.loads(line))
    return out

round_id = ${JSON.stringify(ROUND)}
cred_file = ${JSON.stringify(CRED)}
out = {}

# ───────── ① 值班模式：读工具过滤 + 写工具旁路记账 ─────────
M, home = fresh_home('duty', {'BILI_AUTO_LEDGER': '1', 'BILI_DUTY_AUTO_FILTER': '1',
                              'BILI_FENSHEN_ROUND_ID': round_id,
                              'BILI_CRED_FILE': cred_file,
                              'BILI_AVOID_LIST': json.dumps(['某UP主'])})
with open(os.path.join(home, 'ledger.jsonl'), 'w', encoding='utf-8') as f:
    f.write(json.dumps({'t': '2026-12-08T01:00:00.000Z', 'round': 'old', 'type': 'view', 'bvid': 'BV1AHnB6NEhM'}) + chr(10))
    f.write(json.dumps({'t': '2026-12-08T01:05:00.000Z', 'round': 'old', 'type': 'reply-out', 'bvid': 'BV1AHnB6NEhM', 'parent': 5501, 'text': '回过'}) + chr(10))
install_mocks(M)

M._flush_auto_reply_scans_lock = lambda: M._flush_auto_reply_scans()
async def duty_cases():
    r = {}
    r['search'] = json.loads(await M.bili_search('测试', 10))
    r['hot'] = json.loads(await M.bili_hot_videos())
    r['user'] = json.loads(await M.bili_user_videos(7))
    r['recv'] = json.loads(await M.bili_received_replies())
    r['info'] = json.loads(await M.bili_video_info('BV1xrnz6gEVD'))
    r['comments'] = json.loads(await M.bili_comments('BV1xrnz6gEVD', 5))
    r['like1'] = json.loads(await M.bili_like('BV1xrnz6gEVD'))
    r['like2'] = json.loads(await M.bili_like('BV1xrnz6gEVD'))
    r['reply0'] = json.loads(await M.bili_reply('BV1xrnz6gEVD', '第一条根评论'))
    r['reply0_dup'] = json.loads(await M.bili_reply('BV1xrnz6gEVD', '第二条根评论'))
    # 5502 在通知里 ⇒ 跟进；6600 不在 ⇒ 主动接话（带扫描）
    r['followup'] = json.loads(await M.bili_reply('BV1xrnz6gEVD', '回复你的通知', rpid=5502))
    r['proactive'] = json.loads(await M.bili_reply('BV1xrnz6gEVD', '接你一句', rpid=6600))
    r['dynamic'] = json.loads(await M.bili_send_dynamic('分享 https://www.bilibili.com/video/BV1TisX6dEFS 太离谱了'))
    M._flush_auto_reply_scans_lock()
    return r

res = asyncio.run(duty_cases())
ledger = read_ledger(home)
out['search_bvids'] = [v['bvid'] for v in res['search']['videos']]
out['search_counts'] = [res['search'].get('filteredSeenCount'), res['search'].get('filteredAvoidCount')]
out['hot_bvids'] = [v['bvid'] for v in res['hot']['videos']]
out['user_bvids'] = [v['bvid'] for v in res['user']['videos']]
out['recv_items'] = [(it.get('bvid'), it.get('already_replied')) for it in res['recv']['items']]
out['recv_filtered'] = res['recv'].get('filteredAlreadyRepliedCount')
out['like1'] = res['like1']
out['like2'] = res['like2']
out['reply0'] = res['reply0']
out['reply0_dup'] = res['reply0_dup']
out['dynamic'] = res['dynamic']
out['types'] = [(e.get('type'), e.get('bvid'), e.get('kind'), e.get('decision')) for e in ledger]
out['rounds'] = sorted({e.get('round') for e in ledger})
views = [e for e in ledger if e.get('type') == 'view' and e.get('bvid') == 'BV1xrnz6gEVD']
out['view_meta'] = {k: views[0].get(k) for k in ('title', 'author', 'views', 'duration')} if views else None
out['view_count'] = len(views)
out['scans'] = [{k: e.get(k) for k in ('bvid', 'decision', 'targetRpid', 'reason')}
                for e in ledger if e.get('type') == 'reply-scan' and e.get('decision') != 'posted']
out['posted_scan'] = [{'bvid': e.get('bvid'), 'targetRpid': e.get('targetRpid'), 'cands': len(e.get('candidates') or [])}
                      for e in ledger if e.get('type') == 'reply-scan' and e.get('decision') == 'posted']
new_events = [e for e in ledger if e.get('round') == round_id]
out['proactive_out'] = [e.get('parent') for e in new_events if e.get('type') == 'reply-out' and e.get('kind') == 'proactive']
out['followup_out'] = [e.get('parent') for e in new_events if e.get('type') == 'reply-out' and e.get('kind') != 'proactive']
out['comment_venue'] = [e.get('venue') for e in ledger if e.get('type') == 'comment']

# ───────── ② 默认模式（不设任何值班环境变量）：全量返回、不写账本 ─────────
M2, home2 = fresh_home('plain', {'BILI_FENSHEN_ROUND_ID': round_id,
                                 'BILI_CRED_FILE': cred_file})
with open(os.path.join(home2, 'ledger.jsonl'), 'w', encoding='utf-8') as f:
    f.write(json.dumps({'t': '2026-12-08T01:00:00.000Z', 'round': 'old', 'type': 'view', 'bvid': 'BV1AHnB6NEhM'}) + chr(10))
install_mocks(M2)

async def plain_cases():
    r = {}
    r['search'] = json.loads(await M2.bili_search('测试', 10))
    r['recv'] = json.loads(await M2.bili_received_replies())
    r['like'] = json.loads(await M2.bili_like('BV1xrnz6gEVD'))
    r['reply'] = json.loads(await M2.bili_reply('BV1xrnz6gEVD', '普通模式评论'))
    r['dynamic'] = json.loads(await M2.bili_send_dynamic('普通模式动态'))
    return r

pres = asyncio.run(plain_cases())
out['plain'] = {
    'search_count': len(pres['search']['videos']),
    'search_filter_counts': [pres['search'].get('filteredSeenCount'), pres['search'].get('filteredAvoidCount')],
    'recv_count': len(pres['recv'].get('items') or []),
    'recv_has_filter_key': 'filteredAlreadyRepliedCount' in pres['recv'],
    'like': pres['like'],
    'ledger': read_ledger(home2),
}

# ───────── ③ 全历史 + 「动作即入库」：只曝光不算看过，点开/交互过才永久拦住 ─────────
# 清单与账本同源：只有真正进过账本的事件（或消费过的无字幕视频）才写进 seen-bvids.txt。
M3, home3 = fresh_home('hist', {'BILI_AUTO_LEDGER': '1', 'BILI_DUTY_AUTO_FILTER': '1',
                                'BILI_FENSHEN_ROUND_ID': round_id, 'BILI_CRED_FILE': cred_file})
with open(os.path.join(home3, 'ledger.jsonl'), 'w', encoding='utf-8') as f:
    f.write(json.dumps({'t': '2026-12-08T01:00:00.000Z', 'round': 'old', 'type': 'view', 'bvid': 'BV1AHnB6NEhM'}) + chr(10))
install_mocks(M3)

async def hist_cases():
    r = {}
    r['first'] = json.loads(await M3.bili_search('测试', 10))
    M3._flush_auto_reply_scans()  # 模拟退出钩子落盘
    r['index_after_list'] = (open(os.path.join(home3, 'seen-bvids.txt'), encoding='utf-8').read().split()
                             if os.path.exists(os.path.join(home3, 'seen-bvids.txt')) else None)
    # 账本清空 + 新进程内存清空："看过"只剩已看清单这一个来源
    open(os.path.join(home3, 'ledger.jsonl'), 'w', encoding='utf-8').close()
    M3._ledger_cache.invalidate()
    for name_ in ('_session_seen_bvids', '_session_viewed_bvids', '_session_liked_bvids'):
        getattr(M3, name_).clear()
    M3._seen_bvids.invalidate()
    r['second'] = json.loads(await M3.bili_search('测试', 10))
    # 这次真点开两条（读评论 = 记 view ⇒ 入库），再清账本模拟下一轮
    await M3.bili_comments('BV1xrnz6gEVD', 5)
    await M3.bili_comments('BV1XynB6EEiM', 5)
    M3._flush_auto_reply_scans()
    open(os.path.join(home3, 'ledger.jsonl'), 'w', encoding='utf-8').close()
    M3._ledger_cache.invalidate()
    for name_ in ('_session_seen_bvids', '_session_viewed_bvids'):
        getattr(M3, name_).clear()
    M3._session_scanned_comments.clear()  # 新进程不带着上一轮的扫描缓存
    M3._seen_bvids.invalidate()
    r['third'] = json.loads(await M3.bili_search('测试', 10))
    r['index'] = (open(os.path.join(home3, 'seen-bvids.txt'), encoding='utf-8').read().split()
                  if os.path.exists(os.path.join(home3, 'seen-bvids.txt')) else None)
    return r
hres = asyncio.run(hist_cases())
out['hist_first'] = sorted({v['bvid'] for v in hres['first']['videos']})
out['hist_index_after_list'] = hres['index_after_list']
out['hist_second'] = sorted({v['bvid'] for v in hres['second']['videos']})
out['hist_third'] = sorted({v['bvid'] for v in hres['third']['videos']})
out['hist_index'] = hres['index']

print("@@"+"RESULT@@" + json.dumps(out, ensure_ascii=False))
`

let cached = null
const result = () => {
  if (cached) return cached
  if (!PYTHON) throw new Error('no python')
  const env = { ...process.env, PYTHONIOENCODING: 'utf-8' }
  delete env.BILI_MCP_TOOLS
  const res = spawnSync(PYTHON, ['-'], { cwd: REPO_ROOT, encoding: 'utf8', timeout: 180000, env, input: SCRIPT })
  const out = String(res.stdout || '')
  const line = out.split('@@RESULT@@').pop().trim()
  if (res.status !== 0 || !line) {
    throw new Error(`python 退出码 ${res.status}\\nstdout: ${out.slice(-2000)}\\nstderr: ${String(res.stderr || '').slice(-2000)}`)
  }
  cached = JSON.parse(line)
  return cached
}

const skip = PYTHON ? false : '没有可用的 Python（含 bilibili_api + mcp），跳过'
before(() => { if (!skip) result() })

test('值班模式：bili_search 自动滤除账本已看过与不看清单命中，并自动记 skip', { skip }, () => {
  const r = result()
  assert.deepEqual([...new Set(r.search_bvids)], ['BV1xrnz6gEVD'], `保留的只能是新视频：${JSON.stringify(r.search_bvids)}`)
  // 分页重复返回 3 轮：3 条被看过、3 条被不看清单命中；skip 只记一次
  assert.deepEqual(r.search_counts, [3, 3], 'filteredSeenCount / filteredAvoidCount')
  const skipEv = r.types.find((x) => x[0] === 'skip')
  assert.ok(skipEv, '不看清单命中要自动记一条 skip')
})

test('值班模式：bili_hot_videos / bili_user_videos 同样过滤', { skip }, () => {
  const r = result()
  assert.deepEqual(r.hot_bvids, ['BV1Qsnt6HExf'])
  assert.deepEqual(r.user_bvids, ['BV1TisX6dEFS'])
})

test('值班模式：bili_received_replies 过滤已回复项并记录过滤数', { skip }, () => {
  const r = result()
  assert.equal(r.recv_items.length, 1, '已回的 5501 被过滤，只剩未回复的 5502')
  assert.equal(r.recv_items[0][1], false)
  assert.ok(r.recv_filtered >= 1, 'filteredAlreadyRepliedCount 记录被滤掉的条数')
})

test('值班模式：bili_like 重复点赞不出网直接返回 alreadyLiked', { skip }, () => {
  const r = result()
  assert.equal(r.like2.alreadyLiked, true)
  assert.equal(r.like2.success, true)
})

test('值班模式：同视频重复根评论被硬拦截（BILI_BAN_REPEAT 默认生效）', { skip }, () => {
  const r = result()
  assert.equal(r.reply0.success, true)
  assert.equal(r.reply0_dup.success, false)
  assert.equal(r.reply0_dup.alreadyCommented, true)
  assert.match(r.reply0_dup.error, /同视频只评一次/)
})

test('值班模式：bili_reply / bili_like / bili_comments / bili_send_dynamic 全部旁路记进同一 round 的账本', { skip }, () => {
  const r = result()
  assert.deepEqual(r.rounds, ['2026-12-09T03:00:00.000Z', 'old'], '新写入的事件全部用本轮 round id')
  const types = r.types.map((x) => x[0])
  for (const t of ['view', 'like', 'comment', 'reply-out', 'reply-scan', 'dynamic', 'skip']) {
    assert.ok(types.includes(t), `账本缺 ${t} 事件：${types.join(',')}`)
  }
  assert.equal(r.view_count, 1, '同一视频多次读取只记一条 view')
  assert.deepEqual(r.view_meta, { title: '详情标题', author: '详情UP', views: 123, duration: 65 })
  assert.equal(r.dynamic.success, true)
  assert.ok(!JSON.stringify(r.types.filter((x) => x[0] === 'dynamic')).includes('纯文本'), '分享型动态应带 bvid')
})

test('值班模式：跟进 vs 主动接话类型正确，主动接话附带 reply-scan(posted)，已接话的视频退出钩子不重复补 skipped', { skip }, () => {
  const r = result()
  assert.deepEqual(r.followup_out, [5502])
  assert.deepEqual(r.proactive_out, [6600])
  assert.equal(r.posted_scan.length, 1)
  assert.equal(r.posted_scan[0].targetRpid, 6600)
  assert.equal(r.posted_scan[0].cands, 3, '接话扫描候选取 bili_comments 的前 3 条热评')
  // 唯一扫过的视频已经接话成功 ⇒ flush 不应再补一条 skipped（否则日报会自相矛盾）
  assert.equal(r.scans.length, 0, `已接话的视频不应补 skipped：${JSON.stringify(r.scans)}`)
  assert.equal(r.comment_venue.length, 1, '根评论只有一条（第二条被拦）')
})

test('值班模式：同一次返回里的重复 BV 只留一条', { skip }, () => {
  const r = result()
  // 搜索替身每页都给同样 3 条；分页重复的那几轮由「列表内去重」吃掉，新视频只出现一次
  assert.equal(r.search_bvids.filter((b) => b === 'BV1xrnz6gEVD').length, 1, `新视频不能被重复返回：${JSON.stringify(r.search_bvids)}`)
})

test('全历史：账本清理后，已看清单照旧拦住看过的视频；只曝光没点开的不算看过', { skip }, () => {
  const r = result()
  assert.deepEqual(r.hist_first, ['BV1XynB6EEiM', 'BV1xrnz6gEVD'], `首次应返回账本里没看过的：${JSON.stringify(r.hist_first)}`)
  // 列表曝光不等于看过：只返回过的新视频不能进清单
  assert.deepEqual(r.hist_index_after_list, ['BV1AHnB6NEhM'], `曝光即入库是错的：${JSON.stringify(r.hist_index_after_list)}`)
  assert.deepEqual(r.hist_second, ['BV1XynB6EEiM', 'BV1xrnz6gEVD'], `没点开的新视频下一轮仍要被搜到：${JSON.stringify(r.hist_second)}`)
  // 真点开（记 view）之后才永久拦住
  assert.deepEqual(r.hist_third, [], `看过的不该再出现：${JSON.stringify({ third: r.hist_third, index: r.hist_index })}`)
  assert.ok(r.hist_index.includes('BV1xrnz6gEVD') && r.hist_index.includes('BV1XynB6EEiM'), '看过的要落进已看清单')
})

test('默认模式：不设值班环境变量 ⇒ 全量返回、不写账本、行为不变', { skip }, () => {
  const r = result().plain
  assert.equal(r.search_count, 10, '不做任何过滤（保留分页重复的全部结果）')
  assert.deepEqual(r.search_filter_counts, [0, 0], '默认模式不剔除任何条目（计数为 0）')
  assert.equal(r.recv_count, 2)
  assert.equal(r.recv_has_filter_key, false)
  assert.equal(r.like.message, '点赞成功')
  assert.equal(r.like.alreadyLiked, undefined, '默认模式不返回 alreadyLiked')
  assert.equal(r.ledger.length, 1, '默认模式不自动记账（账本只有预置的那条）')
})
