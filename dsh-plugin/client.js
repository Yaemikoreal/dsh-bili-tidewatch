/**
 * dsh-bili-tidewatch —— Client 半部（单文件控制台 · v5）
 *
 * 注册：sidebar.panellist（图标）+ main（控制台页面）+ settings.section（瘦身版）
 * 结构：
 *   §0 常量 / 文案
 *   §1 CSS（宿主 --dsw-* token 映射 + bf- 组件样式；V5 增量块在末尾）
 *   §2 数据层（apiGet/apiPost/apiPut · usePoll · useRealtime · useLive · useElapsed · 格式化）
 *   §3 基础组件（Icon/Freshness/Btn/Tag/Pill/Card/Row/…/DiagnosePanel/LoginModal/ConfirmModal）
 *   §4 记录（活动 + 日报：VideoRow/RoundGroup/ReportsView/RecordsPage）
 *   §5 配置（人设 + 设置：ConfigPane/LogPane/PersonaSection）
 *   §6 今日（一屏工作台：collectAlerts/RunBar/LivePanel/TodayPage）
 *   §9 页面壳（ConsoleHeader/ConfigPage/ConsolePage：3 页签）
 *   §10 注册
 *
 * 设计定稿：docs/analysis/2026-12-09-console-v6-polish.md / 2026-12-09-console-v7-brand.md（V5 旧稿已清理）
 *           v4 依据：docs/analysis/2026-10-28-design-v4.md
 * 约束：不 require 任何 @deepseek-ai/dsh-client-* 包；只读宿主 --dsw-* token，不自造 hex（B 站粉/蓝仅图标/头像）。
 * 兼容：新字段全部 ??/|| 兜住；老 initialTab id 走 TAB_ALIAS；SSE 不可用时降级轮询。
 */
window.__ModuleLoader__.load({
  id: 'dsh-bili-tidewatch',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /* ═══════════════════════ §0 常量 ═══════════════════════ */

    const PANEL_ID = 'bili-fenshen'
    const TAG_ID = 'dsh-bili-tidewatch/console.css'
    const API = '/api/bili-fenshen'

    const T = {
      title: 'B站分身',
      subtitle: '让小号在B站保持存在感 · 先发后报，可随时接管',
      refresh: '刷新',
      run: '跑一轮',
      stop: '中止',
      login: '扫码登录',
      reopen: '重新扫码',
    }

    const SRC_LABEL = { hot: '热门', search: '搜索', follow: '订阅' }
    const GRADE_TEXT = { worth: '值得看', ok: '可以看', meh: '不值当' }

    const LIVE_MAX_EVENTS = 300
    const LIVE_KIND_CN = { host: '宿主', tool: '工具', reasoning: '推理', error: '错误', text: '输出', state: '状态' }
    const DIAG_ICON = { pass: '✓', warn: '!', fail: '✗' }

    /** 一级页签（v5，2026-12-04：5 → 3，owner 拍板按 demo 落地）。
     *  活动 + 日报 → 记录；人设 + 设置 → 配置；live / seen / overview 等旧 id 走 TAB_ALIAS 兼容。 */
    const TABS = [
      ['today', '今日'],
      ['records', '记录'],
      ['config', '配置'],
    ]
    /** 旧 props.initialTab 兼容（渲染冒烟、截图夹具、外部深链可能还在用旧 id） */
    const TAB_ALIAS = {
      live: 'today', overview: 'today',
      activity: 'records', seen: 'records', reports: 'records',
      persona: 'config', settings: 'config',
    }
    const PAGE_TITLE = { today: '今日', records: '记录', config: '配置' }
    /** 一句话介绍：v5 不再占页头，挂在页签的悬停提示上 */
    const PAGE_INTRO = {
      today: '它今天怎么样：有没有要管的、说了什么、下一轮什么时候',
      records: '它看过什么、说过什么；每一轮的过程与报告都在这里',
      config: '它是谁、怎么跑：节奏、配额、内容、人设、模型与环境',
    }
    /** 记录页两个视图（v4 的「生命周期 / 时间线 / 判重表」+ 独立日报页收成这两个） */
    const REC_VIEWS = [['feed', '动态'], ['reports', '报告']]
    /** 配置页左侧 5 组（v4 的「设置 3 子页签」+「人设页」合并而来） */
    const CFG_SECTIONS = [
      ['rhythm', '值班节奏'], ['quota', '配额'], ['content', '内容与禁令'],
      ['persona', '人设'], ['env', '模型与环境'],
    ]
    const CFG_ALIAS = { rules: 'rhythm', settings: 'rhythm' }
    /** V7-D6：页签 / 配置导航图标（16px 线性，stroke 1.4，跟随 currentColor） */
    const TAB_ICON = { today: 'cal', records: 'list', config: 'sliders' }
    const CFG_ICON = { rhythm: 'clock', quota: 'gauge', content: 'shield', persona: 'wand', env: 'sliders' }
    /** V7-D5：吉祥物（assets/src/mascot.svg）。走 data URI 而不是内联 <svg>：
     *  同一页可能同时出现多只（空态 / 登录 / 人设页头），内联会让渐变 defs 的 id 撞车。 */
    const MASCOT_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300" width="400" height="300" fill="none"><defs><linearGradient id="pinkFace" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FF93B2"/><stop offset="0.55" stop-color="#FB7299"/><stop offset="1" stop-color="#E85C86"/></linearGradient><linearGradient id="pinkScreen" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FFFFFF" stop-opacity="0.14"/><stop offset="1" stop-color="#FFFFFF" stop-opacity="0.04"/></linearGradient><linearGradient id="blueFace" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6FD4F5"/><stop offset="0.5" stop-color="#23ADE5"/><stop offset="1" stop-color="#1687C4"/></linearGradient><linearGradient id="blueScreen" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FFFFFF" stop-opacity="0.16"/><stop offset="1" stop-color="#FFFFFF" stop-opacity="0.04"/></linearGradient><linearGradient id="fishBody" x1="0.1" y1="0" x2="0.4" y2="1"><stop offset="0" stop-color="#7FDCF7"/><stop offset="0.45" stop-color="#23ADE5"/><stop offset="1" stop-color="#1B6FB0"/></linearGradient></defs><g transform="rotate(-7 268 126)"><path d="M219 57 L199 25" stroke="#6FD4F5" stroke-width="8" stroke-linecap="round"/><path d="M317 57 L337 25" stroke="#6FD4F5" stroke-width="8" stroke-linecap="round"/><circle cx="199" cy="25" r="7" fill="#FFD166"/><circle cx="337" cy="25" r="7" fill="#FB7299"/><rect x="178" y="52" width="182" height="140" rx="26" fill="url(#blueFace)"/><rect x="191" y="65" width="156" height="114" rx="18" fill="url(#blueScreen)"/><rect x="178" y="52" width="182" height="140" rx="26" stroke="#FFFFFF" stroke-opacity="0.28" stroke-width="1.5"/><circle cx="268" cy="120" r="13" fill="#FFFFFF"/><circle cx="322" cy="120" r="13" fill="#FFFFFF"/><circle cx="345" cy="72" r="5" fill="#FF5C8A"/></g><g transform="rotate(4 135 164)"><path d="M83 92 L60 50" stroke="#FFA3BC" stroke-width="9" stroke-linecap="round"/><path d="M190 92 L213 50" stroke="#FFA3BC" stroke-width="9" stroke-linecap="round"/><circle cx="60" cy="50" r="8" fill="#23ADE5"/><circle cx="213" cy="50" r="8" fill="#FFD166"/><rect x="30" y="86" width="210" height="158" rx="30" fill="url(#pinkFace)"/><rect x="45" y="101" width="180" height="128" rx="21" fill="url(#pinkScreen)"/><rect x="30" y="86" width="210" height="158" rx="30" stroke="#FFFFFF" stroke-opacity="0.32" stroke-width="1.8"/><circle cx="103" cy="161" r="15" fill="#FFFFFF"/><circle cx="167" cy="161" r="15" fill="#FFFFFF"/><path d="M112 190 Q135 205 158 190" stroke="#FFFFFF" stroke-width="6" stroke-linecap="round"/><ellipse cx="76" cy="182" rx="13" ry="8" fill="#FFFFFF" opacity="0.36"/><ellipse cx="194" cy="182" rx="13" ry="8" fill="#FFFFFF" opacity="0.36"/><circle cx="222" cy="104" r="6" fill="#FFFFFF" opacity="0.85"/></g><g transform="rotate(-12 322 234)"><path d="M358 234 L398 208 Q389 234 398 260 Z" fill="#1687C4"/><path d="M340 208 q9 -21 25 -13 q-5 15 -14 19 z" fill="#3FC5F0"/><ellipse cx="322" cy="234" rx="44" ry="30" fill="url(#fishBody)"/><ellipse cx="318" cy="247" rx="25" ry="12" fill="#FFFFFF" opacity="0.20"/><circle cx="300" cy="225" r="9" fill="#FFFFFF"/><circle cx="297" cy="225" r="4.4" fill="#123B57"/><circle cx="295" cy="222" r="1.7" fill="#FFFFFF"/><ellipse cx="310" cy="244" rx="7" ry="5" fill="#FFB3C7" opacity="0.8"/><path d="M285 239 q6 6 12 0" stroke="#123B57" stroke-width="2.6" stroke-linecap="round" fill="none"/></g><path d="M28 46 l4 10 10 4 -10 4 -4 10 -4 -10 -10 -4 10 -4 z" fill="#FB7299" opacity="0.9"/><path d="M372 92 l3 7 7 3 -7 3 -3 7 -3 -7 -7 -3 7 -3 z" fill="#23ADE5" opacity="0.9"/><path d="M352 40 l2 5 5 2 -5 2 -2 5 -2 -5 -5 -2 5 -2 z" fill="#FFD166" opacity="0.8"/></svg>`
    const MASCOT_URI = typeof encodeURIComponent === 'function'
      ? 'data:image/svg+xml;utf8,' + encodeURIComponent(MASCOT_SVG)
      : ''
    /* ═══════════════════════ §1 CSS ═══════════════════════
     * token 全部来自宿主（--dsw-*），切成局部变量使用。
     * 白名单（宿主规范）：字号 11/12/13/14/16/18/20/24；行高 14/18/20/22/24/26/28/32；
     *                   圆角 4/8/12/16/20/28/999/50%；控件高 24/28/32/34/36。
     */
    const STYLE = `
      .bf-console{
        --bg-base:var(--dsw-alias-bg-base);
        --bg-layer-1:var(--dsw-alias-bg-layer-1);
        --bg-layer-2:var(--dsw-alias-bg-layer-2);
        --bg-layer-3:var(--dsw-alias-bg-layer-3);
        --bg-module-platform:var(--dsw-alias-bg-module-platform);
        --border-l1:var(--dsw-alias-border-l1);
        --border-l2:var(--dsw-alias-border-l2);
        --border-l3:var(--dsw-alias-border-l3);
        --border-l4:var(--dsw-alias-border-l4);
        --label-primary:var(--dsw-alias-label-primary);
        --label-secondary:var(--dsw-alias-label-secondary);
        --label-tertiary:var(--dsw-alias-label-tertiary);
        --label-caption:var(--dsw-alias-label-caption);
        --label-dimmed:var(--dsw-alias-label-dimmed);
        --brand-primary:var(--dsw-alias-brand-primary);
        --brand-hover:var(--dsw-alias-button-primary-hover);
        --primary-fg:var(--dsw-alias-label-primary-foreground);
        --interactive-hover:var(--dsw-alias-interactive-bg-hover);
        --interactive-active:var(--dsw-alias-interactive-bg-active);
        --selector:var(--dsw-specific-selector);
        --input:var(--dsw-alias-bg-layer-3);
        --switch-thumb:var(--dsw-alias-switch-thumb);
        --settings-card-fill:var(--dsw-alias-settings-card-fill,var(--dsw-alias-bg-layer-2));
        --settings-card-stroke:var(--dsw-alias-settings-card-stroke,var(--dsw-alias-border-l4));
        --focus-ring:var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));
        --success:var(--dsw-alias-state-success-primary);
        --success-3:var(--dsw-alias-state-success-tertiary);
        --warn:var(--dsw-alias-state-warn-primary);
        --warn-3:var(--dsw-alias-state-warn-tertiary);
        --error:var(--dsw-alias-state-error-primary);
        --idle:var(--dsw-alias-state-idle-primary);
        --business:var(--dsw-alias-state-business-primary);
        --biz-0:color-mix(in srgb, var(--business) 10%, transparent);
        --ok-0:color-mix(in srgb, var(--success) 10%, transparent);
        --warn-0:color-mix(in srgb, var(--warn) 12%, transparent);
        --err-0:color-mix(in srgb, var(--error) 8%, transparent);
        --bubble:color-mix(in srgb, var(--business) 10%, var(--bg-layer-1));
        --bili-pink:#fb7299;
        --bili-blue:#23ade5;
        --font-code:"SF Mono","JetBrains Mono","Fira Code",Consolas,"Liberation Mono",Menlo,Courier,monospace;
        --ease:cubic-bezier(.4,0,.2,1); --dur:.2s;
        color:var(--label-primary);
        font-size:14px; line-height:22px;
      }
      .bf-console, .bf-console *{box-sizing:border-box}
      .bf-console :focus-visible{outline:2px solid var(--focus-ring);outline-offset:2px}
      .bf-console button{font:inherit;color:inherit}
      @media (prefers-reduced-motion:reduce){
        .bf-console *{animation:none!important;
          transition-property:opacity,color,background-color,border-color,box-shadow!important;
          transition-duration:.12s!important}
        /* 纯 opacity 的淡入是「内容出现」，不是位移；关掉会让人以为内容没加载 */
        .bf-console details[open]>.bf-fold-body,.bf-console details.bf-group[open]>pre,
        .bf-console details.bf-act[open]>.bf-act-body,.bf-console .bf-savebar{
          animation:bf-fade-in .12s linear!important}
      }

      /* ── 壳层：页面自己滚（宿主 main 槽不给 padding / 滚动） ── */
      .bf-root{height:100%;min-height:0;overflow-y:auto;overflow-x:hidden;background:var(--bg-base)}
      .bf-page{box-sizing:border-box;width:100%;height:100%;display:flex;flex-direction:column;
        align-items:center;gap:32px;padding:0 clamp(24px,4vw,48px) 48px;color:var(--label-primary)}
      .bf-page>*{width:100%;max-width:960px}
      .bf-page-head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-start;
        gap:16px;padding-top:28px}
      .bf-page-title{margin:0;font-size:20px;line-height:28px;font-weight:500}
      .bf-page-intro{margin:4px 0 0;font-size:13px;line-height:20px;color:var(--label-tertiary);max-width:640px}
      .bf-page-toolbar{display:flex;flex:none;align-items:center;justify-content:flex-end;gap:8px;white-space:nowrap}
      .bf-pagemain{display:flex;flex-direction:column;gap:16px;min-width:0}
      .bf-pagebody{display:flex;flex-direction:column;gap:10px;min-width:0}
      @media (max-width:680px){.bf-page{padding:0 16px 40px;gap:24px}.bf-page-head{padding-top:20px}}

      /* ── 页签（宿主下划线规格：gap 22 / pad 7-1-9 / 13-20 / 2px 下划线） ── */
      .bf-tabs{display:flex;align-items:flex-end;gap:22px;margin:0;
        border-bottom:.5px solid var(--border-l2);overflow-x:auto;scrollbar-width:none}
      .bf-tabs::-webkit-scrollbar{display:none}
      .bf-tabs button{position:relative;border:0;background:none;cursor:pointer;border-radius:4px;
        padding:7px 1px 9px;font-size:13px;line-height:20px;color:var(--label-tertiary);white-space:nowrap}
      .bf-tabs button:hover{color:var(--label-primary)}
      .bf-tabs button[aria-selected="true"]{color:var(--label-primary)}
      .bf-tabs button[aria-selected="true"]::after,
      .bf-tabs button:focus-visible::after{content:"";position:absolute;left:0;right:0;bottom:-1px;
        height:2px;border-radius:2px 2px 0 0;background:var(--label-primary)}

      /* ── 分段控件（二级视图切换） ── */
      .bf-seg{display:inline-grid;grid-auto-flow:column;grid-auto-columns:1fr;gap:2px;padding:4px;
        border-radius:12px;background:var(--interactive-hover);justify-self:start}
      .bf-seg button{height:28px;padding:0 16px;border:0;border-radius:8px;background:transparent;
        color:var(--label-secondary);font-size:13px;line-height:20px;font-weight:500;cursor:pointer;white-space:nowrap}
      .bf-seg button:hover{color:var(--label-primary)}
      .bf-seg button[aria-selected="true"]{color:var(--label-primary);background:var(--bg-layer-1);
        box-shadow:var(--dsw-elevation-soft,0 1px 2px rgba(0,0,0,.06))}
      .bf-seg button:focus-visible{outline-offset:-2px}

      /* ── 卡片：只两档（内容卡 16 / 设置卡 20） ── */
      .bf-card{border:.5px solid var(--border-l2);border-radius:16px;background:var(--bg-layer-1);padding:14px 16px}
      .bf-card+.bf-card{margin-top:10px}
      .bf-card.bf-card-p0{border-color:var(--settings-card-stroke);background:var(--settings-card-fill)}
      .bf-card-head{display:flex;align-items:center;gap:8px;margin-bottom:10px;min-height:20px;flex-wrap:wrap}
      .bf-card-title{font-size:14px;line-height:20px;font-weight:500;color:var(--label-primary)}
      .bf-card-note{font-size:12px;line-height:18px;color:var(--label-tertiary);font-variant-numeric:tabular-nums}
      .bf-card-head .bf-sp{flex:1}
      .bf-card-foot{display:flex;align-items:center;gap:8px;margin-top:12px;padding-top:12px;
        border-top:.5px solid var(--border-l2);flex-wrap:wrap}
      .bf-card-foot .bf-note{margin-right:auto}
      /* 内容少的卡让脚注贴底（2026-12-03）：「最近一条」只有一行时，脚注不再悬在半空 */
      .bf-card-col{display:flex;flex-direction:column}
      .bf-card-col>.bf-card-foot{margin-top:auto;padding-top:12px}
      .bf-scard{border:.5px solid var(--settings-card-stroke);border-radius:20px;
        background:var(--settings-card-fill);padding:16px 18px}
      .bf-scard+.bf-scard{margin-top:10px}

      /* ── 文本 ── */
      .bf-note{font-size:12px;line-height:18px;color:var(--label-tertiary)}
      .bf-note.st{color:var(--label-secondary)}
      .bf-mono{font-family:var(--font-code);font-size:11px;line-height:14px;color:var(--label-tertiary)}
      .bf-strong{font-weight:500;color:var(--label-primary)}

      /* ── 按钮 ── */
      .bf-btn{display:inline-flex;align-items:center;justify-content:center;gap:4px;height:32px;
        padding:0 12px;border-radius:12px;cursor:pointer;border:.5px solid var(--border-l3);
        background:transparent;color:var(--label-primary);font-size:13px;line-height:20px;
        transition:background var(--dur) var(--ease),border-color var(--dur) var(--ease),opacity var(--dur) var(--ease)}
      .bf-btn:hover:not(:disabled){background:var(--interactive-hover)}
      .bf-btn:active:not(:disabled){background:var(--interactive-active)}
      /* ── 文字链接：全站唯一一条基础规则（无边框、12px、业务色）
       * 按钮型文字链接在非 tap 元素里若按 UA 默认的 inline 排，padding/对齐会和旁边文本对不上，
       * 所以统一 inline-flex + 28px 高；负边距让视觉位置仍贴原处，只把点击区做大。
       * 特例（摘要行右侧按钮）由 .bf-rsum>.bf-link 等收口，别在这里加条件。 */
      .bf-link{display:inline-flex;align-items:center;gap:4px;flex:none;min-height:28px;padding:0 4px;margin:0 -4px;
        border:0;border-radius:8px;background:transparent;text-decoration:none;cursor:pointer;
        color:var(--business);font-size:12px;line-height:18px}
      .bf-link:hover{text-decoration:underline}
      .bf-btn.ghost{border-color:transparent;color:var(--label-secondary)}
      .bf-btn.ghost:hover:not(:disabled){color:var(--label-primary);background:var(--interactive-hover)}
      .bf-btn.small{height:28px;padding:0 10px;border-radius:8px;font-size:12px;line-height:18px}
      .bf-btn:disabled{opacity:.4;cursor:not-allowed}
      .bf-btn.danger{color:var(--error);border-color:color-mix(in srgb, var(--error) 30%, transparent)}
      .bf-iconbtn{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;
        padding:0;border:0;border-radius:8px;background:transparent;color:var(--label-secondary);cursor:pointer}
      .bf-iconbtn:hover:not(:disabled){background:var(--interactive-hover);color:var(--label-primary)}
      .bf-iconbtn:disabled{opacity:.4;cursor:default}

      /* ── 开关 / 步进 / 输入族 ── */
      .bf-switch{position:relative;display:inline-flex;margin:0;width:36px;height:20px;border-radius:999px;
        corner-shape:round;border:0;padding:2px;cursor:pointer;background:var(--border-l3);
        transition:background var(--dur) var(--ease);flex:none}
      .bf-switch::after{content:"";position:absolute;top:2px;left:2px;width:16px;height:16px;
        border-radius:999px;corner-shape:round;background:var(--switch-thumb);
        transition:transform var(--dur) var(--ease)}
      .bf-switch[aria-checked="true"]{background:var(--brand-primary)}
      .bf-switch[aria-checked="true"]::after{transform:translateX(16px);background:var(--primary-fg)}
      .bf-switch:disabled{opacity:.5;cursor:default}
      /* 高度 34 = 与 .bf-input / .bf-select 同高（配置行右列只有这三类控件，必须对齐） */
      .bf-num{display:inline-flex;align-items:center;border:.5px solid var(--border-l4);border-radius:12px;
        overflow:hidden;background:transparent;height:34px;box-sizing:border-box}
      .bf-num button{width:28px;height:100%;border:0;background:transparent;color:var(--label-secondary);
        cursor:pointer;font-size:14px;line-height:20px}
      .bf-num button:hover{background:var(--interactive-hover);color:var(--label-primary)}
      .bf-num input{width:44px;height:100%;border:0;background:transparent;color:var(--label-primary);
        text-align:center;font-size:13px;line-height:20px;font-variant-numeric:tabular-nums;outline:none}
      .bf-num:focus-within{border-color:var(--business)}
      .bf-input,.bf-select,.bf-search{box-sizing:border-box;height:34px;padding:0 12px;border-radius:12px;
        border:.5px solid var(--border-l4);background:var(--input);color:var(--label-primary);
        font-size:13px;line-height:20px;outline:none;font-family:inherit}
      .bf-input::placeholder,.bf-search::placeholder{color:var(--label-dimmed)}
      .bf-input:focus-visible,.bf-select:focus-visible{border-color:var(--business)}
      .bf-select:disabled{opacity:.5;cursor:not-allowed}
      .bf-select{cursor:pointer;padding-right:8px}
      .bf-select option{background:var(--bg-layer-1);color:var(--label-primary)}
      .bf-searchwrap{position:relative;display:flex;align-items:center}
      .bf-searchwrap .bf-search-icon{position:absolute;left:11px;color:var(--label-tertiary);pointer-events:none;
        font-size:11px;line-height:14px}
      /* 外层 wrap 不画边框，边框只给 input：否则外层限宽 260 时会出现「框套框」 */
      .bf-searchwrap .bf-search{height:34px;padding:0 12px 0 32px;background:var(--input);width:100%;
        border:.5px solid var(--border-l4);border-radius:12px}
      .bf-searchwrap .bf-search:focus-visible{border-color:var(--business);box-shadow:0 0 0 2px color-mix(in srgb, var(--business) 18%, transparent)}
      .bf-console textarea{width:100%;min-height:76px;resize:vertical;padding:8px 12px;border-radius:12px;
        border:.5px solid var(--border-l4);background:var(--input);color:var(--label-primary);
        font-family:inherit;font-size:13px;line-height:20px;outline:none}
      .bf-console textarea::placeholder{color:var(--label-dimmed)}
      .bf-console textarea:focus-visible{border-color:var(--business)}
      .bf-console textarea.bf-json{min-height:320px;font-family:var(--font-code);font-size:12px;line-height:18px}

      /* ── 胶囊 / 标签 / 过滤 chip（宿主规格） ── */
      .bf-pill{display:inline-flex;align-items:center;gap:4px;height:24px;padding:0 8px;border:0;
        border-radius:999px;corner-shape:round;font-size:12px;line-height:18px;font-weight:400;
        color:var(--label-secondary);background:var(--bg-layer-2)}
      .bf-dot{width:6px;height:6px;border-radius:50%;corner-shape:round;flex:0 0 6px;display:inline-block}
      .bf-dot.ok{background:var(--success)}
      .bf-dot.warn{background:var(--warn)}
      .bf-dot.err{background:var(--error)}
      .bf-dot.off{background:var(--idle)}
      .bf-tag{display:inline-flex;align-items:center;gap:4px;padding:1px 8px;border:0;border-radius:999px;
        corner-shape:round;font-size:12px;line-height:18px;font-weight:400;flex:0 0 auto;
        color:var(--label-secondary);background:var(--bg-layer-2)}
      .bf-tag.cmt{background:var(--biz-0);color:var(--business)}
      .bf-tag.rep{background:var(--ok-0);color:var(--success)}
      .bf-tag.warn{background:var(--warn-0);color:var(--warn)}
      .bf-tag.err{background:var(--err-0);color:var(--error)}
      .bf-tag.like{background:var(--bg-layer-2);color:var(--label-secondary)}
      .bf-grade{border:0;border-radius:999px;corner-shape:round;padding:1px 8px;font-size:11px;
        line-height:17px;font-weight:500;flex:0 0 auto}
      .bf-grade.worth{background:var(--biz-0);color:var(--business)}
      .bf-grade.ok{background:var(--bg-module-platform);color:var(--label-secondary)}
      .bf-grade.meh{background:var(--bg-module-platform);color:var(--label-tertiary)}
      .bf-chipbtn{display:inline-flex;align-items:center;gap:4px;height:24px;padding:0 8px;border:0;
        border-radius:999px;corner-shape:round;background:var(--bg-layer-2);color:var(--label-secondary);
        font-size:12px;line-height:18px;white-space:nowrap;cursor:pointer;font-variant-numeric:tabular-nums}
      .bf-chipbtn:hover{background:var(--interactive-hover);color:var(--label-primary)}
      .bf-chipbtn[aria-pressed="true"]{color:var(--label-primary);background:var(--interactive-hover);
        box-shadow:inset 0 0 0 1px var(--border-l3)}

      /* ── 状态条（一行 pills） ── */
      .bf-statusline{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:13px;line-height:20px}
      .bf-fresh{font-size:12px;line-height:18px;color:var(--label-tertiary);font-variant-numeric:tabular-nums;
        display:inline-flex;align-items:center;gap:4px}
      .bf-fresh.warn{color:var(--warn)}
      .bf-fresh.err{color:var(--error)}

      /* ── 网格 / 指标 ── */
      .bf-grid-2{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:10px;align-items:start}
      .bf-grid-3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;align-items:start}
      .bf-grid-4{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;align-items:start}
      .bf-grid-6{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;align-items:start}
      @media (max-width:680px){.bf-grid-3,.bf-grid-4,.bf-grid-6{grid-template-columns:repeat(2,minmax(0,1fr))}}
      .bf-metric{border:.5px solid var(--border-l2);border-radius:12px;background:var(--bg-layer-1);
        padding:12px 14px;min-width:0}
      .bf-metric-label{font-size:12px;line-height:18px;color:var(--label-tertiary);white-space:nowrap}
      .bf-metric-value{display:flex;align-items:baseline;gap:4px;margin-top:4px;font-size:20px;line-height:28px;
        font-weight:500;color:var(--label-primary);font-variant-numeric:tabular-nums}
      .bf-metric-value small{font-size:12px;line-height:18px;font-weight:400;color:var(--label-caption)}
      .bf-metric-foot{font-size:12px;line-height:18px;color:var(--label-caption);margin-top:2px;
        font-variant-numeric:tabular-nums}
      .bf-bar{height:3px;border-radius:999px;background:var(--border-l2);margin-top:8px;overflow:hidden}
      .bf-bar i{display:block;height:100%;border-radius:999px;background:var(--business)}
      .bf-bar i.warn{background:var(--warn)}
      .bf-bar i.over{background:var(--error)}

      /* ── 今日产出（数字带 + 最近说的） ── */
      .bf-today{display:flex;align-items:baseline;gap:6px;flex-wrap:wrap;font-size:13px;line-height:20px;
        color:var(--label-secondary)}
      .bf-today-item{display:inline-flex;align-items:baseline;gap:4px}
      .bf-today-n{font-size:16px;line-height:24px;font-weight:500;color:var(--label-primary);
        font-variant-numeric:tabular-nums}
      .bf-today-sep{color:var(--label-dimmed)}
      .bf-said{display:flex;flex-direction:column;gap:0}
      .bf-said-row{display:flex;align-items:flex-start;gap:10px;padding:8px 0;border-top:.5px solid var(--border-l2)}
      .bf-said-row:first-child{border-top:0;padding-top:0}
      .bf-said-main{flex:1;min-width:0}
      .bf-said-text{font-size:13px;line-height:20px;color:var(--label-primary);overflow-wrap:anywhere}
      .bf-said-meta{display:flex;gap:6px;align-items:center;margin-top:4px;flex-wrap:wrap}
      .bf-said-meta .bf-note{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}

      /* ── 运行详情（原实时页） ── */
      .bf-live-clock{font-family:var(--font-code);font-size:16px;line-height:24px;color:var(--label-primary);
        font-variant-numeric:tabular-nums}
      .bf-live-body{max-height:320px;overflow:auto;border:.5px solid var(--border-l1);border-radius:8px;
        background:var(--bg-module-platform);padding:8px 10px;font-family:var(--font-code);
        font-size:11px;line-height:18px;
        --dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);
        --dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2)}
      .bf-live-line{display:flex;gap:8px;padding:1px 0;word-break:break-word}
      .bf-live-t{flex:0 0 54px;color:var(--label-caption);font-variant-numeric:tabular-nums}
      .bf-live-kind{flex:0 0 auto;max-width:130px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
        color:var(--label-tertiary)}
      .bf-live-text{flex:1;min-width:0;color:var(--label-secondary);white-space:pre-wrap}
      .bf-live-line.tool .bf-live-kind,.bf-live-line.tool .bf-live-text{color:var(--business)}
      .bf-live-line.reasoning .bf-live-text{color:var(--label-tertiary)}
      .bf-live-line.error .bf-live-kind,.bf-live-line.error .bf-live-text{color:var(--error)}
      .bf-live-line.host .bf-live-text{color:var(--label-secondary)}
      .bf-live-line.state .bf-live-text{color:var(--warn)}
      .bf-live-empty{padding:24px 12px;text-align:center;color:var(--label-tertiary);font-family:inherit;
        font-size:13px;line-height:20px}
      .bf-live-foot{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:8px;
        font-size:12px;line-height:18px;color:var(--label-caption)}
      .bf-live-foot .bf-live-err{color:var(--warn)}

      /* ── 阶段轨 ── */
      .bf-stages{display:grid;grid-template-columns:repeat(var(--n,6),1fr);margin:2px 0 10px}
      .bf-stage{position:relative;padding-top:14px;min-width:0}
      .bf-stage::before{content:"";position:absolute;top:4px;left:0;right:0;height:1px;background:var(--border-l2)}
      .bf-stage:first-child::before{left:5px}
      .bf-stage:last-child::before{right:calc(100% - 5px)}
      .bf-stage b{position:absolute;top:0;left:0;width:9px;height:9px;border-radius:50%;corner-shape:round;
        background:var(--bg-base);box-shadow:inset 0 0 0 1.5px var(--idle)}
      .bf-stage.done b{background:var(--business);box-shadow:none}
      .bf-stage span{display:block;font-size:11px;line-height:14px;color:var(--label-tertiary);white-space:nowrap}
      .bf-stage.done span{color:var(--label-secondary)}
      .bf-stage em{display:block;font-size:11px;line-height:14px;color:var(--label-caption);font-style:normal;
        font-variant-numeric:tabular-nums}

      /* ── 工具行 / 活动卡 ── */
      .bf-tools{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
      .bf-tools .bf-sp{flex:1}
      .bf-daysep{display:flex;align-items:center;gap:10px;margin:16px 0 8px;font-size:12px;line-height:18px;
        color:var(--label-tertiary)}
      .bf-daysep::after{content:"";flex:1;height:.5px;background:var(--border-l2)}
      .bf-round-head{display:flex;align-items:baseline;gap:10px;margin:16px 0 8px;flex-wrap:wrap}
      .bf-round-time{font-size:13px;line-height:20px;font-weight:500;color:var(--label-primary);
        font-variant-numeric:tabular-nums}
      .bf-round-src{font-size:12px;line-height:18px;color:var(--label-tertiary)}
      details.bf-act{border:.5px solid var(--border-l2);border-radius:12px;background:var(--bg-layer-1)}
      details.bf-act+details.bf-act{margin-top:8px}
      details.bf-act>summary{list-style:none;cursor:pointer;padding:12px 14px;border-radius:12px;
        transition:background var(--dur) var(--ease)}
      details.bf-act>summary::-webkit-details-marker{display:none}
      details.bf-act>summary:hover{background:var(--interactive-hover)}
      details.bf-act[open]>summary{border-bottom:.5px solid var(--border-l2);border-radius:12px 12px 0 0}
      .bf-sum-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
      .bf-sum-row .bf-sp{flex:1}
      .bf-bvid{font-family:var(--font-code);font-size:11px;line-height:14px;color:var(--label-tertiary)}
      .bf-sum-title{font-size:13px;line-height:20px;color:var(--label-primary);font-weight:500;margin-top:4px;
        overflow-wrap:anywhere}
      .bf-sum-meta{font-size:12px;line-height:18px;color:var(--label-tertiary);overflow-wrap:anywhere}
      .bf-chev{color:var(--label-caption);transition:transform var(--dur) var(--ease);flex:0 0 12px}
      details[open]>summary .bf-chev{transform:rotate(90deg)}
      .bf-act-body{padding:12px 14px 14px}
      .bf-quote{font-size:13px;line-height:20px;color:var(--label-primary);padding:2px 0 2px 10px;
        border-left:2px solid var(--border-l2);margin:0 0 10px;overflow-wrap:anywhere}
      .bf-quote .bf-who{font-size:11px;line-height:14px;color:var(--label-tertiary);margin-right:6px}
      .bf-thread{margin:0 0 2px;padding-left:12px;border-left:1px solid var(--border-l2)}
      .bf-msg{display:flex;gap:8px;padding:6px 0;align-items:baseline;flex-wrap:wrap}
      .bf-msg+.bf-msg{border-top:.5px solid var(--border-l2)}
      .bf-msg-name{font-size:12px;line-height:18px;color:var(--label-secondary);flex:0 0 auto;font-weight:500}
      .bf-msg-time{font-size:11px;line-height:18px;color:var(--label-caption);flex:0 0 auto;
        font-variant-numeric:tabular-nums}
      .bf-msg-text{font-size:13px;line-height:20px;color:var(--label-primary);min-width:0;overflow-wrap:anywhere}
      .bf-msg.mine .bf-msg-text{background:var(--bubble);border-radius:8px;padding:2px 8px;margin:-2px 0}
      .bf-msg.mine .bf-msg-name{color:var(--business)}
      .bf-dyn{font-size:12px;line-height:18px;color:var(--label-secondary);margin:8px 0 0}
      .bf-act-foot{display:flex;align-items:center;gap:10px;margin-top:10px;font-size:12px;line-height:18px;
        color:var(--label-tertiary);flex-wrap:wrap}
      details.bf-group{margin-top:2px}
      /* display:flex 会让 summary 的裸文本与外层 span 各自成块，标签被挤到下一行 —— 用 inline-flex 保持一行 */
      details.bf-group>summary{list-style:none;cursor:pointer;display:flex;align-items:center;gap:6px;flex-wrap:nowrap;min-height:36px;
        white-space:nowrap;padding:4px 10px;border-radius:8px;color:var(--label-secondary);font-size:12px;line-height:18px;
        transition:background var(--dur) var(--ease)}
      details.bf-group>summary::-webkit-details-marker{display:none}
      details.bf-group>summary::after{content:"›";margin-left:auto;color:var(--label-caption);
        transition:transform var(--dur) var(--ease)}
      details.bf-group[open]>summary::after{transform:rotate(90deg)}
      details.bf-group>summary:hover{background:var(--interactive-hover)}
      details.bf-group[open]>summary{color:var(--label-primary)}
      .bf-skip-list{margin:6px 0 0;padding:0;list-style:none;display:flex;flex-direction:column;gap:6px}
      .bf-skip-item{display:flex;align-items:baseline;gap:8px;padding:8px 12px;border:.5px solid var(--border-l1);
        border-radius:8px;background:var(--bg-module-platform)}
      .bf-skip-item .bf-bvid{flex:0 0 auto}
      .bf-skip-title{font-size:12px;line-height:18px;color:var(--label-secondary);min-width:0;flex:1;
        overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .bf-skip-reason{font-size:11px;line-height:14px;color:var(--label-tertiary);flex:0 0 auto}

      /* ── 事件流（时间线视图） ── */
      .bf-evt{display:flex;align-items:flex-start;gap:10px;padding:8px 0;border-bottom:.5px solid var(--border-l1)}
      .bf-evt:last-child{border-bottom:0}
      .bf-evt-type{flex:0 0 84px}
      .bf-evt-main{flex:1;min-width:0}
      .bf-evt-title{font-size:13px;line-height:20px;color:var(--label-primary);overflow-wrap:anywhere}
      .bf-evt-meta{font-size:12px;line-height:18px;color:var(--label-caption);margin-top:2px;overflow-wrap:anywhere}
      .bf-evt-time{flex:0 0 auto;font-family:var(--font-code);font-size:11px;line-height:14px;
        color:var(--label-caption);white-space:nowrap;padding-top:2px}

      /* ── 表格（判重表 / L0 / 版本） ── */
      .bf-tbl-wrap{max-height:560px;overflow:auto;border-radius:12px;
        --dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);
        --dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2)}
      table.bf-grid{width:100%;border-collapse:collapse;font-size:13px;line-height:20px}
      table.bf-grid th{position:sticky;top:0;z-index:1;background:var(--bg-layer-1);text-align:left;
        font-weight:500;font-size:12px;line-height:18px;color:var(--label-tertiary);padding:8px 10px;
        border-bottom:.5px solid var(--border-l2);white-space:nowrap}
      table.bf-grid td{padding:8px 10px;border-bottom:.5px solid var(--border-l2);color:var(--label-secondary);
        vertical-align:top;line-height:20px;overflow-wrap:anywhere}
      table.bf-grid tbody tr:hover td{background:var(--interactive-hover)}
      table.bf-grid tr:last-child td{border-bottom:0}
      table.bf-grid td.bv{font-family:var(--font-code);font-size:11px;line-height:14px;
        color:var(--label-tertiary);white-space:nowrap}
      table.bf-grid td.mono{font-family:var(--font-code);font-size:11px;line-height:14px;color:var(--label-tertiary)}

      /* ── 列表（日报左侧 / 见闻索引） ── */
      .bf-list{display:flex;flex-direction:column;gap:2px}
      .bf-list-btn{display:flex;align-items:center;gap:8px;min-height:34px;padding:6px 8px;border:0;
        border-radius:12px;background:transparent;color:var(--label-secondary);font-size:13px;line-height:20px;
        text-align:left;width:100%;cursor:pointer}
      .bf-list-btn:hover{background:var(--interactive-hover);color:var(--label-primary)}
      .bf-list-btn[aria-current="true"]{background:var(--interactive-hover);color:var(--label-primary)}
      .bf-list-btn .l{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .bf-list-btn .m{margin-left:auto;font-size:11px;line-height:14px;color:var(--label-caption);
        white-space:nowrap;flex:0 0 auto}
      .bf-list-sep{font-size:11px;line-height:14px;color:var(--label-caption);padding:10px 8px 4px;
        margin-top:4px;border-top:.5px solid var(--border-l2)}
      .bf-split{display:grid;grid-template-columns:236px minmax(0,1fr);gap:10px;align-items:start}
      @media (max-width:900px){.bf-split{grid-template-columns:1fr}}

      /* ── Markdown ── */
      .bf-md{font-size:14px;line-height:22px;color:var(--label-secondary);max-width:780px}
      .bf-md h2.bf-md-h1{font-size:20px;line-height:28px;font-weight:500;color:var(--label-primary);margin:0 0 10px;
        padding-bottom:8px;border-bottom:.5px solid var(--border-l2)}
      .bf-md h2{font-size:16px;line-height:24px;font-weight:500;color:var(--label-primary);margin:20px 0 8px}
      .bf-md h3{font-size:14px;line-height:22px;font-weight:500;color:var(--label-primary);margin:16px 0 6px}
      .bf-md p{margin:0 0 10px}
      .bf-md strong{color:var(--label-primary);font-weight:500}
      .bf-md code{background:var(--bg-layer-2);border-radius:4px;padding:1px 5px;font-family:var(--font-code);
        font-size:12px;line-height:18px;color:var(--label-primary)}
      .bf-md ul{margin:0 0 10px;padding-left:2px;display:flex;flex-direction:column;gap:2px}
      .bf-md li{position:relative;padding-left:14px}
      .bf-md li::before{content:"";position:absolute;left:2px;top:10px;width:4px;height:4px;border-radius:50%;
        corner-shape:round;background:var(--label-caption)}
      .bf-md a{color:var(--business);text-decoration:none;overflow-wrap:anywhere}
      .bf-md a:hover{text-decoration:underline}
      .bf-md blockquote{margin:8px 0 12px;padding:2px 0 2px 12px;border-left:2px solid var(--border-l2);
        color:var(--label-tertiary)}
      .bf-md hr{border:0;border-top:.5px solid var(--border-l2);margin:16px 0}
      .bf-md pre{background:var(--bg-layer-2);border-radius:12px;padding:10px 12px;overflow:auto;
        font-size:12px;line-height:18px;margin:0 0 12px}
      .bf-md pre code{background:none;padding:0;font-size:12px}
      pre.bf-doc{margin:0;padding:12px 14px;border-radius:12px;border:.5px solid var(--border-l1);
        background:var(--bg-module-platform);font-family:var(--font-code);font-size:11px;line-height:18px;
        color:var(--label-secondary);white-space:pre-wrap;overflow:auto;
        --dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2)}

      .bf-md table{border-collapse:collapse;width:100%;margin:6px 0 12px;font-size:13px;line-height:20px}
      .bf-md th,.bf-md td{padding:6px 8px;border-bottom:.5px solid var(--border-l2);text-align:left;vertical-align:top}
      .bf-md th{color:var(--label-primary);font-weight:500}

      /* ── 人设 ── */
      .bf-pf-budget{display:grid;grid-template-columns:96px minmax(0,1fr) 72px;gap:10px;align-items:center;
        padding:4px 0}
      .bf-pf-budget .bf-bar{margin-top:0}
      .bf-pf-num{font-family:var(--font-code);font-size:11px;line-height:14px;color:var(--label-tertiary);
        text-align:right;font-variant-numeric:tabular-nums}
      .bf-pf-sub{font-size:12px;line-height:18px;color:var(--label-tertiary);margin-top:6px}
      .bf-buckets{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px}
      .bf-bucket{border:.5px solid var(--border-l2);border-radius:12px;background:var(--bg-layer-1);
        padding:9px 11px;text-align:left;cursor:pointer;min-width:0}
      .bf-bucket:hover{background:var(--interactive-hover)}
      .bf-bucket[aria-pressed="true"]{border-color:var(--business);background:var(--biz-0)}
      .bf-bucket b{display:flex;align-items:center;gap:6px;font-size:12px;line-height:18px;font-weight:500}
      .bf-bucket .m{font-size:11px;line-height:14px;color:var(--label-caption);margin-top:2px;
        font-variant-numeric:tabular-nums}
      .bf-edit-box{padding:9px 0;border-top:.5px solid var(--border-l2)}
      .bf-edit-actions{display:flex;gap:6px;margin-top:6px;flex-wrap:wrap;align-items:center}
      .bf-sandbox-note{max-width:640px;font-size:13px;line-height:20px;color:var(--label-secondary)}

      /* ── 当前账号（概览顶部：头像 + 昵称/UID + 关键数字） ── */
      .bf-account{display:flex;align-items:center;gap:14px;flex-wrap:wrap}
      .bf-avatar{width:44px;height:44px;border-radius:50%;flex:0 0 44px;display:grid;place-items:center;
        overflow:hidden;background:linear-gradient(135deg,var(--bili-pink),var(--bili-blue));color:#fff;
        font-size:17px;font-weight:600;line-height:1;box-shadow:0 0 0 1px var(--border-l2) inset}
      .bf-avatar img{width:100%;height:100%;border-radius:50%;object-fit:cover;display:block}
      .bf-account-main{min-width:0;flex:1 1 160px}
      .bf-account-name{display:flex;align-items:center;gap:6px;min-width:0;font-size:15px;line-height:22px;
        font-weight:500;color:var(--label-primary)}
      .bf-account-name>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .bf-account-meta{margin-top:2px;font-size:12px;line-height:18px;color:var(--label-tertiary);
        font-family:var(--font-code);font-variant-numeric:tabular-nums}
      .bf-lv{font-size:10px;line-height:14px;padding:0 4px;border-radius:6px;background:var(--bg-module-platform);
        color:var(--label-secondary);border:.5px solid var(--border-l2);font-family:var(--font-code);flex:0 0 auto}
      .bf-acct-stats{display:flex;gap:18px;flex-wrap:wrap;margin-left:auto}
      .bf-acct-stat{min-width:52px;text-align:right}
      .bf-acct-stat-v{font-size:15px;line-height:22px;font-weight:500;color:var(--label-primary);
        font-variant-numeric:tabular-nums}
      .bf-acct-stat-k{font-size:11px;line-height:16px;color:var(--label-caption)}

      /* ── 设置（行式：label+说明左，控件右；v5 行高压到 44，一屏放得下） ── */
      .bf-config{display:flex;flex-direction:column;gap:10px}
      .bf-group-title{font-size:14px;line-height:20px;font-weight:500;margin:0 0 4px;color:var(--label-primary)}
      .bf-row{display:flex;align-items:center;gap:16px;min-height:44px;padding:6px 0;
        border-top:.5px solid var(--border-l2)}
      .bf-row:first-of-type{border-top:0}
      .bf-row-main{flex:1;min-width:0}
      /* ⭐ 宽控件行改纵向堆叠：旧版 .bf-row-ctl.wide{width:100%} 在不可换行的 flex 里
         把 main 挤到 0 宽，中文标签于是变成「一字一行」的竖排。 */
      .bf-row-wide{flex-direction:column;align-items:stretch;gap:8px}
      .bf-row-wide .bf-row-ctl{max-width:100%;width:100%;justify-content:flex-start}
      .bf-row-label{font-size:13px;line-height:20px;font-weight:500;color:var(--label-primary)}
      .bf-row-help{font-size:12px;line-height:18px;color:var(--label-secondary);margin-top:2px}
      .bf-row-ctl{flex:0 0 auto;display:flex;align-items:center;justify-content:flex-end;gap:8px;
        flex-wrap:wrap;max-width:60%}
      .bf-row-ctl .bf-select{min-width:180px}
      .bf-row-ctl .bf-input{width:280px;max-width:100%}
      .bf-row-ctl.wide{max-width:100%;width:100%;justify-content:flex-start}
      /* wide 行（控件要占满整行的 textarea/chips）改上下布局：
         否则 .bf-row-ctl 的 width:100% 会把 .bf-row-main（flex:1;min-width:0）
         压成 0 宽，中文 label 就一字一行竖排了 */
      .bf-row.wide{flex-direction:column;align-items:stretch;gap:8px}
      .bf-row.wide .bf-row-main{flex:0 0 auto;min-width:0}
      .bf-row.wide .bf-row-ctl{width:100%;max-width:100%;justify-content:flex-start;flex-wrap:wrap}
      /* 2026-12-03：只在「有未保存改动 / 刚保存失败」时吸底；平时就是页尾的一行，不盖住设置行 */
      .bf-savebar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;
        padding:10px 14px;border:.5px solid var(--border-l2);border-radius:12px;background:var(--bg-layer-1)}
      .bf-savebar.bf-savebar-sticky{position:sticky;bottom:12px;z-index:5;
        box-shadow:var(--dsw-elevation-soft,0 2px 8px rgba(0,0,0,.08))}
      .bf-savebar .bf-note{margin-right:auto}
      .bf-savebar-dot{width:6px;height:6px;border-radius:50%;corner-shape:round;background:var(--warn);flex:0 0 6px}
      .bf-tag-add{height:28px;padding:0 10px;border:.5px solid var(--border-l4);border-radius:8px;
        background:transparent;color:var(--label-tertiary);font-size:12px;line-height:18px;cursor:pointer}
      .bf-tag-add:hover{color:var(--label-primary);border-color:var(--label-caption)}
      .bf-chips{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
      .bf-tag.bf-tag-edit{padding-right:2px}
      .bf-tag.bf-tag-edit button{border:0;background:transparent;color:var(--label-caption);cursor:pointer;
        padding:0 4px;border-radius:4px;font-size:11px;line-height:14px}
      .bf-tag.bf-tag-edit button:hover{color:var(--label-primary);background:var(--interactive-hover)}

      /* ── 日志 ── */
      .bf-log-events{display:flex;flex-direction:column}
      .bf-log-line{display:flex;gap:10px;padding:6px 0;font-size:12px;line-height:18px;
        border-bottom:.5px solid var(--border-l2)}
      .bf-log-line:last-child{border-bottom:0}
      .bf-log-t{font-family:var(--font-code);font-size:11px;line-height:18px;color:var(--label-caption);
        flex:0 0 74px;font-variant-numeric:tabular-nums}
      .bf-log-msg{color:var(--label-secondary);min-width:0;word-break:break-word}
      .bf-log-n{flex:0 0 auto;font-size:11px;line-height:18px;color:var(--label-caption);
        font-variant-numeric:tabular-nums;padding:0 6px;border:.5px solid var(--border-l2);border-radius:6px}
      .bf-log-line.err .bf-log-msg{color:var(--error)}
      pre.bf-raw{margin:8px 0 0;padding:10px 12px;border-radius:8px;background:var(--bg-module-platform);
        border:.5px solid var(--border-l1);font-family:var(--font-code);font-size:11px;line-height:18px;
        color:var(--label-secondary);max-height:240px;overflow:auto;white-space:pre-wrap;word-break:break-word}

      /* ── 诊断 ── */
      .bf-diag{display:flex;flex-direction:column;gap:8px;margin-top:6px}
      .bf-diag-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
      .bf-diag-summary{display:inline-flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:12px;
        line-height:18px;color:var(--label-secondary)}
      .bf-diag-stat{font-family:var(--font-code);font-size:12px;line-height:18px;font-variant-numeric:tabular-nums}
      .bf-diag-stat.pass{color:var(--success)}
      .bf-diag-stat.warn{color:var(--warn)}
      .bf-diag-stat.fail{color:var(--error)}
      .bf-diag-head .bf-btn{margin-left:auto}
      .bf-diag-list{display:flex;flex-direction:column;border-top:.5px solid var(--border-l2)}
      .bf-diag-item{display:flex;align-items:flex-start;gap:8px;padding:8px 0;border-bottom:.5px solid var(--border-l2)}
      .bf-diag-item:last-child{border-bottom:0}
      .bf-diag-icon{flex:0 0 14px;text-align:center;font-family:var(--font-code);font-size:12px;line-height:18px;
        font-weight:600}
      .bf-diag-item.pass .bf-diag-icon{color:var(--success)}
      .bf-diag-item.warn .bf-diag-icon{color:var(--warn)}
      .bf-diag-item.fail .bf-diag-icon{color:var(--error)}
      .bf-diag-label{flex:0 0 118px;font-size:12px;line-height:18px;color:var(--label-primary)}
      .bf-diag-body{flex:1;min-width:0}
      .bf-diag-detail{font-size:12px;line-height:18px;color:var(--label-secondary);word-break:break-word}
      .bf-diag-fix{font-size:11px;line-height:14px;color:var(--label-caption);margin-top:2px}
      .bf-diag-empty{font-size:12px;line-height:18px;color:var(--label-tertiary)}

      /* ── 存在感 / 健康 ── */
      /* 固定 7 列：天数不足 7 时柱子不撑满整行（缺的天留白），一根柱子就是一天 */
      .bf-spark{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:8px;padding-top:4px}
      .bf-spark-col{min-width:0;display:flex;flex-direction:column;justify-content:flex-end}
      .bf-spark-bars{height:48px;display:flex;align-items:flex-end;gap:2px}
      .bf-spark-b{flex:1;border-radius:4px 4px 0 0;background:var(--business);opacity:.85;min-height:2px}
      .bf-spark-l{font-size:11px;line-height:14px;color:var(--label-caption);text-align:center;margin-top:4px;
        white-space:nowrap;overflow:hidden}
      .bf-kv-row{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:34px;
        padding:6px 0;border-bottom:.5px solid var(--border-l2)}
      .bf-kv-row:last-child{border-bottom:0}
      .bf-kv-k{font-size:13px;line-height:20px;color:var(--label-tertiary);flex:0 0 auto;white-space:nowrap}
      .bf-kv-v{font-size:13px;line-height:20px;color:var(--label-primary);text-align:right;min-width:0;
        overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
      .bf-health{display:flex;flex-direction:column}

      /* ── 空态 / 横幅 ── */
      .bf-empty{border:0;border-radius:0;padding:24px 0;background:transparent;text-align:center;
        color:var(--label-tertiary);font-size:13px;line-height:20px}
      .bf-empty-title{margin:0 0 4px;font-size:14px;line-height:22px;font-weight:500;color:var(--label-secondary)}
      .bf-empty-actions{display:flex;gap:8px;justify-content:center;margin-top:12px;flex-wrap:wrap}
      .bf-banner{display:flex;align-items:center;gap:8px;padding:10px 12px;border-radius:12px;border:0;
        font-size:12px;line-height:18px;color:var(--label-secondary);animation:bf-banner-in var(--dur) var(--ease)}
      .bf-banner.warn{background:var(--warn-3)}
      .bf-banner.ok{background:var(--ok-0)}
      .bf-banner.error{background:var(--err-0);border-radius:16px;padding:8px 10px;color:var(--error)}
      @keyframes bf-banner-in{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:none}}
      .bf-banner .bf-sp{flex:1}
      .bf-inline-err{font-size:12px;line-height:18px;color:var(--error)}

      /* ── 弹窗 ── */
      .bf-modal-mask{position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;
        padding:max(24px,var(--dsh-frame-overlay-top,24px)) 24px;
        background:var(--dsw-alias-bg-mask-1,rgba(0,0,0,.42));backdrop-filter:var(--dsw-mask-blur,none)}
      .bf-modal{width:min(380px,100%);max-height:100%;overflow:auto;border:0;text-align:left;
        border-radius:28px;background:var(--bg-layer-2);
        box-shadow:var(--dsw-elevation-prominent,0 12px 40px rgba(0,0,0,.22));padding:0 0 24px}
      .bf-modal-title{padding:22px 24px 4px;font-size:16px;line-height:24px;font-weight:500;
        color:var(--label-primary)}
      .bf-modal img{width:220px;height:220px;margin:0 24px;border:0;border-radius:16px;
        background:var(--bg-layer-3);display:block}
      .bf-modal-state{padding:0 24px;margin:12px 0 0;font-size:14px;line-height:22px;color:var(--label-primary)}
      /* ⚠️ 这行曾经缺失：bf-modal-actions 没有任何样式，按钮变成行内流式排布、贴着弹窗底边；
         auto 边距也没地方生效（左对齐 → 右对齐）。 */
      .bf-modal-actions{display:flex;justify-content:flex-end;gap:8px;margin:20px 24px 0}


      /* ═══════════ V5（2026-12-04）：吸顶栏 / 工作台 / 记录 / 配置 ═══════════
       * 设计稿：docs/demo/console-v6-demo.html / console-v7-demo.html；方案：docs/analysis/2026-12-09-console-v6-polish.md / 2026-12-09-console-v7-brand.md
       * 守宿主规范白名单：字号 11/12/13/14/16/18/24，行高 14/18/20/22/24/26/28/32，圆角 4/8/12/16/28/999，控件高 24/28/32/34/36。 */
      .bf-page.bf-page-v5{gap:0;padding-bottom:72px}
      .bf-page-v5>.bf-pagemain{padding-top:16px}
      .bf-sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;
        clip:rect(0 0 0 0);white-space:nowrap;border:0}

      /* ── 吸顶栏：页签 + 运行状态 + 账号 + 唯一主操作 ── */
      .bf-hd{position:sticky;top:0;z-index:20;display:flex;align-items:center;gap:16px;height:56px;
        margin:0 calc(clamp(24px,4vw,48px) * -1);padding:0 clamp(24px,4vw,48px);
        background:color-mix(in srgb,var(--bg-base) 92%,transparent);backdrop-filter:blur(10px);
        border-bottom:.5px solid var(--border-l2)}
      .bf-hd .bf-tabs{border-bottom:0;overflow:visible;gap:22px}
      .bf-hd .bf-tabs button{height:56px;padding:0 1px}
      .bf-hd .bf-tabs button[aria-selected="true"]::after,.bf-hd .bf-tabs button:focus-visible::after{bottom:-1px}
      /* 顶栏右侧永不收缩：主操作「跑一轮 / 中止」比账号名重要，窄屏丢的是账号名不是按钮 */
      .bf-hdr{margin-left:auto;display:flex;align-items:center;gap:8px;min-width:0;flex:none}
      .bf-hdr>.bf-btn{flex:none;white-space:nowrap}
      .bf-hdst{display:inline-flex;align-items:center;gap:6px;font-size:12px;line-height:18px;
        color:var(--label-tertiary);white-space:nowrap}
      .bf-vr{flex:none;width:1px;height:16px;background:var(--border-l3)}
      .bf-acct{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 8px 0 4px;border:0;
        border-radius:999px;background:transparent;color:var(--label-primary);font:inherit;font-size:13px;
        line-height:20px;cursor:pointer;white-space:nowrap;max-width:180px}
      .bf-acct:hover{background:var(--interactive-hover)}
      .bf-acct>span:not(.bf-avatar):not(.bf-tag){overflow:hidden;text-overflow:ellipsis}
      .bf-avatar.sm{width:22px;height:22px;flex-basis:22px;font-size:11px;font-weight:500}
      /* 中小屏：先丢次要信息（状态文字 / 竖线 / 账号名），保住主操作「跑一轮」不被挤出可视区 */
      @media (max-width:900px){
        .bf-hdst,.bf-vr{display:none}
        .bf-acct .bf-acct-name{display:none}
        .bf-acct{max-width:none}
      }
      @media (max-width:680px){
        .bf-hd{margin:0 -16px;padding:0 16px;gap:8px}
        .bf-hd .bf-tabs{gap:14px}
        /* 极窄屏：只留「页签 + 头像 + 主操作」，刷新与等级让位 */
        .bf-hdr>.bf-iconbtn,.bf-acct .bf-lv{display:none}
      }

      /* ── 提示卡 / 一切正常 ── */
      .bf-alerts{display:flex;flex-direction:column;gap:8px;margin-bottom:16px}
      .bf-alert{display:flex;align-items:center;gap:12px;padding:10px 12px 10px 14px;border-radius:12px;
        border:.5px solid transparent;animation:bf-banner-in var(--dur) var(--ease)}
      .bf-alert>div{flex:1;min-width:0}
      .bf-alert-t{display:block;font-size:13px;line-height:20px;font-weight:500;color:var(--label-primary)}
      .bf-alert-s{display:block;font-size:12px;line-height:18px;color:var(--label-secondary)}
      .bf-alert.warn{background:color-mix(in srgb,var(--warn) 9%,var(--bg-base));
        border-color:color-mix(in srgb,var(--warn) 28%,transparent)}
      .bf-alert.error{background:color-mix(in srgb,var(--error) 7%,var(--bg-base));
        border-color:color-mix(in srgb,var(--error) 28%,transparent)}
      .bf-alert .bf-btn{flex:none}
      .bf-allclear{display:flex;align-items:center;gap:8px;margin:-4px 0 16px;font-size:12px;line-height:18px;
        color:var(--label-tertiary);font-variant-numeric:tabular-nums}
      .bf-allclear.warn{color:var(--warn)}

      /* ── 运行条（吸顶）+ 实时流 ── */
      .bf-runbar{position:sticky;top:56px;z-index:19;display:flex;align-items:center;gap:12px;flex-wrap:wrap;
        min-height:48px;margin:0 0 16px;padding:6px 0;background:var(--bg-base);
        border-bottom:.5px solid var(--border-l2)}
      .bf-phase{display:flex;align-items:center;gap:6px;margin:0;padding:0;list-style:none}
      .bf-phase li{display:inline-flex;align-items:center;gap:6px;padding:0 6px;font-size:12px;line-height:18px;
        color:var(--label-caption)}
      .bf-phase li::before{content:"";width:6px;height:6px;border-radius:50%;background:var(--bg-layer-3)}
      .bf-phase li.done{color:var(--label-secondary)}
      .bf-phase li.done::before{background:var(--business)}
      .bf-phase li.cur{color:var(--label-primary);font-weight:500}
      .bf-phase li.cur::before{background:var(--business);
        box-shadow:0 0 0 3px color-mix(in srgb,var(--business) 22%,transparent)}
      .bf-live-panel{margin-bottom:20px}
      .bf-live-h{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:8px}
      .bf-live-h .bf-note{margin-right:4px}
      .bf-live-empty{font-family:inherit;font-size:13px;line-height:20px;color:var(--label-tertiary);
        padding:24px 12px;text-align:center}

      /* ── 今日：工作台 ── */
      .bf-wb{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:24px;align-items:start}
      .bf-secs{display:flex;flex-direction:column;gap:24px;min-width:0}
      .bf-sech{display:flex;align-items:baseline;gap:8px;min-height:20px;margin-bottom:10px}
      .bf-sech-t{font-size:14px;line-height:20px;font-weight:500;color:var(--label-primary)}
      .bf-nums{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:12px}
      .bf-tcell{min-width:0}
      .bf-tcell-v{font-size:24px;line-height:28px;font-weight:500;color:var(--label-primary);
        font-variant-numeric:tabular-nums;white-space:nowrap}
      .bf-tcell-v small{font-size:12px;font-weight:400;color:var(--label-tertiary);margin-left:2px}
      .bf-tcell-l{font-size:12px;line-height:18px;color:var(--label-secondary);margin-top:2px;white-space:nowrap;
        overflow:hidden;text-overflow:ellipsis}
      .bf-said{display:flex;flex-direction:column}
      .bf-said-r{display:flex;flex-direction:column;gap:2px;width:100%;padding:10px 8px;margin:0 -8px;border:0;
        border-top:.5px solid var(--border-l2);border-radius:12px;background:transparent;color:inherit;
        font:inherit;text-align:left;cursor:pointer;transition:background var(--dur) var(--ease)}
      .bf-said-r:first-child{border-top:0}
      .bf-said-r:hover:not(:disabled){background:var(--interactive-hover)}
      .bf-said-r:disabled{cursor:default}
      .bf-said-t{font-size:14px;line-height:22px;color:var(--label-primary);overflow-wrap:anywhere}
      .bf-said-m{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;line-height:18px;
        color:var(--label-tertiary)}
      .bf-said-m .ti{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:320px;color:var(--label-secondary)}
      .bf-said-m .t{color:var(--label-caption);font-variant-numeric:tabular-nums}
      .bf-sidecard{border:.5px solid var(--border-l2);border-radius:16px;background:var(--bg-layer-1);padding:12px}
      .bf-scsec{padding:12px 0;border-top:.5px solid var(--border-l2)}
      .bf-scsec:first-child{border-top:0}
      .bf-sch{display:flex;align-items:center;gap:8px;font-size:12px;line-height:18px;color:var(--label-tertiary)}
      .bf-scv{font-size:16px;line-height:24px;font-weight:500;color:var(--label-primary);margin-top:2px;
        font-variant-numeric:tabular-nums}
      .bf-scs{font-size:12px;line-height:18px;color:var(--label-secondary);font-variant-numeric:tabular-nums}
      .bf-sidecard .bf-spark{padding-top:8px}
      .bf-skel{border-radius:12px;background:var(--interactive-hover);animation:bf-skel 1.4s ease-in-out infinite}
      @keyframes bf-skel{0%,100%{opacity:1}50%{opacity:.55}}
      /* 窄屏：单列工作台；数字带最多 3 列，再窄保持「数字/上限」不折行 */
      @media (max-width:820px){.bf-wb{grid-template-columns:1fr}.bf-nums{grid-template-columns:repeat(3,minmax(0,1fr))}}
      @media (max-width:480px){.bf-nums{grid-template-columns:repeat(2,minmax(0,1fr));gap:16px 12px}
        .bf-tcell-v{font-size:20px;line-height:26px}}

      /* ── 记录：一轮一组，一条视频一行 ── */
      .bf-rowc{display:inline-flex;align-items:center;gap:4px;flex:none}
      .bf-v[data-open="true"]>.bf-vsum .bf-chev,.bf-round[data-open="true"]>.bf-rsum .bf-chev{transform:rotate(90deg)}
      .bf-rsum{display:flex;align-items:center;gap:10px;width:100%;min-height:44px;padding:8px 14px;border:0;
        border-radius:0;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer;
        transition:background var(--dur) var(--ease)}
      .bf-rsum:hover{background:var(--interactive-hover)}
      .bf-rsum:focus-visible{outline-offset:-2px}
      .bf-rtime{flex:none;white-space:nowrap;font-size:13px;line-height:20px;font-weight:500;color:var(--label-primary);
        font-variant-numeric:tabular-nums}
      /* 摘要行 / 按钮行里的文字链接不吃行内负边距，免得贴边越界 */
      .bf-rsum>.bf-link,.bf-sch>.bf-link,.bf-vfoot>.bf-link{margin:0}
      .bf-rmeta{font-size:12px;line-height:18px;color:var(--label-tertiary);font-variant-numeric:tabular-nums;
        overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .bf-round{border:.5px solid var(--border-l2);border-radius:16px;background:var(--bg-layer-1)}
      .bf-round+.bf-round{margin-top:8px}
      .bf-round>summary{list-style:none}
      .bf-round>summary::-webkit-details-marker{display:none}
      .bf-vsum{display:flex;align-items:center;gap:8px;width:100%;padding:8px 14px;border:0;background:transparent;
        color:inherit;font:inherit;text-align:left;cursor:pointer;transition:background var(--dur) var(--ease)}
      .bf-vsum:hover{background:var(--interactive-hover)}
      .bf-vsum:focus-visible{outline-offset:-2px}
      .bf-vtitle{flex:1;min-width:0;font-size:14px;line-height:20px;color:var(--label-primary);
        overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .bf-vmeta{padding:0 14px 8px 34px;margin-top:-4px;font-size:12px;line-height:18px;color:var(--label-tertiary)}
      .bf-vbody{padding:2px 14px 14px 34px}
      .bf-msg{display:flex;gap:8px;align-items:baseline;padding:2px 0}
      .bf-msg-who{flex:0 0 44px;font-size:12px;line-height:18px;font-weight:500;color:var(--label-tertiary)}
      .bf-msg.mine .bf-msg-who{color:var(--business)}
      .bf-msg-t{flex:1;min-width:0;font-size:14px;line-height:22px;color:var(--label-primary);overflow-wrap:anywhere}
      .bf-msg-time{flex:none;font-size:11px;line-height:14px;color:var(--label-caption);font-variant-numeric:tabular-nums}
      .bf-msg .bf-tag{transform:translateY(2px)}
      .bf-scan-note{margin:2px 0 4px 52px;font-size:12px;line-height:18px;color:var(--label-tertiary)}
      .bf-vfoot{display:flex;align-items:center;gap:12px;margin-top:8px}
      .bf-vtech{display:flex;gap:12px;flex-wrap:wrap;margin-top:8px;padding:8px 10px;border-radius:8px;
        background:var(--bg-layer-2);font-family:var(--font-code);font-size:11px;line-height:14px;
        color:var(--label-tertiary)}
      .bf-skiptoggle{margin:6px 14px 6px 34px}
      .bf-skiplist{margin:0 14px 12px 34px;padding:0;list-style:none;display:flex;flex-direction:column;gap:4px}
      .bf-skiplist li{display:flex;gap:8px;font-size:12px;line-height:18px;color:var(--label-tertiary)}
      .bf-skiplist .t{color:var(--label-secondary)}

      /* ── 配置：左侧 5 组常驻 ── */
      .bf-cfg{display:grid;grid-template-columns:176px minmax(0,1fr);gap:24px;align-items:start}
      .bf-cfgnav{position:sticky;top:72px;display:flex;flex-direction:column;gap:2px}
      .bf-cfgnav button{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;
        border:0;border-radius:8px;background:transparent;color:var(--label-secondary);font:inherit;text-align:left;
        cursor:pointer;transition:background var(--dur) var(--ease)}
      .bf-cfgnav button:hover{background:var(--interactive-hover);color:var(--label-primary)}
      .bf-cfgnav button[aria-current="true"]{background:var(--bg-layer-2);color:var(--label-primary);font-weight:500}
      .bf-cfgnav .bf-dirty-n{font-size:11px;line-height:14px;color:var(--warn);font-weight:500}
      .bf-cfgtip{margin:14px 10px 0;font-size:12px;line-height:18px;color:var(--label-caption)}
      @media (max-width:820px){.bf-cfg{grid-template-columns:1fr}.bf-cfgnav{position:static;flex-direction:row;flex-wrap:wrap}}
      /* 行式设置：行高 60 → 44（v5）。说明文字压到一行，默认值已安全的组折叠成一行摘要。 */
      .bf-row{min-height:44px;padding:8px 0;align-items:center}
      .bf-row.bf-row-wide{align-items:stretch}
      details.bf-fold{border:.5px solid var(--settings-card-stroke);border-radius:20px;background:var(--settings-card-fill)}
      details.bf-fold>summary{list-style:none;display:flex;align-items:center;gap:8px;min-height:44px;padding:8px 18px;
        cursor:pointer;font-size:14px;line-height:20px;font-weight:500;color:var(--label-primary);
        transition:background var(--dur) var(--ease)}
      details.bf-fold>summary::-webkit-details-marker{display:none}
      details.bf-fold>summary:hover{background:var(--interactive-hover)}
      details.bf-fold>summary .bf-row-help{display:inline;margin:0;font-weight:400}
      details.bf-fold>summary .bf-row-help.bf-dirty{color:var(--warn)}
      details.bf-fold>summary::after{content:"›";margin-left:auto;color:var(--label-caption);flex:0 0 12px;
        transition:transform var(--dur) var(--ease)}
      details.bf-fold[open]>summary::after{transform:rotate(90deg)}
      .bf-fold-body{padding:0 18px 6px}
      .bf-savebar-sticky{position:sticky;bottom:12px;z-index:6}
      .bf-logfold summary{font-size:14px;font-weight:500}

      /* ── 配置 · 人设：先看是谁，再看细节 ── */
      .bf-whos{margin-top:2px;font-size:12px;line-height:18px;color:var(--label-tertiary)}
      .bf-pftabs{display:flex;gap:22px;margin:0 -16px;padding:0 16px;border-top:.5px solid var(--border-l2)}
      .bf-pftabs button{padding:8px 1px;border:0;background:none;font:inherit;font-size:13px;line-height:20px;
        color:var(--label-tertiary);cursor:pointer}
      .bf-pftabs button:hover{color:var(--label-primary)}
      .bf-pftabs button[aria-selected="true"]{color:var(--label-primary);font-weight:500;
        box-shadow:inset 0 -2px 0 var(--label-primary)}
      .bf-mets{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin:12px 0}
      .bf-met{border:.5px solid var(--border-l2);border-radius:12px;background:var(--bg-layer-2);padding:10px 12px}
      .bf-met .v{font-size:16px;line-height:24px;font-weight:500;color:var(--label-primary);font-variant-numeric:tabular-nums}
      .bf-met .k{font-size:12px;line-height:18px;color:var(--label-tertiary)}
      .bf-met .f{font-size:11px;line-height:14px;color:var(--label-caption)}
      @media (max-width:680px){.bf-mets{grid-template-columns:repeat(2,minmax(0,1fr))}}
      details.bf-group>summary.bf-rowlike{font-size:13px;line-height:20px;color:var(--label-primary)}

      /* ═══════════ V6 + V7（2026-12-09）═══════════
       * V6 层次 / 反馈 / 节奏：docs/analysis/2026-12-09-console-v6-polish.md
       * V7 布局 / 排版 / 设计元素：docs/analysis/2026-12-09-console-v7-brand.md
       * 纪律：不改页签数 / data-block 锚点 / 路由归属。
       * 主操作不用宿主的 --brand-primary / --primary-fg：宿主品牌色随主题换色，兜不住白字对比度，
       * 所以插件自带一枚实色 --brand（#0e6ba8，实测约 5.7:1），并覆盖掉宿主那条 .bf-btn.primary。 */
      .bf-console{
        --brand:#0e6ba8; --brand-2:#1379b8;
        --brand-0:color-mix(in srgb,var(--brand) 8%,transparent);
        --brand-line:color-mix(in srgb,var(--brand) 34%,transparent);
        --shadow-card:0 1px 2px rgba(0,0,0,.05),0 10px 28px -20px rgba(0,0,0,.22);
        --hi:inset 0 1px 0 rgba(255,255,255,.07);
      }

      /* ── V6-P1 表面分层：画布一层、卡片一层；右栏与左栏同底色 ── */
      .bf-card,.bf-round,.bf-sidecard,.bf-scard,details.bf-fold,details.bf-act{
        border-width:1px;box-shadow:var(--shadow-card),var(--hi)}
      .bf-hd{background:color-mix(in srgb,var(--bg-base) 88%,transparent);backdrop-filter:blur(12px);
        border-bottom:0;box-shadow:0 1px 0 var(--brand-line)}
      .bf-runbar{background:color-mix(in srgb,var(--bg-base) 88%,transparent);backdrop-filter:blur(12px);
        border-bottom:1px solid var(--border-l2)}
      /* D1 水面光带：静态背景，一次绘制，滚动不重绘 */
      .bf-page.bf-page-v5{background-repeat:no-repeat;
        background-image:
          radial-gradient(120% 46% at 50% 0%,color-mix(in srgb,var(--bili-blue) 7%,transparent),transparent 62%),
          radial-gradient(80% 38% at 0% 0%,color-mix(in srgb,var(--bili-pink) 5%,transparent),transparent 58%)}

      /* ── V6-P1 字阶收敛：数字 24/18/16（600 + 等宽），正文 13，辅助 12，标签 11 ── */
      .bf-tcell-v,.bf-scv,.bf-met .v,.bf-metric-value,.bf-pf-num{font-weight:600;font-variant-numeric:tabular-nums}
      .bf-tag,.bf-chipbtn,.bf-grade,.bf-pill{letter-spacing:.01em}
      /* T4 轮次时间提权 */
      .bf-rtime{font-size:14px;line-height:20px;font-weight:600}

      /* ── V6-P1 进度条：3px → 6px 圆角 + 宽度过渡 + 语义色统一 ── */
      .bf-bar{height:6px;border-radius:999px}
      .bf-bar i{background:var(--brand);transition:width .6s var(--ease)}

      /* ── V6-P2 反馈：页签切换 / 弹窗 / 折叠 / 实时流 / toast / 主操作三态 ── */
      @keyframes bf-page-in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
      .bf-page-v5>section[role="tabpanel"]{animation:bf-page-in .22s var(--ease)}
      @keyframes bf-mask-in{from{opacity:0}to{opacity:1}}
      @keyframes bf-modal-in{from{opacity:0;transform:translateY(8px) scale(.98)}to{opacity:1;transform:none}}
      .bf-modal-mask{animation:bf-mask-in .16s var(--ease)}
      .bf-modal{animation:bf-modal-in .22s var(--ease)}
      @keyframes bf-fade-in{from{opacity:0}to{opacity:1}}
      details[open]>.bf-fold-body,details.bf-group[open]>pre,details.bf-act[open]>.bf-act-body{animation:bf-fade-in .18s var(--ease)}
      @keyframes bf-line-in{from{opacity:0;transform:translateY(3px)}to{opacity:1;transform:none}}
      .bf-live-line{animation:bf-line-in .16s var(--ease)}
      @keyframes bf-toast-in{from{opacity:0;transform:translate(-50%,8px)}to{opacity:1;transform:translate(-50%,0)}}
      .bf-toast{position:fixed;left:50%;bottom:24px;z-index:60;display:flex;align-items:center;gap:10px;
        max-width:min(560px,calc(100vw - 32px));padding:10px 12px 10px 14px;border-radius:12px;
        border:1px solid var(--border-l2);background:var(--bg-layer-1);box-shadow:var(--shadow-card);
        font-size:13px;line-height:20px;animation:bf-toast-in .22s var(--ease)}
      .bf-toast>span{min-width:0;overflow-wrap:anywhere}
      .bf-toast.ok{border-color:var(--brand-line)}
      .bf-toast.error{border-color:color-mix(in srgb,var(--error) 34%,transparent)}
      .bf-toast .bf-btn{flex:none}
      .bf-savebar{animation:bf-fade-in .18s var(--ease)}

      /* D2 主操作：实色、无渐变、无发光 */
      .bf-btn.primary{background:var(--brand);border-color:transparent;color:#fff}
      .bf-btn.primary:hover:not(:disabled){background:var(--brand-2)}
      .bf-btn.primary:active:not(:disabled){background:var(--brand-2);transform:translateY(1px)}
      .bf-btn.primary:focus-visible{box-shadow:0 0 0 3px color-mix(in srgb,var(--brand) 26%,transparent)}
      .bf-btn.primary:disabled{background:var(--bg-layer-3);color:var(--label-tertiary)}
      @keyframes bf-spin{to{transform:rotate(360deg)}}
      .bf-spin{animation:bf-spin .8s linear infinite}

      /* ── V6-P0 小修 ── */
      .bf-rmeta{min-width:0}
      .bf-vmeta{margin-top:0}
      .bf-chipbtn[data-zero="true"]{opacity:.45}
      .bf-spark-b.zero{height:2px;min-height:2px;background:transparent;opacity:1;
        border-top:1px dashed var(--border-l3);border-radius:0}
      .bf-spark-l{font-size:11px}
      .bf-skel-title{height:18px;width:160px;margin-bottom:24px}
      .bf-skel-sec{height:18px;width:96px;margin-bottom:12px}
      .bf-skel-card{height:112px}
      .bf-skel-row{height:54px;margin-bottom:10px}
      .bf-skel-side{height:320px}

      /* ── V6-P3 长列表：离屏不排版 ── */
      .bf-round{content-visibility:auto;contain-intrinsic-size:auto 88px}

      /* ═══════════ V7 布局 / 设计元素 ═══════════ */

      /* D6 页签 / 配置导航图标：DOM 里文字在前（守 >今日< 断言），用 order 把图标拉回左边 */
      .bf-hd .bf-tabs button{display:inline-flex;align-items:center;gap:6px}
      .bf-tab-ic{order:-1;display:inline-flex;flex:none;color:var(--label-tertiary)}
      .bf-tabs button[aria-selected="true"] .bf-tab-ic{color:var(--brand)}
      .bf-tabs button[aria-selected="true"]::after{background:var(--brand)}
      .bf-cfgnav button{position:relative;justify-content:flex-start;gap:8px;padding:8px 10px 8px 12px}
      .bf-cfgnav button .bf-nav-ic{display:inline-flex;flex:none;color:var(--label-tertiary)}
      .bf-cfgnav button[aria-current="true"] .bf-nav-ic{color:var(--brand)}
      .bf-cfgnav button[aria-current="true"]::before{content:"";position:absolute;left:0;top:8px;bottom:8px;
        width:3px;border-radius:0 4px 4px 0;background:var(--brand)}

      /* L1 今日指标分主次：评 / 接话 = 主卡（环形），看 / 赞 / 动态 = 次级条 */
      .bf-nums{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:12px;align-items:stretch}
      .bf-heroes{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
      .bf-hero{display:flex;align-items:center;gap:12px;min-width:0;padding:12px 14px;border-radius:16px;
        border:1px solid var(--border-l2);background:var(--bg-layer-1);box-shadow:var(--shadow-card),var(--hi)}
      .bf-hero-tx{min-width:0}
      .bf-minors{display:flex;flex-direction:column;justify-content:center;gap:10px;min-width:0}
      .bf-minor{min-width:0}
      .bf-minor-h{display:flex;align-items:baseline;justify-content:space-between;gap:8px}
      .bf-minor-v{font-size:16px;line-height:24px;font-weight:600;color:var(--label-primary);
        font-variant-numeric:tabular-nums;white-space:nowrap}
      .bf-minor-v small{font-size:12px;font-weight:400;color:var(--label-tertiary);margin-left:2px}
      .bf-minor .bf-bar{margin-top:4px}
      @media (max-width:820px){.bf-nums{grid-template-columns:1fr}}
      @media (max-width:480px){.bf-heroes{grid-template-columns:1fr}}

      /* D4 环形进度：conic-gradient + @property，首帧从 0 生长；不支持时退化为静态满环 */
      @property --p{syntax:"<number>";inherits:false;initial-value:0}
      .bf-ring{--p:0;flex:none;width:56px;height:56px;border-radius:50%;
        background:conic-gradient(var(--brand) calc(var(--p) * 1%),var(--border-l2) 0);
        -webkit-mask:radial-gradient(farthest-side,transparent 64%,#000 65%);
        mask:radial-gradient(farthest-side,transparent 64%,#000 65%);
        transition:--p .6s var(--ease)}
      .bf-ring.off{background:var(--border-l2)}

      /* L2 「下一轮」强调块 */
      .bf-nextbox{margin:0 -12px;padding:12px;background:var(--brand-0);
        border-top:0;border-bottom:1px solid var(--brand-line)}
      .bf-nextbox .bf-sch{color:var(--label-secondary)}
      .bf-nextbox .bf-bar{margin-top:8px}
      .bf-nextbox .bf-bar i{background:var(--brand)}

      /* L3 记录页时间轴 */
      .bf-tl{position:relative;padding-left:20px}
      .bf-tl::before{content:"";position:absolute;left:5px;top:8px;bottom:8px;width:1px;background:var(--border-l2)}
      .bf-tl .bf-round{position:relative}
      .bf-tl .bf-round::after{content:"";position:absolute;left:-19px;top:20px;width:9px;height:9px;
        border-radius:50%;background:var(--bg-base);box-shadow:inset 0 0 0 1.5px var(--border-l3)}
      .bf-tl .bf-round[data-open="true"]::after{background:var(--brand);box-shadow:none}

      /* L4 轮次摘要改数字组 */
      .bf-rnums{display:inline-flex;align-items:baseline;gap:10px;min-width:0;overflow:hidden}
      .bf-rnum{display:inline-flex;align-items:baseline;gap:3px;white-space:nowrap}
      .bf-rnum b{font-size:14px;line-height:20px;font-weight:600;color:var(--label-primary);
        font-variant-numeric:tabular-nums}
      .bf-rnum i{font-style:normal;font-size:11px;line-height:14px;color:var(--label-tertiary)}

      /* D5 吉祥物 */
      .bf-mascot{display:block;width:56px;height:42px;flex:none}
      .bf-mascot.lg{width:96px;height:72px;margin:0 auto}
      .bf-empty-mascot{display:flex;justify-content:center;margin-bottom:8px}
      .bf-empty-ic{display:flex;justify-content:center;margin-bottom:8px;color:var(--label-dimmed)}

      /* ── §9.1 配额不设上限 ── */
      .bf-rowhint{padding:0 0 8px;font-size:12px;line-height:18px;color:var(--warn)}
      .bf-rowhint:empty{display:none}

      /* ── §9.2 人设页头卡 ── */
      .bf-phead{display:flex;align-items:flex-start;gap:14px;flex-wrap:wrap}
      .bf-phead-tx{flex:1 1 260px;min-width:0}
      .bf-phead-name{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:16px;line-height:24px;
        font-weight:600;color:var(--label-primary)}
      .bf-phead-line{margin-top:2px;font-size:13px;line-height:20px;color:var(--label-secondary)}
      .bf-phead-lic{margin-top:2px;font-size:12px;line-height:18px;color:var(--label-tertiary)}
      .bf-phead-act{display:flex;align-items:center;gap:8px;flex:none}
      .bf-pbudget{display:flex;align-items:center;gap:10px;margin-top:10px}
      .bf-pbudget .bf-bar{flex:1;margin-top:0}
      .bf-pbudget-n{font-size:12px;line-height:18px;color:var(--label-secondary);font-variant-numeric:tabular-nums;
        flex:none;white-space:nowrap}
      .bf-citem{position:relative;padding:9px 0;border-top:.5px solid var(--border-l2)}
      .bf-citem:first-child{border-top:0}
      .bf-citem-ops{display:inline-flex;align-items:center;gap:4px;opacity:0;transition:opacity var(--dur) var(--ease)}
      .bf-citem:hover .bf-citem-ops,.bf-citem:focus-within .bf-citem-ops{opacity:1}
      /* 触屏没有 hover：常驻显示，否则语料的改 / 停用 / 删 在手机上永远点不到 */
      @media (hover:none){.bf-citem-ops{opacity:1}}
      .bf-verdict{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px}
      .bf-l0list{display:flex;flex-direction:column;gap:6px;margin-top:10px}
      .bf-l0row{display:flex;align-items:center;gap:8px;font-size:12px;line-height:18px}
      .bf-l0row .n{flex:0 0 auto;min-width:96px;color:var(--label-secondary)}
      .bf-l0row .d{flex:1;min-width:0;color:var(--label-tertiary)}
    `

    const ensureStyle = () => {
      if (typeof document === 'undefined') return
      if (document.querySelector(`style[data-plugin-css="${TAG_ID}"]`)) return
      const tag = document.createElement('style')
      tag.dataset.plugin = 'dsh-bili-tidewatch'
      tag.dataset.pluginCss = TAG_ID
      tag.textContent = STYLE
      document.head.appendChild(tag)
    }

    /* ═══════════════════════ §2 数据层 ═══════════════════════ */

    /* ── 请求壳：超时 + 友好错误 ──
     * 直接 `fetch(...).then(r => r.json())` 有两个坑：
     *   ① 宿主重启 / 端口没起来时 fetch 不会失败，而是一直挂着——轮询就此僵死，页面永远停在旧数据；
     *   ② 接口 500 时宿主可能回 HTML，`r.json()` 抛 `Unexpected token '<'`，这句话直接糊到用户脸上。
     * 统一在壳里兜住：超时中止、非 JSON 判为接口异常、错误文案换成能看懂的中文。
     * 错误仍以 reject 抛给调用方（usePoll 会把 error 显形），只是 message 已经人能读。 */
    const API_TIMEOUT_MS = 30000
    const errText = (e) => {
      const m = String((e && e.message) || e || '')
      if (/abort/i.test(m)) return '请求超时（30 秒没有响应）'
      if (/failed to fetch|networkerror|load failed|network error/i.test(m)) return '连不上宿主服务（插件可能正在重启）'
      if (/non-json|unexpected token|json/i.test(m)) return m
      return m || '未知错误'
    }
    const request = async (path, init, timeoutMs) => {
      const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null
      const timer = ctl ? setTimeout(() => { try { ctl.abort() } catch { /* 已结束 */ } }, timeoutMs || API_TIMEOUT_MS) : null
      try {
        const r = await fetch(`${API}${path}`, ctl ? { ...(init || {}), signal: ctl.signal } : init)
        let data = null
        try { data = await r.json() } catch { data = null }
        if (data == null) throw new Error(`接口返回了非 JSON（HTTP ${(r && r.status) || '?'}）`)
        return data
      } catch (e) {
        throw new Error(errText(e))
      } finally {
        if (timer) clearTimeout(timer)
      }
    }
    const apiGet = (path) => request(path)
    const apiPost = (path, body, timeoutMs) => request(path, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : '{}',
    }, timeoutMs)
    const apiPut = (path, body, timeoutMs) => request(path, {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : '{}',
    }, timeoutMs)

    /* ── W4-4：GET 30 秒复用（同一 key 30s 内不重复打；页面隐藏时暂停发新请求） ──
     * 人设页首屏要打 /persona、/persona/preview、/persona/expression、/persona/lore
     * 以及新增的 /persona/checkup、/persona/history 六个请求，而这六份数据都是分钟级变化。
     * 用一个极小的 TTL Map 兜住「同一 key 30s 内只打一次」：
     *   - 命中且未过期：直接返回缓存里的 promise（并发调用也只会打一次）；
     *   - 已过期但页面隐藏：返回旧 promise，**不发**新请求（人看不见时不占网络）；
     *   - 页面隐藏且没有缓存：返回 null（usePoll 保留「正在连接…」空态）；
     *   - 失败不缓存：删掉条目，下一次轮询自然重试。
     * 手动刷新（刷新人设数据）会先 resetGetCache() 绕过 TTL，点一下就能拿到最新值。
     */
    const GET_TTL_MS = 30000
    const GET_CACHE = new Map()
    const resetGetCache = () => GET_CACHE.clear()
    const isPageHidden = () => typeof document !== 'undefined' && document.hidden === true
    const cachedGet = (path, ttlMs = GET_TTL_MS) => {
      if (typeof path !== 'string' || !path) return Promise.resolve(null)
      const hit = GET_CACHE.get(path)
      const fresh = !!hit && (Date.now() - hit.at) < ttlMs
      if (fresh || isPageHidden()) return hit ? hit.promise : Promise.resolve(null)
      const promise = apiGet(path).then(
        (data) => data,
        (e) => {
          if (GET_CACHE.get(path)?.promise === promise) GET_CACHE.delete(path)
          throw e
        },
      )
      GET_CACHE.set(path, { at: Date.now(), promise })
      return promise
    }

    /* ─── 格式化 ─── */
    const fmtDur = (ms) => {
      const s = Math.round((Number(ms) || 0) / 1000)
      return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s`
    }
    const fmtNum = (n) => (Number(n) >= 10000 ? `${(Number(n) / 10000).toFixed(1)} 万` : String(Number(n) || 0))
    const fmtClock = (sec) => {
      const s = Math.max(0, Math.round(Number(sec) || 0))
      return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
    }
    const hhmm = (iso) => {
      try { return new Date(iso).toTimeString().slice(0, 5) } catch { return '' }
    }
    const hhmmss = (iso) => {
      try { return new Date(iso).toTimeString().slice(0, 8) } catch { return '' }
    }
    const dayKeyOf = (d) => {
      const x = d instanceof Date ? d : new Date(d == null ? Date.now() : d)
      if (Number.isNaN(x.getTime())) return ''
      return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0')
    }
    const agoText = (ageMs) => {
      const s = Math.max(0, Math.round((Number(ageMs) || 0) / 1000))
      if (s < 2) return '刚刚'
      if (s < 60) return `${s} 秒前`
      return `${Math.round(s / 60)} 分钟前`
    }

    /**
     * 通用轮询 hook（带 enabled 门控）：页签不可见时整套不启动。
     * 返回 { data, error, at, refresh }；at = 最后一次成功刷新时刻（ms）。
     */
    function usePoll(load, intervalMs, enabled = true) {
      const [state, setState] = React.useState({ data: null, error: '', at: 0 })
      /* 上一跳还没回来就跳过这一跳：接口慢于轮询间隔时，旧实现会一路堆请求（2s 一跳 × 卡 20s = 10 个并发），
         而且先发后到的响应会覆盖新数据。 */
      const inflight = React.useRef(false)
      const tick = React.useCallback(async () => {
        if (inflight.current) return
        inflight.current = true
        try {
          const v = await load()
          setState({ data: v, error: '', at: Date.now() })
        } catch (e) {
          setState((p) => ({ ...p, error: String(e?.message ?? e) }))
        } finally {
          inflight.current = false
        }
      }, [load])
      React.useEffect(() => {
        if (!enabled) return undefined
        let alive = true
        let timer = null
        const run = async () => { if (alive) await tick() }
        const start = () => {
          run()
          if (timer) clearInterval(timer)
          timer = setInterval(run, intervalMs)
        }
        const onVis = () => {
          if (typeof document === 'undefined') return
          if (document.hidden) { if (timer) clearInterval(timer); timer = null }
          else start()
        }
        start()
        if (typeof document !== 'undefined' && document.addEventListener) {
          document.addEventListener('visibilitychange', onVis)
        }
        return () => {
          alive = false
          if (timer) clearInterval(timer)
          if (typeof document !== 'undefined' && document.removeEventListener) {
            document.removeEventListener('visibilitychange', onVis)
          }
        }
      }, [tick, intervalMs, enabled])
      return { data: state.data, error: state.error, at: state.at, refresh: tick }
    }

    /**
     * useRealtime —— 单一实时信封协调器（design §2.3）。
     *  - 主通道 SSE `/stream`：hello / overview / tick，seq 单调守卫；
     *  - 断流降级轮询 `/overview`（运行中 2s / 空闲 10s），AbortController + 请求序号防竞态；
     *  - 刷新触发：挂载 / visibilitychange 可见 / window.focus / 帧到达 / 显式 refresh()；
     *  - 暴露 { data, mode, seenAt, error, refresh }。
     *  - 轮询失败**不静默**：error 置位并显形（旧值保留但会挂黄/红徽标）。
     *  - opts.sse === false 时只轮询。
     */
    function useRealtime(initial, opts) {
      const useSse = !opts || opts.sse !== false
      const initSeq = Number(initial && initial.seq) || 0
      const [state, setState] = React.useState({
        data: initial || null,
        seq: initSeq,
        dataUpdatedAt: (initial && (initial.dataUpdatedAt || initial.serverTime)) || null,
        seenAt: initial ? Date.now() : 0,
        mode: useSse && typeof EventSource !== 'undefined' ? 'sse' : 'poll',
        error: '',
      })
      const ref = React.useRef(null)
      if (ref.current === null) {
        ref.current = {
          seq: initSeq, seenAt: 0, running: !!(initial && initial.round && initial.round.running),
          hasData: !!(initial && typeof initial === 'object' && Object.keys(initial).length),
          alive: true, mode: useSse && typeof EventSource !== 'undefined' ? 'sse' : 'poll',
          es: null, timer: null, ac: null, reqId: 0,
          // ⭐ 是否已拿到过真实信封：首帧不做 seq 单调比较的前提（见 accept 注释）
          hasData: !!(initial && Object.keys(initial).length),
        }
      }

      // ⭐ 2026-12-03：走时（「N 秒前」）不再放在这里。以前本 hook 每 3 秒 setNow 一次，而它挂在
      //    ConsolePage 根上 ⇒ 控制台空闲打开时整棵页面树每 3 秒重渲染一次，唯一消费者却只是
      //    右上角那枚徽标。现在交给 Freshness 自己走时（叶子组件，页面隐藏时停表）。

      React.useEffect(() => {
        const r = ref.current
        r.alive = true
        const canSse = useSse && typeof EventSource !== 'undefined'

        const stopTimer = () => { if (r.timer) { clearTimeout(r.timer); r.timer = null } }
        const closeEs = () => { if (r.es) { try { r.es.close() } catch { /* 已断 */ } r.es = null } }

        const accept = (payload, modeHint) => {
          if (!payload || typeof payload !== 'object') return false
          const seq = Number(payload.seq)
          if (Number.isFinite(seq)) {
            // ⭐ 首帧不做单调比较：/stream 先发 hello(seq=hub.seq)，而首帧 overview
            //    在 hub 已有数据且不脏时用同一个 seq（view() 不自增），严格单调会把
            //    唯一一帧丢掉 —— 页面于是永远停在空数据态（红条/未找到都由此而来）。
            if (r.hasData && seq <= r.seq) return false
            r.seq = seq
          }
          r.hasData = true
          r.running = !!(payload.round && payload.round.running)
          r.seenAt = Date.now()
          setState((p) => ({
            data: payload,
            seq: Number.isFinite(seq) ? seq : p.seq,
            dataUpdatedAt: payload.dataUpdatedAt || payload.serverTime || p.dataUpdatedAt,
            seenAt: r.seenAt,
            mode: modeHint || p.mode,
            error: '',
          }))
          return true
        }

        /** tick 帧：只补运行中会变的三个字段，不做整包替换 */
        const applyTick = (frame) => {
          const seq = Number(frame && frame.seq)
          // ⭐ tick 帧的 seq 就是 hub 当前值（不推进），与 r.seq 相等是常态：
          //    这里只丢「比已知信封更旧」的 tick，否则运行中的秒表/阶段永远不刷新。
          if (Number.isFinite(seq) && r.hasData && seq < r.seq) return
          if (Number.isFinite(seq)) r.seq = Math.max(r.seq, seq)
          r.seenAt = Date.now()
          setState((p) => {
            if (!p.data) return p
            const d = p.data
            const rnd = frame.round || {}
            const nextRound = {
              ...d.round,
              elapsedMs: rnd.elapsedMs != null ? rnd.elapsedMs : d.round?.elapsedMs,
              phase: rnd.phase || d.round?.phase,
              stats: rnd.stats || d.round?.stats,
            }
            const nextQuota = {
              ...d.quota,
              perRound: (frame.quota && frame.quota.perRound) || d.quota?.perRound,
            }
            if (nextRound.running == null && d.round?.running != null) nextRound.running = d.round.running
            return { ...p, data: { ...d, round: nextRound, quota: nextQuota }, seq: r.seq, seenAt: r.seenAt, error: '' }
          })
        }

        /* ── 单次请求（轮询与手动 refresh 共用） ── */
        const fetchOnce = async () => {
          if (!r.alive) return
          const id = ++r.reqId
          try { if (r.ac) r.ac.abort() } catch { /* 忽略 */ }
          const ac = typeof AbortController !== 'undefined' ? new AbortController() : null
          r.ac = ac
          try {
            const res = await fetch(`${API}/overview`, ac ? { signal: ac.signal } : undefined)
            const payload = await res.json()
            if (!r.alive || id !== r.reqId) return          // ← 晚到的旧响应丢弃
            if (!payload || payload.ok === false) {
              setState((p) => ({ ...p, error: (payload && payload.error) || '概览接口返回异常' }))
              return
            }
            accept(payload, 'poll')
          } catch (e) {
            if (e && (e.name === 'AbortError' || e.code === 20)) return
            if (!r.alive || id !== r.reqId) return
            setState((p) => ({ ...p, error: String((e && e.message) || e) }))
          }
        }

        const schedule = () => {
          stopTimer()
          if (!r.alive || r.mode !== 'poll') return
          if (typeof document !== 'undefined' && document.hidden) return
          r.timer = setTimeout(async () => { await fetchOnce(); schedule() }, r.running ? 2000 : 10000)
        }

        const startPoll = () => {
          r.mode = 'poll'
          closeEs()
          stopTimer()
          setState((p) => ({ ...p, mode: 'poll' }))
          fetchOnce().then(schedule)
        }

        const startSse = () => {
          if (!canSse) { startPoll(); return }
          let es = null
          try { es = new EventSource(`${API}/stream`) } catch { startPoll(); return }
          if (!es) { startPoll(); return }
          r.es = es
          r.mode = 'sse'
          setState((p) => ({ ...p, mode: 'sse' }))
          es.onmessage = (ev) => {
            if (!r.alive) return
            let msg = null
            try { msg = JSON.parse(ev && ev.data) } catch { return }
            if (!msg || typeof msg !== 'object') return
            if (msg.type === 'overview' && msg.data) {
              const merged = { ...msg.data }
              if (msg.seq != null) merged.seq = msg.seq
              if (msg.dataUpdatedAt) merged.dataUpdatedAt = msg.dataUpdatedAt
              accept(merged, 'sse')
            } else if (msg.type === 'hello') {
              const seq = Number(msg.seq)
              if (Number.isFinite(seq) && seq > r.seq) r.seq = seq
              r.seenAt = Date.now()
              setState((p) => ({ ...p, seenAt: r.seenAt, mode: 'sse' }))
            } else if (msg.type === 'tick') {
              applyTick(msg)
            }
          }
          es.onerror = () => {
            if (!r.alive) return
            startPoll()                      // 断流 → 关流 + 降级轮询（不静默）
          }
        }

        const onVis = () => {
          if (typeof document === 'undefined') return
          if (!document.hidden) fetchOnce()
        }
        const onFocus = () => fetchOnce()
        if (typeof document !== 'undefined' && document.addEventListener) {
          document.addEventListener('visibilitychange', onVis)
        }
        if (typeof window !== 'undefined' && window.addEventListener) {
          window.addEventListener('focus', onFocus)
        }

        startSse()

        return () => {
          r.alive = false
          stopTimer()
          closeEs()
          try { if (r.ac) r.ac.abort() } catch { /* 忽略 */ }
          if (typeof document !== 'undefined' && document.removeEventListener) {
            document.removeEventListener('visibilitychange', onVis)
          }
          if (typeof window !== 'undefined' && window.removeEventListener) {
            window.removeEventListener('focus', onFocus)
          }
        }
      }, [useSse])

      const refresh = React.useCallback(() => {
        const r = ref.current
        if (!r || !r.alive) return
        const id = ++r.reqId
        try { if (r.ac) r.ac.abort() } catch { /* 忽略 */ }
        const ac = typeof AbortController !== 'undefined' ? new AbortController() : null
        r.ac = ac
        fetch(`${API}/overview`, ac ? { signal: ac.signal } : undefined)
          .then((res) => res.json())
          .then((payload) => {
            if (!r.alive || id !== r.reqId) return
            if (!payload || payload.ok === false) {
              setState((p) => ({ ...p, error: (payload && payload.error) || '概览接口返回异常' }))
              return
            }
            const seq = Number(payload.seq)
            // ⭐ 与 accept 同口径：已经有数据才严格单调，否则「点刷新也救不回来」
            if (Number.isFinite(seq) && r.hasData && seq <= r.seq) return
            if (Number.isFinite(seq)) r.seq = seq
            r.hasData = true
            r.running = !!(payload.round && payload.round.running)
            r.seenAt = Date.now()
            setState((p) => ({
              data: payload, seq: Number.isFinite(seq) ? seq : p.seq,
              dataUpdatedAt: payload.dataUpdatedAt || payload.serverTime || p.dataUpdatedAt,
              seenAt: r.seenAt, mode: p.mode, error: '',
            }))
          })
          .catch((e) => {
            if (e && (e.name === 'AbortError' || e.code === 20)) return
            if (!r.alive || id !== r.reqId) return
            setState((p) => ({ ...p, error: String((e && e.message) || e) }))
          })
      }, [])

      // seenAt（最后一次收到业务数据的时刻）交给 Freshness 自己走时；本 hook 不再持有会变的 now
      return { data: state.data, mode: state.mode, seenAt: state.seenAt, error: state.error, refresh }
    }

    /* ─── 实时事件流（/live/stream，SSE 优先，降级轮询）—— 给概览「运行详情」用 ─── */
    const LIVE_EMPTY = {
      running: false, roundId: null, startedAt: null, elapsedMs: 0, why: '',
      phase: { key: 'think', label: '思考' },
      stats: { events: 0, tools: {}, actions: { like: 0, comment: 0, dynamic: 0, reply: 0, proactive: 0, scan: 0 }, errors: 0 },
      quota: null, events: [], lastCode: null, lastDurationMs: null, lastRunAt: null,
    }
    const hasEventSource = () => typeof EventSource !== 'undefined'
    const pageHidden = () => typeof document !== 'undefined' && document.hidden === true

    function useLive(enabled = true) {
      const sse = hasEventSource()
      const [state, setState] = React.useState({ data: LIVE_EMPTY, mode: sse ? 'sse' : 'poll', error: '' })
      const refreshRef = React.useRef(() => {})
      React.useEffect(() => {
        if (!enabled) return undefined
        let alive = true
        let mode = sse ? 'sse' : 'poll'
        let cursor = 0
        let running = false
        let roundId = null
        let meta = { ...LIVE_EMPTY, events: [] }
        let buf = []
        let timer = null
        let es = null
        let busy = false

        const build = () => ({
          running: !!meta.running, roundId: meta.roundId ?? null, startedAt: meta.startedAt ?? null,
          elapsedMs: Number(meta.elapsedMs) || 0, why: meta.why || '',
          phase: meta.phase || { key: 'think', label: '思考' },
          stats: meta.stats || LIVE_EMPTY.stats, quota: meta.quota || null,
          lastCode: meta.lastCode ?? null, lastDurationMs: meta.lastDurationMs ?? null,
          lastRunAt: meta.lastRunAt ?? null, events: buf.slice(),
        })
        const publish = (patch) => { if (alive) setState((prev) => ({ ...prev, ...patch })) }
        const emit = (patch) => publish({ data: build(), ...(patch || {}) })

        const mergeFrames = (frames) => {
          if (!Array.isArray(frames) || !frames.length) return
          const seen = new Set()
          for (const e of buf) if (e && e.seq != null) seen.add(e.seq)
          let added = 0
          for (const f of frames) {
            if (!f || typeof f !== 'object') continue
            if (f.seq != null && seen.has(f.seq)) continue
            if (f.seq != null) seen.add(f.seq)
            buf.push(f); added++
          }
          if (!added) return
          buf.sort((a, b) => (Number(a?.seq) || 0) - (Number(b?.seq) || 0))
          if (buf.length > LIVE_MAX_EVENTS) buf = buf.slice(-LIVE_MAX_EVENTS)
        }
        const applyMeta = (raw) => {
          if (!raw || typeof raw !== 'object') return
          if (raw.roundId && raw.roundId !== roundId) { buf = []; cursor = 0 }
          roundId = raw.roundId ?? roundId
          const { events, ...rest } = raw
          meta = { ...meta, ...rest }
          running = !!raw.running
          if (typeof raw.cursor === 'number') cursor = Math.max(cursor, raw.cursor)
          mergeFrames(events)
        }
        const stopTimer = () => { if (timer) { clearTimeout(timer); timer = null } }
        const schedulePoll = (delay) => {
          if (!alive || mode !== 'poll' || timer) return
          timer = setTimeout(() => { timer = null; pollOnce() }, delay)
        }
        const pollOnce = async () => {
          if (!alive || mode !== 'poll' || busy) return
          if (pageHidden()) return
          busy = true
          try {
            const raw = await apiGet(`/live?after=${cursor}`)
            if (!alive) return
            if (raw && raw.ok) { applyMeta(raw); emit({ error: '' }) }
            else publish({ error: raw?.error || '实时数据不可用' })
          } catch (e) {
            if (alive) publish({ error: String(e?.message ?? e) })
          } finally {
            busy = false
            if (alive && mode === 'poll') schedulePoll(running ? 1000 : 5000)
          }
        }
        const startPoll = () => {
          mode = 'poll'
          publish({ mode: 'poll' })
          stopTimer()
          pollOnce()
        }
        const startSse = () => {
          if (!sse) { startPoll(); return }
          try { es = new EventSource(`${API}/live/stream`) } catch { es = null }
          if (!es) { startPoll(); return }
          mode = 'sse'
          publish({ mode: 'sse' })
          es.onmessage = (ev) => {
            if (!alive) return
            let msg = null
            try { msg = JSON.parse(ev?.data) } catch { return }
            if (!msg || typeof msg !== 'object') return
            if (msg.type === 'snapshot' && msg.snapshot) { applyMeta(msg.snapshot); emit({ error: '' }) }
            else if (msg.type === 'event' && msg.frame) {
              mergeFrames([msg.frame])
              if (msg.frame.seq != null) cursor = Math.max(cursor, msg.frame.seq)
              if (msg.frame.kind === 'tool') running = true
              emit({ error: '' })
            }
          }
          es.onerror = () => {
            if (!alive) return
            try { es.close?.() } catch { /* 已断开 */ }
            es = null
            publish({ error: '事件流断开，已降级轮询' })
            startPoll()
          }
        }
        const onVis = () => {
          if (!alive) return
          if (pageHidden()) stopTimer()
          else if (mode === 'poll') { stopTimer(); pollOnce() }
        }
        if (typeof document !== 'undefined' && document.addEventListener) {
          document.addEventListener('visibilitychange', onVis)
        }
        refreshRef.current = () => {
          if (!alive) return
          if (mode === 'poll') { stopTimer(); pollOnce() }
        }
        startSse()
        return () => {
          alive = false
          stopTimer()
          if (es) { try { es.close?.() } catch { /* 忽略 */ } es = null }
          if (typeof document !== 'undefined' && document.removeEventListener) {
            document.removeEventListener('visibilitychange', onVis)
          }
        }
      }, [sse, enabled])
      const refresh = React.useCallback(() => { try { refreshRef.current?.() } catch { /* 忽略 */ } }, [])
      return { data: state.data, mode: state.mode, error: state.error, refresh }
    }

    function useElapsed(running, startedAt, fallbackMs) {
      const [now, setNow] = React.useState(() => Date.now())
      React.useEffect(() => {
        if (!running) return undefined
        setNow(Date.now())
        const t = setInterval(() => setNow(Date.now()), 1000)
        return () => clearInterval(t)
      }, [running, startedAt])
      const fallback = Math.max(0, Number(fallbackMs) || 0)
      if (!running) return fallback
      const start = startedAt ? Date.parse(startedAt) : NaN
      return Number.isFinite(start) ? Math.max(0, now - start) : fallback
    }

    const usePersona = (enabled = true) => usePoll(React.useCallback(() => cachedGet('/persona'), []), 30000, enabled)
    const useModels = (enabled = true) => usePoll(React.useCallback(() => apiGet('/models'), []), 60000, enabled)
    const useActivity = (running, enabled = true) =>
      usePoll(React.useCallback(() => apiGet('/activity'), []), running ? 3000 : 15000, enabled)

    function useDiagnose() {
      const [report, setReport] = React.useState(null)
      const [error, setError] = React.useState('')
      const [loading, setLoading] = React.useState(false)
      const run = React.useCallback(async () => {
        setLoading(true); setError('')
        try {
          const r = await apiPost('/diagnose')
          if (r && Array.isArray(r.items)) setReport(r)
          else { setReport(null); setError(r?.error || '返回格式不对') }
        } catch (e) { setError(String(e?.message ?? e)) } finally { setLoading(false) }
      }, [])
      return { report, loading, error, run }
    }

    /* ═══════════════════════ §3 基础组件 ═══════════════════════ */

    const Btn = ({ variant = 'default', small, children, ...rest }) =>
      h('button', {
        className: `bf-btn${variant === 'primary' ? ' primary' : variant === 'ghost' ? ' ghost' : variant === 'danger' ? ' danger' : ''}${small ? ' small' : ''}`,
        ...rest,
      }, children)

    const IconBtn = ({ label, children, ...rest }) =>
      h('button', { className: 'bf-iconbtn', 'aria-label': label, title: label, ...rest }, children)

    /* ─── 图标（v5：内联 SVG，不用 emoji / 文字符号）─── */
    const ICONS = {
      refresh: [['path', { d: 'M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 2.6v2.7h-2.7' }]],
      play: [['path', { d: 'M4.8 3v10a.6.6 0 0 0 .92.5l7.8-5a.6.6 0 0 0 0-1l-7.8-5a.6.6 0 0 0-.92.5z', fill: 'currentColor', stroke: 'none' }]],
      stop: [['rect', { x: 3.6, y: 3.6, width: 8.8, height: 8.8, rx: 1.6, fill: 'currentColor', stroke: 'none' }]],
      search: [['circle', { cx: 7, cy: 7, r: 4.4 }], ['path', { d: 'M13.4 13.4 10.3 10.3' }]],
      ext: [['path', { d: 'M6.5 3.5H3.3v9.2h9.2V9.5M9 2.8h4.2V7M13 3 7.6 8.4' }]],
      qr: [['rect', { x: 2, y: 2, width: 4.5, height: 4.5, rx: .8 }], ['rect', { x: 9.5, y: 2, width: 4.5, height: 4.5, rx: .8 }],
        ['rect', { x: 2, y: 9.5, width: 4.5, height: 4.5, rx: .8 }], ['path', { d: 'M9.5 9.5h2v2h-2zM12 12h2v2h-2z' }]],
      cal: [['rect', { x: 2.2, y: 3.2, width: 11.6, height: 10.6, rx: 2 }],
        ['path', { d: 'M2.2 6.4h11.6M5.4 1.8v2.6M10.6 1.8v2.6' }]],
      list: [['path', { d: 'M5.6 4h8.2M5.6 8h8.2M5.6 12h8.2M2.4 4h.01M2.4 8h.01M2.4 12h.01' }]],
      sliders: [['path', { d: 'M2.4 4.8h3.2M8.4 4.8h5.2M2.4 11.2h5.2M10.4 11.2h3.2' }],
        ['circle', { cx: 7, cy: 4.8, r: 1.6 }], ['circle', { cx: 9, cy: 11.2, r: 1.6 }]],
      clock: [['circle', { cx: 8, cy: 8, r: 5.8 }], ['path', { d: 'M8 4.8V8l2.3 1.5' }]],
      gauge: [['path', { d: 'M2.8 11.4a5.2 5.2 0 1 1 10.4 0' }], ['path', { d: 'M8 11.4 10.6 7.2' }]],
      shield: [['path', { d: 'M8 1.9 3.2 3.8v3.9c0 3 2 5.2 4.8 6.4 2.8-1.2 4.8-3.4 4.8-6.4V3.8z' }]],
      wand: [['path', { d: 'M2.6 13.4 9.8 6.2' }],
        ['path', { d: 'M10.4 2.6l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6z' }],
        ['path', { d: 'M12.8 9l.3.8.8.3-.8.3-.3.8-.3-.8-.8-.3.8-.3z' }]],
      spin: [['path', { d: 'M13.4 8a5.4 5.4 0 1 1-1.6-3.8' }]],
    }
    const Icon = ({ name, size = 14, strokeWidth = 1.4 }) => h('svg', {
      width: size, height: size, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor',
      strokeWidth, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true', focusable: 'false',
    }, ...(ICONS[name] || []).map(([tag, props], i) => h(tag, { key: i, ...props })))

    /** 一行折叠组（配置页用）：summary 上直接写「是什么 + 现在什么状态」 */
    const Fold = ({ id, label, sub, dirty, open, onToggle, children }) =>
      h('details', {
        className: 'bf-fold', open: !!open,
        onToggle: (e) => { if (onToggle) onToggle(id, !!(e && e.currentTarget && e.currentTarget.open)) },
      },
        h('summary', null, label,
          sub ? h('span', { className: 'bf-row-help' + (dirty ? ' bf-dirty' : '') }, sub) : null),
        h('div', { className: 'bf-fold-body' }, children),
      )


    const Switch = ({ checked, onChange, label, disabled }) =>
      h('button', {
        className: 'bf-switch', role: 'switch', 'aria-checked': String(!!checked),
        'aria-label': label, disabled: !!disabled,
        onClick: () => { if (!disabled) onChange(!checked) },
      })

    /** 整数钳位；空串/非数字一律回退到原值（不清零、不吞成 NaN）。
     *  max 省略 = 不设上限（2026-12-09 反馈：配额不该有硬顶，后端本来也不校验）。 */
    const clampNum = (v, min, max) => {
      if (String(v).trim() === '') return NaN
      const n = Number(v)
      if (!Number.isFinite(n)) return NaN
      const r = Math.max(min, Math.round(n))
      return max == null ? r : Math.min(max, r)
    }

    /** 步进控件：中间数字可直接键入（2026-12-04 反馈：只许点 −/+ 太难用）。
     *  编辑期间保留草稿字符串（「40」删成「4」不该被外边界的 clamp 抢走），
     *  失焦 / 回车才提交并钳位；非法输入直接还原，不写进配置。 */
    function Num({ value, onChange, min = 0, max, label }) {
      const cur = Number(value) || 0
      const [draft, setDraft] = React.useState(null)
      const commit = () => {
        if (draft === null) return
        const n = clampNum(draft, min, max)
        setDraft(null)
        if (Number.isFinite(n) && n !== cur) onChange(n)
      }
      const step = (d) => (max == null ? Math.max(min, cur + d) : Math.min(max, Math.max(min, cur + d)))
      return h('div', { className: 'bf-num' },
        h('button', { onClick: () => onChange(step(-1)), 'aria-label': label ? label + ' 减少' : '减少' }, '−'),
        h('input', {
          value: draft === null ? String(cur) : draft,
          inputMode: 'numeric', maxLength: 6, 'aria-label': label || '数值',
          onChange: (e) => setDraft(String(e.target.value).replace(/[^\d]/g, '')),
          onBlur: commit,
          onKeyDown: (e) => {
            // ⚠️ 先重置草稿再 blur：blur 触发的 commit 此时已是空操作，避免「回车提交后又还原」
            if (e.key === 'Enter') { commit(); e.currentTarget.blur?.() }
            else if (e.key === 'Escape') { setDraft(null); e.currentTarget.blur?.() }
          },
        }),
        h('button', { onClick: () => onChange(step(1)), 'aria-label': label ? label + ' 增加' : '增加' }, '+'),
      )
    }

    const Tag = ({ kind = '', children }) => h('span', { className: `bf-tag ${kind}`.trimEnd() }, children)
    const GradeBadge = ({ grade }) => h('span', { className: `bf-grade ${grade}` }, GRADE_TEXT[grade] || grade)
    const Pill = ({ tone = '', children }) =>
      h('span', { className: 'bf-pill' },
        tone ? h('i', { className: `bf-dot ${tone}`, 'aria-hidden': 'true' }) : null, children)
    const Card = ({ children, p0, className = '', style }) =>
      h('div', { className: `bf-card${p0 ? ' bf-card-p0' : ''} ${className}`.trimEnd(), style }, children)
    const SecCard = ({ children, className = '' }) => h('div', { className: `bf-scard ${className}`.trimEnd() }, children)

    const Sp = () => h('span', { className: 'bf-sp' })

    /* ── W7-2 发言门控：概览卡与人设页共用同一套归一化 ──
     * 契约 = GET /overview → round.speakGate：null | {mode,decision,reason,suggestedMaxComments,features}。
     * 三条纪律：① 数据可能整个没有（后端未接线 / 还没跑过带门控的轮）⇒ 返回 null，调用方渲染「暂无数据」；
     *          ② 字段半截 / 类型不对 ⇒ 逐个兜底，绝不抛错、绝不渲染 undefined；
     *          ③ mode 缺失或无法识别时按 observe 展示并**明确标注**，绝不谎称「已经在强制拦截」。 */
    const SPEAK_GATE_MODES = {
      off: { text: '已关闭', kind: 'like', note: '门控已关闭：本轮不记录节奏。' },
      observe: { text: '观察中 · 不拦', kind: 'warn', note: '观察档：只记录不强制，别当成已经在拦。' },
      enforce: { text: '强制', kind: 'cmt', note: '强制档：会按门控收紧本轮评论上限（配额仍是硬上限）。' },
    }
    const SPEAK_GATE_DECISIONS = {
      normal: { text: '正常', kind: 'rep' },
      throttle: { text: '收紧', kind: 'warn' },
      forced: { text: '放行', kind: 'cmt' },
    }
    const speakGateOf = (raw) => {
      if (!raw || typeof raw !== 'object') return null
      const rawMode = String(raw.mode || '')
      const rawDecision = String(raw.decision || '')
      // mode 缺失/无法识别 → 按 observe 展示（宁可保守说「不拦」，也不谎称在强制拦截）
      const mode = SPEAK_GATE_MODES[rawMode] ? rawMode : 'observe'
      const decision = SPEAK_GATE_DECISIONS[rawDecision] ? rawDecision : 'normal'
      const f = raw.features && typeof raw.features === 'object' ? raw.features : {}
      const intOf = (v) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : null)
      const recentWindow = intOf(f.recentWindow)
      const recentSpoke = intOf(f.recentSpoke)
      const gap = f.gapMinutes == null ? null : intOf(f.gapMinutes)
      const feat = []
      if (recentWindow != null && recentWindow > 0) {
        feat.push('近 ' + recentWindow + ' 个动作说了 ' + (recentSpoke == null ? 0 : recentSpoke) + ' 次')
      }
      if (gap == null) {
        if (recentWindow != null && recentWindow > 0) feat.push('还没发过言')
      } else feat.push('距上次 ' + gap + ' 分钟')
      return {
        mode, decision,
        modeText: SPEAK_GATE_MODES[mode].text,
        modeKind: SPEAK_GATE_MODES[mode].kind,
        modeNote: SPEAK_GATE_MODES[mode].note,
        modeKnown: !!SPEAK_GATE_MODES[rawMode],
        decisionText: SPEAK_GATE_DECISIONS[decision].text,
        decisionKind: SPEAK_GATE_DECISIONS[decision].kind,
        enforced: raw.enforced === true,
        reason: typeof raw.reason === 'string' ? raw.reason : '',
        suggestedMaxComments: intOf(raw.suggestedMaxComments) || 0,
        featText: feat.join(' · '),
      }
    }
    /**
     * 数据新鲜度徽标（v5 收敛）：数据新鲜时只留一枚不带文字的绿点（悬停能看到「数据 刚刚」），
     * 过期（>15s）才显黄字、>60s 或接口报错才显红字 —— 平时视觉更静，异常才出声。
     * 自己走时（每 3 秒，页面隐藏时停表）—— 这是整个控制台里唯一需要「当前时刻」的叶子，
     * 走时放在这里就不会连累整页每 3 秒重渲染（2026-12-03）。`ageMs` 仅供外部旧调用兼容。
     */
    function Freshness({ seenAt, ageMs, mode, error, hasData }) {
      const [now, setNow] = React.useState(() => Date.now())
      React.useEffect(() => {
        const pageHidden = () => typeof document !== 'undefined' && document.hidden === true
        let t = setInterval(() => { if (!pageHidden()) setNow(Date.now()) }, 3000)
        const onVis = () => { if (!pageHidden()) setNow(Date.now()) }
        if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVis)
        return () => { clearInterval(t); if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVis) }
      }, [])
      const age = Number.isFinite(Number(ageMs)) && ageMs !== undefined ? (Number(ageMs) || 0)
        : seenAt ? Math.max(0, now - Number(seenAt)) : 0
      // ⭐ 一帧业务数据都没到过：说「正在连接」，不能说「数据 刚刚」（那是谎报新鲜度）
      if (!hasData && !error) {
        return h('span', { className: 'bf-fresh', 'data-freshness': '' },
          h('i', { className: 'bf-dot warn', 'aria-hidden': 'true' }),
          '正在连接…',
          mode === 'poll' ? h('span', { className: 'bf-note' }, ' · 轮询') : null,
        )
      }
      const tone = error ? 'err' : age > 60000 ? 'err' : age > 15000 ? 'warn' : ''
      if (!tone) {
        return h('span', { className: 'bf-fresh', 'data-freshness': '', title: '数据 ' + agoText(age) },
          h('i', { className: 'bf-dot ok', 'aria-hidden': 'true' }))
      }
      const text = error
        ? '数据异常·正在重连'
        : age > 60000 ? `数据 ${Math.round(age / 60000)}m 前·正在重连`
          : `数据 ${Math.round(age / 1000)}s 前`
      return h('span', { className: `bf-fresh ${tone}`.trimEnd(), 'data-freshness': '' },
        h('i', { className: `bf-dot ${tone === 'err' ? 'err' : 'warn'}`, 'aria-hidden': 'true' }),
        text,
        mode === 'poll' ? h('span', { className: 'bf-note' }, ' · 轮询') : null,
        error ? h('span', { className: 'bf-note', title: error }, ' · ' + String(error).slice(0, 40)) : null,
      )
    }

    /** 门控两枚徽标（模式 + 判定）：概览卡与人设页共用，口径只写一次 */
    const SpeakGateTags = ({ gate }) => (gate
      ? h(React.Fragment, null,
          h(Tag, { kind: gate.modeKind }, gate.modeText),
          h(Tag, { kind: gate.decisionKind }, gate.decisionText))
      : null)

    function Select({ value, onChange, options = [], disabled, label, width }) {
      return h('select', {
        className: 'bf-select', value: value ?? '', disabled: !!disabled, 'aria-label': label,
        style: width ? { width } : undefined,
        onChange: (e) => onChange(e.target.value),
      }, options.map(([v, text]) => h('option', { key: v, value: v }, text)))
    }

    function SearchInput({ value, onChange, placeholder, ariaLabel }) {
      return h('div', { className: 'bf-searchwrap' },
        h('span', { className: 'bf-search-icon', 'aria-hidden': 'true' }, '⌕'),
        h('input', {
          className: 'bf-search', value, placeholder, 'aria-label': ariaLabel || placeholder,
          onChange: (e) => onChange(e.target.value),
        }),
      )
    }

    /** 一键诊断面板 */
    function DiagnosePanel({ report, loading, onRun, compact = false, error = '' }) {
      const items = report?.items || []
      const s = report?.summary || {}
      const shown = compact ? items.filter((it) => it.status !== 'pass') : items
      const summary = report
        ? h('span', { className: 'bf-diag-summary' },
            h('span', { className: 'bf-diag-stat pass' }, `${DIAG_ICON.pass}${s.pass ?? 0}`),
            h('span', { className: 'bf-diag-stat warn' }, `${DIAG_ICON.warn}${s.warn ?? 0}`),
            h('span', { className: 'bf-diag-stat fail' }, `${DIAG_ICON.fail}${s.fail ?? 0}`),
            report.durationMs != null ? h('span', { className: 'bf-note' }, `耗时 ${fmtDur(report.durationMs)}`) : null,
          )
        : h('span', { className: 'bf-note' }, loading ? '正在检查插件安装状态…' : '还没诊断过')
      return h('div', { className: 'bf-diag' },
        h('div', { className: 'bf-diag-head' },
          summary,
          onRun ? h(Btn, { small: true, variant: compact ? 'primary' : 'default', disabled: !!loading, onClick: onRun },
            loading ? '诊断中…' : '一键诊断') : null,
        ),
        error ? h('div', { className: 'bf-banner error' }, h('span', null, `诊断失败：${error}`)) : null,
        shown.length
          ? h('div', { className: 'bf-diag-list' }, shown.map((it) => h('div', {
              className: `bf-diag-item ${it.status || 'pass'}`, key: it.id || it.label,
            },
              h('span', { className: 'bf-diag-icon', 'aria-hidden': 'true' }, DIAG_ICON[it.status] || '·'),
              h('span', { className: 'bf-diag-label' }, it.label || it.id || '检查项'),
              h('div', { className: 'bf-diag-body' },
                h('div', { className: 'bf-diag-detail' }, it.detail || ''),
                it.fix ? h('div', { className: 'bf-diag-fix' }, `修复：${it.fix}`) : null,
              ),
            )))
          : report
            ? h('div', { className: 'bf-diag-empty' }, compact ? '全部通过，没有需要处理的项' : '（没有检查项）')
            : null,
      )
    }

    /** 设置卡（一档材质，里面是行式字段） */
    const Group = ({ title, note, children }) =>
      h(SecCard, null,
        h('h3', { className: 'bf-group-title' }, title),
        note ? h('div', { className: 'bf-note', style: { marginBottom: 4 } }, note) : null,
        children)

    /** 把人设卡某段的值展成纯文本，只为算「多少字」——用户看的是字，不是 JSON 标点 */
    const plainTextOf = (v) => {
      if (v == null) return ''
      if (typeof v === 'string') return v
      if (Array.isArray(v)) return v.map(plainTextOf).join('')
      if (typeof v === 'object') return Object.values(v).map(plainTextOf).join('')
      return String(v)
    }

    /** 行式字段：label+说明 左，控件 右（行高 44）；wide = 控件独占一行（纵向堆叠） */
    const Row = ({ label, help, children, wide }) =>
      h('div', { className: `bf-row${wide ? ' bf-row-wide' : ''}` },
        h('div', { className: 'bf-row-main' },
          h('div', { className: 'bf-row-label' }, label),
          help ? h('div', { className: 'bf-row-help' }, help) : null,
        ),
        h('div', { className: `bf-row-ctl${wide ? ' wide' : ''}` }, children),
      )

    function ChipsInput({ values, onChange, placeholder }) {
      const [draft, setDraft] = React.useState('')
      const add = () => {
        const v = draft.trim()
        if (!v) return
        if (!values.includes(v)) onChange([...values, v])
        setDraft('')
      }
      return h('div', { className: 'bf-chips' },
        values.map((v) => h('span', { className: 'bf-tag bf-tag-edit', key: v }, v,
          h('button', { 'aria-label': `删除 ${v}`, onClick: () => onChange(values.filter((x) => x !== v)) }, '×'),
        )),
        h('input', {
          className: 'bf-tag-add', value: draft, placeholder: placeholder || '+ 添加',
          'aria-label': placeholder || '添加一项', style: { width: 96 },
          onChange: (e) => setDraft(e.target.value),
          onKeyDown: (e) => { if (e.key === 'Enter') add() },
          onBlur: add,
        }),
      )
    }

    /** V7-D5：吉祥物。纯装饰时不带 alt（读屏直接跳过） */
    function Mascot({ lg, alt }) {
      if (!MASCOT_URI) return null
      return h('img', {
        className: 'bf-mascot' + (lg ? ' lg' : ''), src: MASCOT_URI,
        alt: alt || '', 'aria-hidden': alt ? undefined : 'true', draggable: false,
      })
    }

    function EmptyState({ title, text, children, mascot, icon }) {
      return h('div', { className: 'bf-empty' },
        mascot ? h('div', { className: 'bf-empty-mascot' }, h(Mascot, { lg: true })) : null,
        /* viewBox 是 16、显示 40px，描边要按 16/40 缩到 .6，否则会变成粗描边 */
        icon ? h('div', { className: 'bf-empty-ic' }, h(Icon, { name: icon, size: 40, strokeWidth: .6 })) : null,
        title ? h('div', { className: 'bf-empty-title' }, title) : null,
        text ? h('div', null, text) : null,
        children ? h('div', { className: 'bf-empty-actions' }, children) : null,
      )
    }

    /** 扫码登录抽屉：Escape 关闭 + 初焦点 + 焦点陷阱 + 背景滚动锁 */
    function LoginModal({ onClose, onLoggedIn }) {
      const [st, setSt] = React.useState({ qrUrl: '', qrImage: '', state: '生成二维码…' })
      const boxRef = React.useRef(null)
      const start = React.useCallback(async () => {
        setSt((s) => ({ ...s, qrUrl: '', state: '生成二维码…' }))
        try {
          const r = await apiPost('/login/start')
          if (r.ok) setSt({ qrUrl: r.url, qrImage: r.qrImage || '', state: '等待扫码…' })
          else setSt((s) => ({ ...s, state: '失败：' + (r.error || '未知') }))
        } catch (e) { setSt((s) => ({ ...s, state: '失败：' + String(e?.message ?? e) })) }
      }, [])
      React.useEffect(() => { start() }, [start])
      React.useEffect(() => {
        if (!st.qrUrl) return undefined
        let dead = false
        const t = setInterval(async () => {
          try {
            const r = await apiGet('/login/poll')
            if (dead) return
            const msg = r.state === 'waiting' ? '等待扫码…'
              : r.state === 'scanned' ? '已扫码，请在手机上点确认'
                : r.state === 'ok' ? '✅ 登录成功'
                  : r.state === 'expired' ? '二维码已过期，请重新生成'
                    : (r.message || r.state)
            setSt((s) => ({ ...s, state: msg }))
            if (r.state === 'ok') { clearInterval(t); onLoggedIn?.() }
            if (r.state === 'expired') { clearInterval(t); setSt((s) => ({ ...s, qrUrl: '' })) }
          } catch { /* 下一轮再试 */ }
        }, 2000)
        return () => { dead = true; clearInterval(t) }
      }, [st.qrUrl, onLoggedIn])
      React.useEffect(() => {
        const body = typeof document !== 'undefined' ? document.body : null
        const prevOverflow = body && body.style ? body.style.overflow : undefined
        if (body && body.style) body.style.overflow = 'hidden'
        try { boxRef.current?.focus?.() } catch { /* 忽略 */ }
        const onKey = (e) => {
          if (e.key === 'Escape') { onClose?.(); return }
          if (e.key !== 'Tab' || !boxRef.current || !document.querySelectorAll) return
          const nodes = boxRef.current.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')
          if (!nodes.length) return
          const first = nodes[0]
          const last = nodes[nodes.length - 1]
          if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
          else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
        }
        document.addEventListener('keydown', onKey)
        return () => {
          document.removeEventListener('keydown', onKey)
          if (body && body.style) body.style.overflow = prevOverflow || ''
        }
      }, [onClose])
      return h('div', {
        className: 'bf-modal-mask',
        onClick: (e) => { if (e.target === e.currentTarget) onClose?.() },
      },
        h('div', {
          className: 'bf-modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'bf-login-title',
          tabIndex: -1, ref: boxRef,
        },
          h('div', { className: 'bf-modal-title', id: 'bf-login-title' }, '扫码登录小号'),
          st.qrUrl
            ? h('img', {
                src: st.qrImage || ('https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=' + encodeURIComponent(st.qrUrl)),
                alt: '登录二维码',
              })
            : h('div', { className: 'bf-modal-state' },
                h('div', { className: 'bf-empty-mascot' }, h(Mascot, { lg: true })),
                '点击「生成二维码」开始'),
          h('div', { className: 'bf-modal-state' }, st.state),
          h('div', { className: 'bf-modal-actions' },
            h(Btn, { small: true, onClick: start }, st.qrUrl ? '重新生成' : '生成二维码'),
            h(Btn, { small: true, variant: 'ghost', onClick: onClose }, '关闭'),
          ),
        ),
      )
    }

    /* ─── 确认对话框（2026-12-03）：替换 7 处原生 window.confirm ───
     * 原生 confirm 与面板质感有落差、不能样式化、也不走宿主主题。这里复用 LoginModal 的
     * 「Escape 关闭 + 初焦点 + 焦点陷阱 + 背景滚动锁」实现，做成命令式：`await askConfirm({...})`。
     * ConfirmHost 没挂载时（极端情况）退回原生 confirm —— 绝不静默当作「已确认」。 */
    const confirmBus = { listener: null }
    const askConfirm = (opts) => new Promise((resolve) => {
      const o = typeof opts === 'string' ? { text: opts } : (opts || {})
      if (confirmBus.listener) { confirmBus.listener({ ...o, resolve }); return }
      // eslint-disable-next-line no-restricted-globals
      resolve(typeof window !== 'undefined' && typeof window.confirm === 'function' ? !!window.confirm(o.text || '') : false)
    })
    function ConfirmHost() {
      const [cur, setCur] = React.useState(null)
      React.useEffect(() => {
        confirmBus.listener = (o) => setCur(o)
        return () => { confirmBus.listener = null }
      }, [])
      return cur ? h(ConfirmModal, { ...cur, onClose: () => setCur(null) }) : null
    }
    function ConfirmModal({ title, text, confirmText = '确认', danger, resolve, onClose }) {
      const boxRef = React.useRef(null)
      const finish = (v) => { try { resolve?.(v) } catch { /* 忽略 */ } onClose?.() }
      React.useEffect(() => {
        const body = typeof document !== 'undefined' ? document.body : null
        const prevOverflow = body && body.style ? body.style.overflow : undefined
        if (body && body.style) body.style.overflow = 'hidden'
        try { boxRef.current?.focus?.() } catch { /* 忽略 */ }
        const onKey = (e) => {
          if (e.key === 'Escape') { finish(false); return }
          if (e.key !== 'Tab' || !boxRef.current || !document.querySelectorAll) return
          const nodes = boxRef.current.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')
          if (!nodes.length) return
          const first = nodes[0]
          const last = nodes[nodes.length - 1]
          if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
          else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
        }
        document.addEventListener('keydown', onKey)
        return () => {
          document.removeEventListener('keydown', onKey)
          if (body && body.style) body.style.overflow = prevOverflow || ''
        }
      }, [onClose])
      return h('div', {
        className: 'bf-modal-mask',
        onClick: (e) => { if (e.target === e.currentTarget) finish(false) },
      },
        h('div', {
          className: 'bf-modal', role: 'alertdialog', 'aria-modal': 'true',
          'aria-labelledby': 'bf-confirm-title', tabIndex: -1, ref: boxRef,
        },
          h('div', { className: 'bf-modal-title', id: 'bf-confirm-title' }, title || '请确认'),
          h('div', { className: 'bf-modal-state', style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, text),
          h('div', { className: 'bf-modal-actions' },
            h(Btn, { small: true, variant: 'ghost', onClick: () => finish(false) }, '取消'),
            h(Btn, { small: true, variant: danger ? 'danger' : 'primary', onClick: () => finish(true) }, confirmText),
          ),
        ),
      )
    }

    /* ═══════════════════════ §4 记录（活动 + 日报，v5） ═══════════════════════
     * v4 的「活动（生命周期 / 时间线 / 判重表）」与独立「日报」页合并：
     *  - 动态：按天分组、一轮一组、一条视频一行；默认只展开最近一轮 + 它的第一条；
     *  - 报告：左列表右正文；每轮摘要右侧就是「本轮报告」；
     *  - 判重表不再单列：搜 BV 号即得，「看过」是一个筛选项（/seen 接口不动）。 */

    /** 类型筛选（v4 的 9 个收成 7 个） */
    const ACT_FILTERS = [
      ['all', '全部'], ['view', '看过'], ['comment', '评论'], ['proactive', '接话'],
      ['reply-in', '收到回复'], ['like', '点赞'], ['dynamic', '动态'],
    ]

    const flattenActivityEvents = (actData) => {
      const out = []
      for (const day of (actData?.days || [])) {
        for (const round of (day.rounds || [])) {
          for (const item of (round.items || [])) {
            for (const e of (item.events || [])) {
              out.push({
                ...e, bvid: item.bvid || e.bvid || '', title: item.title || '', author: item.author || '',
                // 带上这条视频的回复状态，今日页「最近说的」才能标 已回复 / 待回
                pending: Number((item.stage || {}).pendingReply) || 0, replied: !!(item.stage || {}).repliedBack,
              })
            }
          }
        }
      }
      return out
    }

    const roundActionCounts = (round) => {
      const n = { view: 0, like: 0, comment: 0, reply: 0, proactive: 0, scan: 0, dynamic: 0, skip: 0 }
      for (const it of (round?.items || [])) {
        const s = it.stage || {}
        if (s.viewed) n.view++
        if (s.liked) n.like++
        if (s.commented) n.comment++
        if (s.replies) n.reply += s.replies
        if (s.proactive) n.proactive += s.proactive
        if (s.scanned) n.scan++
        if (s.dynamic) n.dynamic++
        if (it.skipped) n.skip++
      }
      return n
    }

    /** 今天它说过的话（本地时区分桶，避免 UTC 漂移）：评论 / 接话 / 动态混排，新的在前 */
    const saidToday = (actData, limit = 4) => {
      const today = dayKeyOf()
      return flattenActivityEvents(actData)
        .filter((e) => e.t && e.text && dayKeyOf(e.t) === today
          && (e.type === 'comment' || e.type === 'dynamic' || (e.type === 'reply-out' && e.kind === 'proactive')))
        .sort((a, b) => String(b.t || '').localeCompare(String(a.t || '')))
        .slice(0, limit)
    }

    /* ─── 记录 · 动态：一条视频 ─── */
    /** 一条视频的事件读法（只读账本事件；stage 是同一份数据的派生，事件缺字段时兜底） */
    const itemView = (item) => {
      const evs = item.events || []
      return {
        evs,
        comments: evs.filter((e) => e.type === 'comment'),
        scans: evs.filter((e) => e.type === 'reply-scan'),
        dyn: evs.find((e) => e.type === 'dynamic'),
        s: item.stage || {},
      }
    }

    const itemMatches = (item, f) => {
      if (f === 'all') return true
      if (item.skipped) return false
      const { evs, comments, dyn, s } = itemView(item)
      if (f === 'view') return !!s.viewed || evs.some((e) => e.type === 'view')
      if (f === 'comment') return comments.length > 0
      if (f === 'proactive') return (Number(s.proactive) || 0) > 0 || evs.some((e) => e.type === 'reply-out' && e.kind === 'proactive')
      if (f === 'reply-in') return (Number(s.replies) || 0) > 0 || evs.some((e) => e.type === 'reply-in')
      if (f === 'like') return !!s.liked
      if (f === 'dynamic') return !!s.dynamic || !!dyn
      return false
    }

    /** 阶段轨 5 站：v4 的 7 站里「刷到」和「看」记的是同一时刻，合成一站；接话改为标签 + 对话行 */
    function StageRail({ item }) {
      const { evs, comments } = itemView(item)
      const t0 = (type) => { const e = evs.find((x) => x.type === type); return e ? e.t : '' }
      const rin = evs.find((x) => x.type === 'reply-in')
      const rout = evs.find((x) => x.type === 'reply-out')
      /* 原始账本时间是 ISO 串，必须过一次 hhmm 才是「08:26」；无效值退回空，不把整条 ISO 甩到界面上 */
      const hm = (t) => (t ? hhmm(t) : '')
      const rows = [['看', hm(t0('view'))], ['赞', hm(t0('like'))], ['评', comments[0] ? hm(comments[0].t) : ''],
        ['被回复', rin ? hm(rin.t) : ''], ['已回', rout ? hm(rout.t) : '']]
      let last = -1
      rows.forEach((r, i) => { if (r[1]) last = i })
      return h('div', { className: 'bf-stages', style: { '--n': String(rows.length) }, 'aria-label': '这条视频走到了哪一步' },
        rows.map((r, i) => h('div', { key: r[0], className: 'bf-stage' + (r[1] ? ' done' : '') },
          h('b'), h('span', null, r[0]), h('em', null, r[1] || (i <= last ? '—' : '')))))
    }

    const Msg = ({ mine, who, text, t, extra }) =>
      h('div', { className: 'bf-msg' + (mine ? ' mine' : '') },
        h('span', { className: 'bf-msg-who' }, who || '对方'),
        h('span', { className: 'bf-msg-t' }, text),
        extra || null,
        h('span', { className: 'bf-msg-time' }, hhmm(t) || ''))

    /** 接话扫描的人话读法：「扫了几条、接了谁那句、为什么」 */
    const scanLine = (sc) => {
      if (!sc || typeof sc !== 'object') return ''
      const cands = Array.isArray(sc.candidates) ? sc.candidates : []
      const posted = sc.decision === 'posted'
      if (!cands.length && !posted) return ''
      if (!posted) return '接话扫描：扫了 ' + cands.length + ' 条候选，都没接' + (sc.reason ? '（' + sc.reason + '）' : '')
      const want = sc.postedRpid ?? sc.targetRpid
      const chosen = cands.find((c) => c && c.rpid === want) || cands.find((c) => c && c.verdict === '接') || cands[0]
      return '接话扫描：扫了 ' + cands.length + ' 条候选，接了' + (chosen && chosen.user ? '「' + chosen.user + '」那句' : '一句')
        + (chosen && chosen.why ? '（' + chosen.why + '）' : '')
    }

    /** 一条视频一行：收起时只看「标题 + 做了什么」，展开才看过程；BV / rpid / 来源收在「详情」里 */
    const VideoRow = React.memo(function VideoRow({ item, day, open, tech, invisibleRpids, onToggle, onTech }) {
      const { evs, comments, scans, dyn, s } = itemView(item)
      const invisible = (rpid) => rpid != null && invisibleRpids && invisibleRpids.includes(Number(rpid))
      const pend = Number(s.pendingReply) || 0
      const replied = !!s.repliedBack || comments.some((c) => evs.some((e) => e.type === 'reply-out' && e.parent === c.rpid))
      const inv = comments.some((c) => invisible(c.rpid))
      const tags = []
      if ((Number(s.proactive) || 0) > 0) tags.push(h(Tag, { key: 'p', kind: 'cmt' }, '接话' + (Number(s.proactive) > 1 ? ' ' + s.proactive : '')))
      if (comments.length) {
        tags.push(h(Tag, { key: 'c', kind: 'cmt' }, '评'))
        if (inv) tags.push(h(Tag, { key: 'i', kind: 'err' }, '不可见'))
        else if (pend) tags.push(h(Tag, { key: 'w', kind: 'warn' }, '待回 ' + pend))
        else if (replied) tags.push(h(Tag, { key: 'r', kind: 'rep' }, '已回复'))
      }
      if (s.liked) tags.push(h(Tag, { key: 'l', kind: 'like' }, '赞'))
      if (s.dynamic || dyn) tags.push(h(Tag, { key: 'd', kind: 'like' }, '动态'))
      const viewEv = evs.find((e) => e.type === 'view')
      let body = null
      if (open) {
        const rpids = comments.map((c) => c.rpid).filter(Boolean)
        body = h('div', { className: 'bf-vbody' },
          h(StageRail, { item }),
          evs.map((e, i) => {
            if (e.type === 'comment') {
              return h(Msg, { key: i, mine: true, who: '我', text: e.text || '（正文未存档）', t: e.t,
                extra: invisible(e.rpid) ? h(Tag, { kind: 'err' }, '发出后不可见') : null })
            }
            if (e.type === 'reply-in') return h(Msg, { key: i, who: e.from, text: e.text, t: e.t })
            if (e.type === 'reply-out') return h(Msg, { key: i, mine: true, who: e.kind === 'proactive' ? '接话' : '我', text: e.text, t: e.t })
            if (e.type === 'dynamic') return h(Msg, { key: i, mine: true, who: '动态', text: e.text, t: e.t })
            return null
          }),
          scans.map((sc, i) => { const line = scanLine(sc); return line ? h('div', { className: 'bf-scan-note', key: 's' + i }, line) : null }),
          h('div', { className: 'bf-vfoot' },
            h('a', { className: 'bf-link', href: 'https://www.bilibili.com/video/' + item.bvid, target: '_blank', rel: 'noreferrer' },
              '打开视频', h(Icon, { name: 'ext', size: 12 })),
            h('button', { className: 'bf-link', onClick: onTech, 'aria-expanded': !!tech }, tech ? '收起详情' : '详情')),
          tech
            ? h('div', { className: 'bf-vtech' },
                h('span', null, 'BV ' + (item.bvid || '—')),
                h('span', null, '评论 rpid ' + (rpids.join(' / ') || '未取到')),
                item.source ? h('span', null, '来源 ' + (SRC_LABEL[item.source] || item.source)) : null,
                item.grade ? h('span', null, '判定 ' + (GRADE_TEXT[item.grade] || item.grade)) : null,
                viewEv ? h('span', null, (day || '') + ' ' + (hhmm(viewEv.t) || '') + ' 看过') : null,
                item.flags && item.flags.fromReport ? h('span', null, '部分事件据报告回填') : null)
            : null,
        )
      }
      return h('article', { className: 'bf-v', 'data-bvid': item.bvid || '', 'data-open': open ? 'true' : 'false' },
        h('button', { className: 'bf-vsum', onClick: onToggle, 'aria-expanded': !!open },
          h('span', { className: 'bf-chev', 'aria-hidden': 'true' }, '›'),
          h('span', { className: 'bf-vtitle' }, item.title || item.bvid || '（标题未存档）',
            item.grade ? h(GradeBadge, { grade: item.grade }) : null),
          h('span', { className: 'bf-rowc' }, tags)),
        h('div', { className: 'bf-vmeta' },
          [item.author, item.views ? fmtNum(item.views) + '播放' : '', item.duration ? fmtClock(item.duration) : '']
            .filter(Boolean).join(' · ')),
        body)
    })

    /** 一轮一组：摘要行 = 时间 + 来源 + 计数 + 「本轮报告」 */
    function RoundGroup({ round, day, dayLabel, rKey, items, invisibleRpids, st, onUi }) {
      const open = !!st.rounds[rKey]
      const skipOpen = !!st.skip[rKey]
      const c = roundActionCounts({ items })
      /* V7-L4：计数改成「数字 14px/600 + 标签 11px」，0 的项不占位 */
      const rnums = [['看', c.view], ['赞', c.like], ['评', c.comment], ['接话', c.proactive], ['动态', c.dynamic]]
        .filter(([k, n]) => k === '看' || n > 0)
      const meta = [dayLabel, round.sourceLabel ? '来源 ' + round.sourceLabel : ''].filter(Boolean).join(' · ')
      const toggle = () => onUi({ rounds: { ...st.rounds, [rKey]: !open } })
      const normal = items.filter((it) => !it.skipped)
      const skipped = items.filter((it) => it.skipped)
      return h('section', { className: 'bf-round', 'data-round': String(round.id || rKey), 'data-open': open ? 'true' : 'false' },
        h('div', {
          className: 'bf-rsum', role: 'button', tabIndex: 0, 'aria-expanded': !!open,
          onClick: (e) => { if (e.target.closest('button')) return; toggle() },
          onKeyDown: (e) => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle() }
          },
        },
          h('span', { className: 'bf-chev', 'aria-hidden': 'true' }, '›'),
          h('span', { className: 'bf-rtime' }, (hhmm(round.startedAt) || '—') + ' 这一轮'),
          h('span', { className: 'bf-rmeta' }, meta),
          h('span', { className: 'bf-rnums' }, rnums.map(([k, n]) =>
            h('span', { className: 'bf-rnum', key: k }, h('b', null, String(n)), h('i', null, k)))),
          h(Sp),
          h('button', { className: 'bf-link', onClick: (e) => { e.stopPropagation(); st.onReport(day.date) } }, '本轮报告')),
        open
          ? [
              normal.map((item) => {
                const iKey = rKey + ':' + (item.bvid || '')
                return h(VideoRow, {
                  key: iKey, item, day: day.date, invisibleRpids,
                  open: !!st.open[iKey], tech: !!st.tech[iKey],
                  onToggle: () => st.onToggle('open', iKey), onTech: () => st.onToggle('tech', iKey),
                })
              }),
              skipped.length
                ? h('div', { key: 'skip' },
                    h('button', {
                      className: 'bf-link bf-skiptoggle',
                      onClick: () => onUi({ skip: { ...st.skip, [rKey]: !skipOpen } }),
                    }, '跳过 ' + skipped.length + ' 条 ' + (skipOpen ? '‹' : '›')),
                    skipOpen ? h('ul', { className: 'bf-skiplist' }, skipped.map(skipItem)) : null)
                : null,
            ]
          : null)
    }

    /** 跳过的视频：标题 + 为什么跳 */
    const skipItem = (sp, i) => h('li', { key: sp.bvid || i },
      h('span', { className: 't' }, sp.title || sp.bvid),
      h('span', null, '· ' + ((sp.skipped || {}).reason || '')))

    /* ─── 记录 · 报告：Markdown 渲染 ───
     * 只覆盖日报/归档实际会用到的子集：标题、段落、无序列表、表格、引用、代码块、粗体、行内代码、链接。
     * 纪律：先转义再拼标签，报告正文里的 HTML 一律当文本（out/ 下的文件由 Agent 写，不能当可信 HTML）。
     * 标题从 h2 起（h1 降为 h2.bf-md-h1），保证整页只有吸顶栏那一个 h1。 */
    const MD_ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }
    /** 代码块只做纯文本转义，不解析行内语法 */
    const mdEsc = (s) => String(s).replace(/[&<>"]/g, (c) => MD_ESC[c])
    const mdInline = (s) => String(s).replace(/[&<>"]/g, (c) => MD_ESC[c])
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>')

    function Markdown({ text }) {
      const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n')
      const out = []
      let list = null
      let table = null
      let code = null
      const endList = () => { if (list) { out.push('<ul>' + list.join('') + '</ul>'); list = null } }
      const endTable = () => { if (table) { out.push('<table>' + table.join('') + '</table>'); table = null } }
      const endBlocks = () => { endList(); endTable() }
      for (const line of lines) {
        if (/^```/.test(line)) {
          if (code === null) { endBlocks(); code = [] } else { out.push('<pre><code>' + mdEsc(code.join('\n')) + '</code></pre>'); code = null }
          continue
        }
        if (code !== null) { code.push(line); continue }
        const h = /^(#{1,4})\s+(.*)$/.exec(line)
        if (h) {
          endBlocks()
          const lv = h[1].length
          out.push(lv === 1 ? '<h2 class="bf-md-h1">' + mdInline(h[2]) + '</h2>' : '<h' + (lv + 1) + '>' + mdInline(h[2]) + '</h' + (lv + 1) + '>')
          continue
        }
        if (/^\s*\|/.test(line)) {
          endList()
          const cells = line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())
          if (cells.every((c) => /^:?-{2,}:?$/.test(c))) continue   // 表头分隔行
          const tag = table === null ? 'th' : 'td'
          table = table || []
          table.push('<tr>' + cells.map((c) => '<' + tag + '>' + mdInline(c) + '</' + tag + '>').join('') + '</tr>')
          continue
        }
        if (/^\s*[-*]\s+/.test(line)) {
          endTable()
          ;(list = list || []).push('<li>' + mdInline(line.replace(/^\s*[-*]\s+/, '')) + '</li>')
          continue
        }
        endBlocks()
        if (/^\s*>\s?/.test(line)) { out.push('<blockquote>' + mdInline(line.replace(/^\s*>\s?/, '')) + '</blockquote>'); continue }
        if (/^\s*-{3,}\s*$/.test(line)) { out.push('<hr>'); continue }
        if (line.trim()) out.push('<p>' + mdInline(line) + '</p>')
      }
      if (code !== null) out.push('<pre><code>' + mdEsc(code.join('\n')) + '</code></pre>')
      endBlocks()
      return h('div', { className: 'bf-md', dangerouslySetInnerHTML: { __html: out.join('') } })
    }

    /* ─── 记录 · 报告：左列表右正文 ─── */
    function ReportsView({ initial, day, onDay }) {
      const listHook = usePoll(React.useCallback(() => apiGet('/reports'), []), 60000)
      const list = listHook.data || (initial || {}).list || {}
      const days = list.days || []
      const digests = list.digests || []
      const hasOverlay = !!list.overlay
      const first = days[0] || (hasOverlay ? 'overlay' : (digests[0] || null))
      const current = day || first
      const docHook = usePoll(
        React.useCallback(() => apiGet('/report?day=' + encodeURIComponent(current || 'overlay')), [current]),
        60000,
      )
      const text = docHook.data?.text != null ? docHook.data.text : ((initial || {}).text || '')
      /* V6-P3：列表首屏骨架（服务端给了 initial 就不闪） */
      if (!listHook.data && !listHook.error && !initial) {
        return h('div', { className: 'bf-split', 'aria-busy': 'true' },
          h('div', { className: 'bf-skel bf-skel-side' }),
          h('div', { className: 'bf-skel bf-skel-side' }))
      }
      const item = (key, label, meta) => h('button', {
        key, className: 'bf-list-btn', 'aria-current': String(current === key), onClick: () => onDay && onDay(key),
      }, h('span', { className: 'bf-mono', style: { flex: '0 0 auto' } }, '·'),
        h('span', { className: 'l' }, label), meta ? h('span', { className: 'm' }, meta) : null)

      const left = h(Card, null,
        h('div', { className: 'bf-card-head' },
          h('span', { className: 'bf-card-title' }, '报告'),
          h('span', { className: 'bf-card-note' }, (days.length + digests.length + (hasOverlay ? 1 : 0)) + ' 个文件'),
        ),
        h('div', { className: 'bf-list' },
          days.map((d) => item(d, d + '.md', '日报')),
          digests.length ? h('div', { className: 'bf-list-sep' }, '月度归档') : null,
          digests.map((d) => item(d, 'digest/' + d + '.md', '归档')),
          hasOverlay ? item('overlay', 'headless-overlay.yml', '诊断') : null,
          !days.length && !digests.length && !hasOverlay ? h('div', { className: 'bf-note' }, '还没有日报') : null,
        ),
      )
      const title = current === 'overlay' ? 'headless-overlay.yml' : '日报 ' + (current || '—')
      const right = h(Card, null,
        h('div', { className: 'bf-card-head' },
          h('span', { className: 'bf-card-title' }, title),
          h('span', { className: 'bf-card-note' }, text ? text.length + ' 字符' : ''),
          h(Sp),
          h(Btn, { small: true, variant: 'ghost', onClick: () => docHook.refresh() }, T.refresh),
        ),
        text ? h(Markdown, { text }) : h(EmptyState, { icon: 'list', title: '这份报告是空的', text: '这份报告没有正文（或还没取到）。' }),
      )
      return h('div', { className: 'bf-split' }, left, right)
    }

    /** 记录页：动态 | 报告。筛选 / 搜索 / 展开状态由 ConsolePage 持有（切页签回来不丢）。 */
    function RecordsPage({ data, view: viewProp, onView, initial, target, ui, onUi, invisible, fetchError, reportDay, onReportDay, loading, onRun, runBusy, runBlocked }) {
      const view = viewProp || 'feed'
      const days = data?.days || []
      const invisibleRpids = React.useMemo(() => (Array.isArray(invisible) ? invisible : []).map((x) => Number(x && x.rpid)).filter(Number.isFinite), [invisible])
      const uiRef = React.useRef(ui)
      uiRef.current = ui
      const patch = React.useCallback((p) => onUi({ ...(uiRef.current || {}), ...p }), [onUi])

      const all = React.useMemo(() => {
        const out = []
        days.forEach((day, di) => {
          (day.rounds || []).forEach((round, ri) => {
            const rKey = 'r' + di + '_' + ri
            // ⚠️ 行首必须以 ; 开头：上一行没有分号，`(` 会被解析成对上一行结果的函数调用
            ;(round.items || []).forEach((item) => out.push({ day, round, rKey, iKey: rKey + ':' + (item.bvid || ''), item }))
          })
        })
        return out
      }, [days])
      const firstRound = all.length ? all[0].rKey : ''
      const firstItem = all.length ? all[0].iKey : ''

      /* 状态合并顺序：持久化的（主人操作过的）> 深链目标 > 默认值 */
      const saved = ui || {}
      const st = {
        filter: saved.filter || (target && target.filter) || 'all',
        q: saved.q || '',
        open: { ...(saved.open || {}) }, rounds: { ...(saved.rounds || {}) },
        skip: { ...(saved.skip || {}) }, tech: { ...(saved.tech || {}) },
      }
      if (target && target.bvid) {
        all.forEach((x) => { if (x.item.bvid === target.bvid) { st.open[x.iKey] = true; st.rounds[x.rKey] = true } })
      }
      if (st.rounds[firstRound] === undefined && !saved.rounds) st.rounds[firstRound] = true
      if (st.open[firstItem] === undefined && !saved.open && !target) st.open[firstItem] = true

      const q = st.q.trim().toLowerCase()
      const hit = (x) => itemMatches(x.item, st.filter)
        && (!q || [x.item.title, x.item.author, x.item.bvid].some((v) => String(v || '').toLowerCase().includes(q)))
      /* 搜索 / 筛选命中的轮要自动拉开，否则结果藏在收起的轮里看不见；主人手动收起过的（false）不强行拉开 */
      if (st.filter !== 'all' || q) {
        all.forEach((x) => { if (hit(x) && st.rounds[x.rKey] === undefined) st.rounds[x.rKey] = true })
      }
      const counts = {}
      for (const [k] of ACT_FILTERS) counts[k] = k === 'all' ? all.length : all.filter((x) => itemMatches(x.item, k)).length
      const shown = all.filter(hit)

      st.onReport = onReportDay
      st.onToggle = (bag, key) => patch({ [bag]: { ...st[bag], [key]: !st[bag][key] } })

      const seg = h('div', { className: 'bf-seg', role: 'tablist', 'aria-label': '记录视图' },
        REC_VIEWS.map(([k, label]) =>
          h('button', { key: k, role: 'tab', 'aria-selected': String(view === k), onClick: () => onView && onView(k) }, label)))
      const tools = h('div', { className: 'bf-tools' }, seg, h(Sp),
        view === 'feed'
          ? h('div', { style: { width: 260 } }, h(SearchInput, { value: st.q, onChange: (v) => patch({ q: v }), placeholder: '搜标题 / UP 主 / BV 号', ariaLabel: '搜索记录' }))
          : null)

      if (view === 'reports') {
        return h('div', null, tools, h(ReportsView, { initial: initial && initial.reports, day: reportDay, onDay: onReportDay }))
      }

      /* V6-P3：还没拿到活动数据时先给骨架，别一上来就摆「还没有活动记录」 */
      if (loading) {
        return h('div', null, tools, h('div', { 'aria-busy': 'true' },
          h('div', { className: 'bf-skel bf-skel-sec' }),
          [0, 1, 2, 3].map((i) => h('div', { key: i, className: 'bf-skel bf-skel-row' }))))
      }

      let body = null
      if (!days.length) {
        body = fetchError
          ? h('div', { className: 'bf-banner error', role: 'alert' }, h('span', null, '活动数据读取失败：' + fetchError))
          : h(Card, null, h(EmptyState, { mascot: true, title: '还没有活动记录',
              text: '跑一轮值班后，它看过的每条视频、说过的每句话都会出现在这里。',
              children: onRun ? h(Btn, {
                variant: 'primary', onClick: onRun,
                disabled: !!runBlocked.length || !!runBusy,
                title: runBlocked.length ? '暂不可用：' + runBlocked.join('、') : '按当前配置跑一轮值班',
                'aria-disabled': !!runBlocked.length, 'aria-busy': runBusy ? 'true' : undefined,
              }, h('span', { className: runBusy ? 'bf-spin' : '', style: { display: 'inline-flex' } },
                h(Icon, { name: runBusy ? 'spin' : 'play' })), runBusy ? '启动中…' : T.run) : null,
            }))
      } else if (!shown.length) {
        body = h(Card, null, h(EmptyState, {
          icon: 'search',
          title: q ? '没有匹配的记录' : '这个筛选下还没有记录',
          text: q ? '换个关键词，或清空搜索。' : '换个类型看看。',
          children: h(Btn, { small: true, variant: 'ghost', onClick: () => patch({ filter: 'all', q: '' }) }, '清空筛选'),
        }))
      } else {
        body = []
        let lastDay = null
        days.forEach((day, di) => {
          const label = relDayLabel(day.date)
          const groups = []
          ;(day.rounds || []).forEach((round, ri) => {
            const rKey = 'r' + di + '_' + ri
            const items = shown.filter((x) => x.rKey === rKey).map((x) => x.item)
            if (items.length) groups.push(h(RoundGroup, { key: rKey, round, day, dayLabel: label, rKey, items, invisibleRpids, st, onUi: patch }))
          })
          if (!groups.length) return
          if (label !== lastDay) {
            body.push(h('div', { className: 'bf-daysep', key: 'd' + di }, label, h('span', { className: 'bf-note' }, day.date)))
            lastDay = label
          }
          /* V7-L3：每天一条独立时间轴，日期分隔行不被竖线穿过 */
          body.push(h('div', { className: 'bf-tl', key: 'tl' + di }, groups))
        })
      }

      return h('div', null, tools,
        h('div', { className: 'bf-chips', role: 'group', 'aria-label': '按类型筛选' },
          ACT_FILTERS.map(([k, label]) => h('button', {
            key: k, className: 'bf-chipbtn', 'aria-pressed': String(st.filter === k),
            /* V6-P0：0 计数只降透明度不隐藏——筛选器少一个 chip 会让人以为功能没了 */
            'data-zero': counts[k] === 0 ? 'true' : undefined,
            onClick: () => patch({ filter: k }),
          }, label + ' ' + counts[k]))),
        h('div', { className: 'bf-note', style: { marginTop: 8 } },
          '视频 ' + all.length + ' 个' + (q || st.filter !== 'all' ? ' · 筛选后 ' + shown.length + ' 个' : '')),
        /* V7-L3：时间轴只在有轮次时画（空态/错误态不套 .bf-tl，避免一条孤零零的竖线） */
        body)
    }

    /** 「今天 / 昨天 / 10-30 周四」 */
    const WEEKDAY_CN = '日一二三四五六'
    const relDayLabel = (date) => {
      const t = dayKeyOf(), y = dayKeyOf(Date.now() - 86400_000)
      if (!date) return ''
      if (date === t) return '今天'
      if (date === y) return '昨天'
      const d = new Date(date + 'T00:00:00')
      if (Number.isNaN(d.getTime())) return String(date)
      return String(date).slice(5) + ' 周' + WEEKDAY_CN[d.getDay()]
    }

    /* ═══════════════════════ §5 配置（人设 + 设置，v5） ═══════════════════════
     * v4 的「设置（3 子页签）」与独立「人设」页合并：左侧 5 组常驻，点哪组只看哪组；
     * 人设组下再分 人设卡 / 素材库 / 质量，体检 / 注入 / 换卡对比 / 高级都收进「质量」。 */

    function ModelFields({ draft, onChange, models, onFollow }) {
      const md = models?.data || null
      const loading = !md
      const eff = md?.effective || null
      const providers = md?.providers || []
      const modelsByProvider = md?.models || {}
      const efforts = md?.reasoningEfforts || []
      const warnings = md?.warnings || []
      const provider = draft.modelProvider || ''
      const model = draft.modelName || ''
      const providerModels = provider ? (modelsByProvider[provider] || []) : []

      const providerOptions = [['', '跟随默认（不指定）'], ...providers.map((p) => [p.id, p.name || p.id])]
      if (provider && !providers.some((p) => p.id === provider)) providerOptions.push([provider, `${provider}（目录里没有）`])
      const modelOptions = [[
        '', provider ? (providerModels.length ? '跟随默认（自动选）' : '该 provider 没有可用模型') : '先选 provider',
      ], ...providerModels.map((m) => [m.id, m.name || m.id])]
      if (model && !providerModels.some((m) => m.id === model)) modelOptions.push([model, `${model}（目录里没有）`])
      const effortOptions = [['', '默认'], ...efforts.map((x) => [x.id, x.name || x.id])]

      return h(Group, { title: '模型', note: '只影响值班轮（headless 会话），不影响当前对话。' },
        h(Row, {
          label: '当前生效',
          help: loading ? '加载中…' : (eff ? `${eff.provider || '—'} / ${eff.model || '—'}（${eff.mode === 'config' ? '按插件配置' : '跟随当前会话'}）` : '取不到当前会话模型'),
        },
          eff ? h(Pill, { tone: 'ok' }, eff.mode === 'config' ? '插件配置' : '跟随会话') : null,
          eff?.reasoningEffort ? h(Tag, null, `推理 ${eff.reasoningEffort}`) : null,
          eff && eff.mode === 'config'
            ? h(Btn, { small: true, variant: 'ghost', onClick: onFollow }, '改为跟随当前会话')
            : null,
        ),
        h(Row, { label: 'provider', help: '值班轮使用的模型供应商' },
          h(Select, {
            label: '值班轮 provider', value: provider, disabled: loading,
            onChange: (v) => onChange({ modelProvider: v, modelName: '' }), options: providerOptions,
          }),
        ),
        h(Row, {
          label: 'model',
          help: provider && !model ? 'provider 有值但 model 为空：保存后按跟随默认处理' : '留空 = 自动选',
        },
          h(Select, {
            label: '值班轮 model', value: model, disabled: loading || !provider,
            onChange: (v) => onChange({ modelName: v }), options: modelOptions,
          }),
        ),
        h(Row, { label: '推理强度', help: '留空 = 不改值班轮的推理强度' },
          h(Select, {
            label: '推理强度', value: draft.modelReasoningEffort || '', disabled: loading,
            onChange: (v) => onChange({ modelReasoningEffort: v }), options: effortOptions,
          }),
        ),
        warnings.length ? h('div', { className: 'bf-note', style: { marginTop: 6 } }, warnings.join('；')) : null,
      )
    }



    function ConfigPane({ ov, initial, section = 'rhythm', persona, initialPersonaTab, initialPersonaPage }) {
      const cfg = usePoll(React.useCallback(() => apiGet('/config'), []), 30000)
      const cfgData = cfg.data || initial || null
      const models = useModels(section === 'env')
      const diag = useDiagnose()
      /* 人设内容不归配置的运行参数管（唯一编辑入口在左侧「人设」）：
       * personaPrompt **不进 draft**，所以这里既不会显示它、也不会把它写回去
       * ——否则在本页点一次「恢复默认」就会静默清掉人设里设的回滚开关，且用户看不见。 */
      function noPersona(o) {
        const x = { ...(o || {}) }
        delete x.personaPrompt
        return x
      }
      const [draft, setDraft] = React.useState(initial ? noPersona(initial.values) : null)
      React.useEffect(() => { if (cfgData && !draft) setDraft(noPersona(cfgData.values)) }, [cfgData, draft])
      const [msg, setMsg] = React.useState('')
      const [flash, setFlash] = React.useState('')
      const [saving, setSaving] = React.useState(false)
      const [fold, setFold] = React.useState({})
      const isFold = (id) => !!fold[id]
      const setFoldOpen = (id, v) => setFold((p) => ({ ...(p || {}), [id]: v }))
      React.useEffect(() => {
        if (!flash) return undefined
        const t = setTimeout(() => setFlash(''), 3000)
        return () => clearTimeout(t)
      }, [flash])
      /* 人设分组不读 config：配置还没到也能看人设（下方全是配置派生量，必须提前返回）。
       * 同理，其余四组在 draft 到达前也不许先渲染「空表单」——那会让用户以为配置是空的。 */
      if (section === 'persona') {
        return h(PersonaSection, { persona, initial: initialPersonaPage, initialTab: initialPersonaTab, ov })
      }
      if (!draft) {
        return h('div', { 'aria-busy': 'true' },
          h('div', { className: 'bf-skel bf-skel-sec' }),
          [0, 1, 2, 3, 4].map((i) => h('div', { key: i, className: 'bf-skel bf-skel-row' })))
      }

      const setPatch = (patch) => setDraft((prev) => ({ ...(prev || {}), ...patch }))
      const set = (k, v) => setPatch({ [k]: v })
      const save = async () => {
        if (saving) return   // 防连点：本地接口快，但慢盘/杀软下重复提交会写两次覆盖层
        const patch = {}
        for (const k of Object.keys(draft)) {
          if (JSON.stringify(draft[k]) !== JSON.stringify(cfgData?.values?.[k])) patch[k] = draft[k]
        }
        if (!Object.keys(patch).length) { setMsg('没有改动'); return }
        setSaving(true)
        try {
          const r = await apiPost('/config', patch)
          setMsg(r.ok ? '已保存并生效' : `保存失败：${r.error || '未知错误'}`)
          if (r.ok) { setFlash('已保存并生效'); cfg.refresh(); models.refresh?.() }
        } catch (e) {
          // 网络/超时也要有反馈：别把这个 rejection 漏到控制台，页面上什么都不动
          setMsg('保存失败：' + String(e?.message ?? e))
        } finally {
          setSaving(false)
        }
      }
      const dirtyKeys = Object.keys(draft).filter((k) => JSON.stringify(draft[k]) !== JSON.stringify(cfgData?.values?.[k]))
      const resetDefault = async () => {
        if (!await askConfirm({ title: '恢复默认？', text: '会把 ' + dirtyKeys.length + ' 处字段改回默认值（还没保存）。', confirmText: '恢复默认' })) return
        setDraft(noPersona(cfgData?.defaults))
      }
      const followDefault = async () => {
        const patch = { modelProvider: '', modelName: '', modelReasoningEffort: '' }
        setPatch(patch)
        try {
          const r = await apiPost('/config', patch)
          setMsg(r?.ok ? '已跟随当前会话模型' : `保存失败：${r?.error || '未知错误'}`)
          if (r?.ok) setFlash('已跟随当前会话模型')
        } catch (e) { setMsg('保存失败：' + String(e?.message ?? e)) }
        cfg.refresh()
        models.refresh?.()
      }

      /* 值班节奏：自动值班 + 排班方式（谷时窗口 / 固定间隔 / 指定时间）+ 星期多选。
       * 老配置没有新字段 ⇒ 按 windows 渲染（逐屏与旧版一致），因此所有新字段都必须有兜底值。
       * 不新增依赖：复用现有 Switch / Num / Select / Btn / ChipsInput / Row / Group。 */
      const SCHEDULE_MODES = ['windows', 'interval', 'daily']
      const scheduleMode = SCHEDULE_MODES.includes(draft.dutyScheduleMode) ? draft.dutyScheduleMode : 'windows'
      // ⚠️ 不能用 `length ? … : 全选`：空数组是「每天」的合法配置，回填成全选会让「取消最后一个」永远退不回去。
      const activeWeekdays = Array.isArray(draft.dutyWeekdays)
        ? draft.dutyWeekdays.filter((n) => Number.isInteger(n) && n >= 1 && n <= 7)
        : [1, 2, 3, 4, 5, 6, 7]
      const toggleWeekday = (n) => {
        const cur = new Set(activeWeekdays)
        if (cur.has(n)) cur.delete(n)
        else cur.add(n)
        set('dutyWeekdays', [...cur].sort((a, b) => a - b))
      }
      const weekdayRow = h(Row, { label: '星期', help: '只在勾选的星期触发；全部取消勾选 = 每天', wide: true },
        h('div', {
          className: 'bf-weekdays', role: 'group', 'aria-label': '允许触发的星期',
          style: { display: 'flex', gap: 6, flexWrap: 'wrap' },
        }, ['一', '二', '三', '四', '五', '六', '日'].map((name, i) => {
          const n = i + 1
          const on = activeWeekdays.includes(n)
          return h(Btn, {
            key: name, small: true, variant: on ? 'primary' : 'default',
            'aria-pressed': String(on), 'aria-label': `周${name}`,
            onClick: () => toggleWeekday(n),
          }, `周${name}`)
        })))
      const intervalValue = Math.min(1440, Math.max(10, Math.round(Number(draft.dutyIntervalMinutes) || 180)))
      const intervalRows = scheduleMode === 'interval'
        ? [
            h(Row, { key: 'interval', label: '间隔分钟', help: '两轮之间至少隔多少分钟（10–1440，默认 180）' },
              h(Num, {
                value: intervalValue, min: 10, max: 1440, label: '间隔分钟',
                onChange: (v) => set('dutyIntervalMinutes', v),
              })),
            h(Row, { key: 'active', label: '活跃时段', help: '只在此时段内触发；开始 > 结束表示跨夜（如 22:00–06:00）', wide: true },
              h('div', { className: 'bf-time-range', style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
                h('input', {
                  type: 'time', className: 'bf-input', style: { width: 120 },
                  value: draft.dutyActiveStart || '00:00', 'aria-label': '活跃时段开始',
                  onChange: (e) => set('dutyActiveStart', e.target.value),
                }),
                h('span', { className: 'bf-note' }, '至'),
                h('input', {
                  type: 'time', className: 'bf-input', style: { width: 120 },
                  value: draft.dutyActiveEnd || '23:59', 'aria-label': '活跃时段结束',
                  onChange: (e) => set('dutyActiveEnd', e.target.value),
                }))),
          ]
        : []
      // 指定时间：手输 8:30 也认，统一成 '08:30'（后端还会再校验一次，非法值 400）
      const timeChip = (x) => {
        const m = /^(\d{1,2}):(\d{2})$/.exec(String(x ?? '').trim())
        if (!m) return ''
        const hh = Number(m[1])
        const mm = Number(m[2])
        if (hh > 23 || mm > 59) return ''
        return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
      }
      const dailyRows = scheduleMode === 'daily'
        ? [h(Row, { key: 'daily', label: '指定时间', help: '每天这些点各跑一轮（HH:MM，最多 8 个；晚到 20 分钟内补跑）', wide: true },
            h(ChipsInput, {
              values: Array.isArray(draft.dutyDailyTimes) ? draft.dutyDailyTimes : [],
              onChange: (v) => set('dutyDailyTimes', [...new Set(v.map(timeChip).filter(Boolean))].sort().slice(0, 8)),
              placeholder: '08:30',
            }))]
        : []
      const rulesGroup = h(Group, { title: '值班节奏' },
        h(Row, { label: '自动值班', help: '开启后按下面的排班方式自动拉起一轮；关闭后只能手动触发' },
          h(Switch, { checked: !!draft.autoDuty, label: '自动值班', onChange: (v) => set('autoDuty', v) })),
        h(Row, { label: '排班方式', help: '谷时窗口 = 旧版中午/晚间两个窗口；也可以固定间隔或每天指定时间' },
          h(Select, {
            label: '排班方式', value: scheduleMode,
            onChange: (v) => set('dutyScheduleMode', v),
            options: [['windows', '谷时窗口'], ['interval', '固定间隔'], ['daily', '指定时间']],
          })),
        ...(scheduleMode === 'windows'
          ? [
              h(Row, { key: 'noon', label: '中午窗口', help: '12:00 – 14:00' },
                h(Switch, { checked: !!draft.noon, label: '中午窗口', onChange: (v) => set('noon', v) })),
              h(Row, { key: 'night', label: '晚间窗口', help: '18:00 – 次日 09:00' },
                h(Switch, { checked: !!draft.night, label: '晚间窗口', onChange: (v) => set('night', v) })),
            ]
          : []),
        ...intervalRows,
        ...dailyRows,
        weekdayRow,
      )

      /* 配额不设上限（2026-12-09 反馈）：前端不再钳位，后端本来也只校验「是有限数字」。
       *  只在数值 ≥ 50 时给一句风控提醒，不拦截。 */
      const quotaGroup = h(Group, { title: '配额', note: '0 = 关闭该项 · 不设上限' },
        [['perDay', '每天挑中', '全天总量'],
         ['commentsPerDay', '每天评论', '公开文字，最重'],
         ['commentsPerRound', '每轮评论', '单轮数量'],
         ['likesPerDay', '每天点赞', '成本最低的存在感'],
         ['dynamicsPerDay', '每天动态', '分享 + 短评'],
         ['repliesPerRound', '每轮跟进回复', '收到回复后的回话'],
         ['replyOthersPerRound', '每轮主动接话', '楼中楼回复别人的评论；0 = 关']]
          .map(([k, label, help]) => h(React.Fragment, { key: k },
            h(Row, { label, help: help || undefined },
              h(Num, { value: Number(draft[k] ?? 0), label, onChange: (v) => set(k, v) })),
            Number(draft[k] ?? 0) >= 50
              ? h('div', { className: 'bf-rowhint' },
                  '不设上限；数值越大越容易碰到 B 站风控，建议先小量试跑。')
              : null)),
      )

      const contentGroup = h(Group, { title: '内容源' },
        h(Row, { label: '指定 UP 主', help: 'UID，可留空；留空就靠下面的自动拉取', wide: true },
          h(ChipsInput, {
            values: (draft.followUids || []).map(String),
            onChange: (v) => set('followUids', v.map((x) => Number(x)).filter(Boolean)),
            placeholder: '+ 加 UID',
          })),
        h(Row, { label: '自动拉关注', help: '用 bili_followings 按「最常访问」拉常看的 UP 主' },
          h(Switch, { checked: draft.followAuto !== false, label: '自动拉关注', onChange: (v) => set('followAuto', v) })),
        h(Row, { label: '每轮抽查', help: '取「最常访问」前几个 UP 主的最新投稿；0 = 不抽查' },
          h(Num, { value: Number(draft.followPerRound ?? 8), max: 999, label: '每轮抽查', onChange: (v) => set('followPerRound', v) })),
        h(Row, { label: '关键词', help: '其次搜索', wide: true },
          h(ChipsInput, { values: draft.keywords || [], onChange: (v) => set('keywords', v), placeholder: '+ 加关键词' })),
        h(Row, { label: '不看清单', help: 'BV号 / UP主（名或UID）/ 标题关键词；命中整条跳过', wide: true },
          h(ChipsInput, { values: draft.avoidList || [], onChange: (v) => set('avoidList', v), placeholder: '+ 加一条' })),
      )


      /* 禁令（v5 折叠成一行摘要）：默认全开且平时不需要动，摘要上直接写「几条、都开了没」 */
      const BAN_ROWS = [
        ['banPrivacy', '不透露隐私', '账号 / 路径 / 用户名 / 聊天内容不进评论与动态'],
        ['banImpersonation', '不冒充真实的人', '不模仿任何具体用户'],
        ['banControversy', '不碰争议话题', '立场 / 性别 / 地域 / 引战'],
        ['banRepeat', '同视频只评一次 / 不刷屏', '含动态不连发'],
        ['banReplyRefusal', '不接敏感请求', '写代码 / 做作品 / 承诺 / 贴隐私 / 无关请求'],
      ]
      const banBody = h(React.Fragment, null,
        h('div', { className: 'bf-note', style: { marginBottom: 4 } },
          '提示注入防御与「先落报告/账本」等保底纪律始终生效，不在开关范围。'),
        BAN_ROWS.map(([k, label, help]) => h(Row, { key: k, label, help },
          h(Switch, { checked: draft[k] !== false, label, onChange: (v) => set(k, v) }))),
        h(Row, { label: '纯文本感想动态', help: '关闭后动态只发「分享视频 + 短评」' },
          h(Switch, { checked: draft.dynamicPureText !== false, label: '纯文本感想动态', onChange: (v) => set('dynamicPureText', v) })))
      const banKeys = [...BAN_ROWS.map((r) => r[0]), 'dynamicPureText']
      const banOff = BAN_ROWS.filter(([k]) => draft[k] === false).length

      /* 自生长 + 发言门控（低频项，折叠）。
       * 纪律：观察中 ≠ 已经拦截 —— 文案必须和「今日」页右栏那一行保持一致，别让主人误以为开了就在拦。 */
      const gateBody = h(React.Fragment, null,
        h(Row, { label: '候选管道', help: '值班轮可用 bili_persona_note 沉淀新梗/新见闻，宿主质检后进候选区' },
          h(Switch, { checked: draft.growthEnable !== false, label: '候选管道', onChange: (v) => set('growthEnable', v) })),
        h(Row, { label: '每日自动转正', help: '0 = 只收候选，全部人工启用；转正的是最老的满分候选' },
          h(Num, { value: Number(draft.growthAutoPromote ?? 3), max: 999, label: '每日自动转正', onChange: (v) => set('growthAutoPromote', v) })),
        h(Row, { key: 'gate', label: '发言门控', help: '默认观察中：只记录、不拦（观察中 ≠ 已经拦截）；建议先跑三天看误杀率，再切强制' },
          h(Select, {
            label: '发言门控',
            value: draft.speakGateMode || 'observe',
            options: [
              ['off', '关闭（不记录节奏）'],
              ['observe', '观察中（只记录、不拦，推荐先跑三天）'],
              ['enforce', '强制（节奏太密时把本轮评论上限压到 1 条）'],
            ],
            onChange: (v) => set('speakGateMode', v),
          })),
        h(Row, { label: '只转正已确认的候选', help: '开启后只转正人工确认过（checked）的语料候选；关闭 = 按「每日自动转正」数自动推进' },
          h(Switch, { checked: draft.growthCheckedOnly === true, label: '只转正已确认的候选', onChange: (v) => set('growthCheckedOnly', v) })))
      const gateKeys = ['growthEnable', 'growthAutoPromote', 'speakGateMode', 'growthCheckedOnly']

      /* 运行环境：只留 CLI 与自检；路径、账号数字这类「要核对时才看」的收进折叠 */
      const cliPath = ov?.data?.health?.cli
      const envGroup = h(Group, { title: '运行环境' },
        h(Row, {
          label: 'dsh CLI',
          // ⭐ 三态：还没拿到信封 ≠ 没探测到（旧版两者都渲染成「未找到」，一打开就假报警）
          help: cliPath || (ov?.data?.health ? '值班轮会先自动探测' : '正在读取运行状态…'),
        },
          cliPath
            ? h(Pill, { tone: 'ok' }, '已探测')
            : ov?.data?.health
              ? h(Pill, { tone: 'warn' }, '未找到')
              : h(Pill, { tone: 'off' }, '检测中')),
        h(Row, { label: 'dshBin', help: '留空自动探测（…/@deepseek-ai/dsh/lib/bin.js）', wide: true },
          h('input', {
            className: 'bf-input', value: draft.dshBin || '', style: { width: '100%' },
            'aria-label': 'dshBin', placeholder: '留空自动探测',
            onChange: (e) => set('dshBin', e.target.value),
          })),
        h(Row, { label: '安装自检', help: '检查 Python 依赖、MCP 连接、登录凭证与模型是否就绪', wide: true },
          h(DiagnosePanel, { report: diag.report, loading: diag.loading, error: diag.error, onRun: diag.run })))
      const account = ov?.data?.account || null
      const pathsBody = h(React.Fragment, null,
        h(Row, { label: 'headless profile', help: '值班轮用独立 profile，避免与桌面版抢锁' },
          h(Tag, null, draft.headlessProfile || 'headless')),
        h(Row, { label: '家目录', help: ov?.data?.home || '—' }, h('span', { className: 'bf-mono' }, ov?.data?.home || '—')),
        h(Row, { label: '账本', help: ov?.data?.ledgerFile || '—' }, h('span', { className: 'bf-mono' }, ov?.data?.ledgerFile || '—')),
        account && account.uname
          ? h(Row, { label: '账号', help: '粉丝 / 关注 / 硬币与值班无关，日常不占首屏' },
              h('span', { className: 'bf-scs' },
                account.uname + (account.mid ? ' · UID ' + account.mid : '') + ' · LV' + (account.level ?? '—')
                + ' · 粉丝 ' + (account.fans ?? '—') + ' · 关注 ' + (account.following ?? '—') + ' · 硬币 ' + (account.coins ?? '—')))
          : null)

      const dirtyN = (keys) => keys.filter((k) => dirtyKeys.includes(k)).length
      const foldSub = (keys, normal) => (dirtyN(keys) ? dirtyN(keys) + ' 处未保存' : normal)

      const body = section === 'rhythm'
        ? h('div', { className: 'bf-config' }, rulesGroup)
        : section === 'quota'
          ? h('div', { className: 'bf-config' }, quotaGroup)
          : section === 'content'
            ? h('div', { className: 'bf-config' }, contentGroup,
                h(Fold, {
                  id: 'ban', label: '禁令', open: isFold('ban'), onToggle: setFoldOpen,
                  sub: foldSub(banKeys, banOff ? banOff + ' 条已关' : '5 条默认禁令 · 全部启用'),
                }, banBody),
                h(Fold, {
                  id: 'gate', label: '自生长与发言门控', open: isFold('gate'), onToggle: setFoldOpen,
                  sub: foldSub(gateKeys, '候选管道 / 每日转正 / 发言门控'),
                }, gateBody),
                h('div', { className: 'bf-note' }, '人设内容（身份 / 口吻 / 素材 / 回滚）统一在左侧「人设」里维护；这里只放运行参数与默认禁令。'))
            : h('div', { className: 'bf-config' },
                  h(ModelFields, { draft, onChange: setPatch, models, onFollow: followDefault }),
                  envGroup,
                  h(Fold, { id: 'paths', label: '数据位置', open: isFold('paths'), onToggle: setFoldOpen, sub: '家目录 · 账本 · 账号' }, pathsBody),
                  h(Fold, { id: 'log', label: '宿主日志', open: isFold('log'), onToggle: setFoldOpen, sub: '结构化，异常标红' },
                    h('div', { style: { paddingTop: 8 } }, h(LogPane, { embedded: true }))))

      /* 保存条：有未保存改动 / 刚保存失败 / 刚保存成功（回执）才出现，平时页面底部是空的 */
      const failed = /失败/.test(msg)
      const savebar = (dirtyKeys.length || failed || flash)
        ? h('div', { className: 'bf-savebar bf-savebar-sticky', role: 'status', 'aria-live': 'polite' },
            dirtyKeys.length
              ? [h('span', { className: 'bf-savebar-dot', key: 'd' }), h('span', { className: 'bf-note', key: 'n' }, dirtyKeys.length + ' 处修改未保存')]
              : h('span', { className: 'bf-note', key: 'm', style: failed ? { color: 'var(--error)' } : null },
                  flash && !failed ? h('span', { className: 'bf-dot ok', 'aria-hidden': 'true', style: { marginRight: 6 } }) : null,
                  flash && !failed ? flash : msg),
            dirtyKeys.length
              ? [h(Btn, { key: 'reset', variant: 'ghost', onClick: resetDefault, disabled: saving }, '恢复默认'),
                 h(Btn, { key: 'save', variant: 'primary', onClick: save, disabled: saving }, saving ? '保存中…' : '保存并生效')]
              : null)
        : null

      return h('div', null, body, savebar)
    }

    function LogPane({ embedded }) {
      const log = usePoll(React.useCallback(() => apiGet('/log?tail=200'), []), 5000)
      const [openRaw, setOpenRaw] = React.useState(false)
      const events = log.data?.events || []
      // 折叠连续重复行（`dshBin 探测` 这类每次重扫都一样的行会刷屏，把真错误淹掉）
      const parsed = events.slice(-80).map((line) => {
        const t = /^\[(\d{4}-\d{2}-\d{2}T[\d:.]+Z)\]/.exec(line)
        return { time: t ? t[1] : '', msg: t ? line.slice(t[0].length) : String(line) }
      })
      const collapsed = []
      for (const x of parsed) {
        const prev = collapsed[collapsed.length - 1]
        if (prev && prev.msg === x.msg) { prev.n += 1; continue }
        collapsed.push({ ...x, n: 1 })
      }
      const shown = collapsed.slice(-40)
      const list = shown.length
        ? shown.map((x, i) => {
            const err = /失败|错误|异常|error/i.test(x.msg)
            return h('div', { className: `bf-log-line${err ? ' err' : ''}`, key: i },
              h('span', { className: 'bf-log-t' }, x.time ? hhmmss(x.time) : ''),
              h('span', { className: 'bf-log-msg' }, x.msg),
              x.n > 1 ? h('span', { className: 'bf-log-n' }, '×' + x.n) : null,
            )
          })
        : h('div', { className: 'bf-note' }, '（还没有宿主事件）')
      return h('div', null,
        h('div', { className: 'bf-tools', style: { marginBottom: 8 } },
          h('span', {
            className: 'bf-mono',
            style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 },
          }, log.data?.path || ''),
          h(Btn, {
            small: true, variant: 'ghost',
            onClick: () => navigator.clipboard?.writeText(log.data?.path || ''),
          }, '复制路径'),
        ),
        h('div', { className: 'bf-log-events' }, list),
        h('details', {
          className: 'bf-group', open: openRaw,
          onToggle: (e) => setOpenRaw(e.currentTarget.open),
        },
          h('summary', null, '子进程原文（含模型推理文本，默认收起）'),
          h('pre', { className: 'bf-raw' }, log.data?.raw || ''),
        ),
        embedded ? null : null,
      )
    }



    const PF_BLOCK_LABEL = { core: 'P1 常驻核心', lore: 'P2 见闻索引', state: 'P3 今日状态', samples: 'P4 语料样本', tail: 'P5 最后一公里' }
    const PF_DEBT_LABEL = { question: '疑问', reaction: '纯反应', emoji: '带表情', experience: '个人经历' }
    const PERSONA_TABS = [['card', '人设卡'], ['materials', '素材库'], ['quality', '质量']]
    const PF_TAB_ALIAS = {
      'preview-quality': 'quality', quality: 'quality', preview: 'quality', version: 'quality', state: 'quality',
      bank: 'materials', lore: 'materials',
    }
    /** W5 体检口径的中文展示（52,464 条实测基线：19 字 / 0.170 / 31.4% / 7.4%）。 */
    const PF_CHECKUP_VERDICT = {
      ok: { kind: 'rep', text: '像它' },
      warn: { kind: 'warn', text: '有偏离' },
      bad: { kind: 'err', text: '不像它了' },
    }
    const PF_HIT_LABEL = { lore: '见闻', canon: '被问到', expression: '语料' }
    const pctText = (x) => Math.round((Number(x) || 0) * 100) + '%'


    /**
     * 回滚出口：legacy 直通（旧 `personaPrompt`）。
     *
     * 这个字段原先在「设置 → 内容与禁令」里有一个编辑框 —— 但人设内容已经在本页有完整的
     * 卡 / 素材 / 版本编辑入口，同一个字段两处能改只会让人分不清哪边生效（2026-10-28 主人指正：
     * 「设置里那个没什么意义」）。所以设置页只管运行参数，这里只留**应急回滚**：
     *   - 填回一段正文 / 一个文件路径 ⇒ 本轮注入回到 v1（legacy 直通，行为一字不差）；
     *   - 清空 ⇒ 立刻回到人设卡链路。
     * 收起时不发请求（enabled=open），展开才读 /config；写完刷新人设页的取数。
     */
    function LegacyFallback({ legacy, onChanged }) {
      const [open, setOpen] = React.useState(!!legacy)   // legacy 生效时默认展开：这时它是本页唯一有用的东西
      const [text, setText] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const [msg, setMsg] = React.useState('')
      const cfg = usePoll(React.useCallback(() => cachedGet('/config'), []), 30000, open)
      const cfgVals = (cfg.data && cfg.data.values) || null
      const cur = cfgVals && typeof cfgVals.personaPrompt === 'string' ? cfgVals.personaPrompt : ''
      const val = text == null ? cur : text
      const save = async (next) => {
        setBusy(true); setMsg('')
        try {
          const r = await apiPost('/config', { personaPrompt: next })
          if (r && r.ok) {
            setText(null)
            setMsg(next ? '已切到 legacy 直通（下一轮生效）' : '已清空：下一轮回人设卡')
            cfg.refresh()
            if (onChanged) onChanged()
          } else {
            const first = r && Array.isArray(r.errors) && r.errors[0]
            setMsg('保存失败：' + ((r && (r.error || (first && (first.msg || first.path)))) || '未知错误'))
          }
        } catch (e) { setMsg('保存失败：' + String(e && e.message != null ? e.message : e)) } finally { setBusy(false) }
      }
      return h('details', {
        className: 'bf-group', open,
        onToggle: (e) => {
          const o = !!(e && e.currentTarget && e.currentTarget.open)
          if (o !== open) setOpen(o)
        },
      },
        h('summary', null, '回滚出口：legacy 直通（旧 personaPrompt）'),
        h('div', { style: { marginTop: 8 } },
          h('div', { className: 'bf-note', style: { marginBottom: 8 } },
            '人设内容只在本页维护。这里留一个应急出口：卡链路整体不对劲时，把旧提示词填回来，'
            + '本轮注入就回到 v1 的做法（一字不差）；清空即回到人设卡。'),
          legacy ? h('div', { className: 'bf-banner warn', style: { marginBottom: 8 } },
            h('span', null, '当前生效中：legacy 直通。本页的人设卡与编译预览不生效。')) : null,
          h('textarea', {
            value: val, 'aria-label': '旧人设提示词（legacy）',
            placeholder: '一段正文，或一个文件路径（/绝对路径、~/…、Windows 盘符、preset:whale；填目录则读其中的 AGENTS.md）',
            onChange: (e) => setText(e.target.value),
          }),
          h('div', { className: 'bf-edit-actions' },
            h(Btn, { variant: 'primary', disabled: busy || val === cur, onClick: () => save(val) }, '保存并生效'),
            h(Btn, { variant: 'ghost', disabled: busy || !cur, onClick: () => save('') }, '清空：回到人设卡'),
            msg ? h('span', { className: 'bf-note' }, msg) : null,
          ),
        ),
      )
    }



    /** 配置 · 人设：先看「现在是谁」，细节在 人设卡 / 素材库 / 质量 三个子页里。 */
    function PersonaSection({ persona, initial, initialTab, ov }) {
      const [tab, setTab] = React.useState(PF_TAB_ALIAS[initialTab] || initialTab || 'card')
      const [bucket, setBucket] = React.useState('')
      const [loreId, setLoreId] = React.useState('')
      const [busy, setBusy] = React.useState('')
      const [msg, setMsg] = React.useState('')
      const [jsonDraft, setJsonDraft] = React.useState(null)
      const [jsonErr, setJsonErr] = React.useState('')
      const [bankEditId, setBankEditId] = React.useState('')
      const [bankDraft, setBankDraft] = React.useState(null)
      const [loreDraft, setLoreDraft] = React.useState(null)
      const [loreNew, setLoreNew] = React.useState(null)
      const [fold, setFold] = React.useState({})
      const [, bump] = React.useState(0)
      const isFold = (id) => !!fold[id]
      const setFoldOpen = (id, v) => setFold((p) => ({ ...(p || {}), [id]: v }))
      /* v5：按子页门控轮询。v4 是挂载即启 6 个轮询（不看子页也跑）；
       * 现在预览只在「人设卡 / 质量」需要，语料 / 见闻只在「素材库」，换卡对比 / 版本只在「质量」。 */
      const prevHook = usePoll(React.useCallback(() => cachedGet('/persona/preview'), []), 60000, tab !== 'materials')
      const exprHook = usePoll(React.useCallback(() => cachedGet('/persona/expression'), []), 60000, tab === 'materials')
      const loreHook = usePoll(React.useCallback(() => cachedGet('/persona/lore'), []), 60000, tab === 'materials')
      const checkupHook = usePoll(React.useCallback(() => cachedGet('/persona/checkup'), []), 60000)
      const historyHook = usePoll(React.useCallback(() => cachedGet('/persona/history'), []), 60000, tab === 'quality')
      const versHook = usePoll(React.useCallback(() => apiGet('/persona/versions'), []), 30000, tab === 'quality')

      const d = (persona && persona.data) || (initial && initial.persona) || {}
      const health = d.health || {}
      const act = d.active || {}
      const presets = d.presets || []
      const card = d.card || (initial && initial.card) || null
      const pvRaw = prevHook.data || (initial && initial.preview) || null
      const pv = pvRaw && pvRaw.ok === true ? pvRaw : null
      const pvText = pv && typeof pv.text === 'string' ? pv.text : ''
      // P0-7：优先展示与生产同源的 C1/C2；没有 before/after 的旧接口才退回展示版 text。
      const pvInjected = pv && typeof pv.before === 'string' && typeof pv.after === 'string'
        ? [pv.before, pv.after].filter(Boolean).join('\n')
        : pvText
      const stats = pv?.stats || null
      const per = Array.isArray(stats?.per) ? stats.per : []
      const l0 = pv?.l0 || health.l0 || null
      const st = pv?.state || null
      const exprData = exprHook.data || (initial && initial.expression) || null
      const loreData = loreHook.data || (initial && initial.lore) || null
      const versData = versHook.data || (initial && initial.versions) || null
      const mode = health.mode || 'missing'
      const modeInfo = mode === 'card' ? { tone: 'ok', text: '卡（生效）' }
        : mode === 'legacy' ? { tone: 'warn', text: 'legacy 直通' } : { tone: 'err', text: '人设缺失' }
      const activeId = act.presetId || (health.detail || '').split('@')[0] || ''
      const cur = presets.find((p) => p.id === activeId) || null
      const legacy = mode === 'legacy'
      const err = (persona && persona.error) || prevHook.error || ''
      const l0checks = Array.isArray(l0?.checks) ? l0.checks : []
      const l0pass = l0checks.filter((c) => c.level === 'pass').length
      const buckets = (exprData && exprData.buckets) || {}
      const bucketKeys = Object.keys(buckets)
      const curBucket = bucketKeys.includes(bucket) ? bucket
        : (bucketKeys.includes('question') ? 'question' : (bucketKeys[0] || ''))
      const loreEntries = (loreData && loreData.entries) || []
      const curLore = loreEntries.find((x) => x.id === loreId && !x.disabled)
        || loreEntries.find((x) => !x.disabled) || loreEntries[0] || null
      const versions = (versData && versData.versions) || []
      /* 今日状态里的「欠账」：四种形态各自是否最近 5 条里缺了（judgeHeavy 单独一行展示） */
      const debtKeys = st && st.recent && st.recent.debt
        ? Object.keys(st.recent.debt).filter((k) => k !== 'judgeHeavy' && st.recent.debt[k])
        : []
      // W5：页头一行 / 本轮注入读概览信封（由 ConsolePage 把 rt.data 传进来）；
      // 体检 / 换卡对比读两个新端点（未就绪时 initial 里没有，页面走「正在连接…」空态）。
      const ovd = ov || (initial && initial.ov) || null
      const ckRaw = checkupHook.data || (initial && initial.checkup) || null
      const ck = ckRaw && ckRaw.ok !== false ? ckRaw : null
      const histRaw = historyHook.data || (initial && initial.history) || null
      const hist = histRaw && histRaw.ok !== false ? histRaw : null
      const inject = (ovd && ovd.round && ovd.round.personaInject) || null
      const injectTag = (ovd && ovd.round && ovd.round.personaTag) || (inject && inject.personaTag) || ''
      // W7-2：同一个概览信封里的 round.speakGate，不新增请求（缺失时 injectGate = null ⇒ 渲染「暂无数据」）
      const injectGate = speakGateOf(ovd && ovd.round && ovd.round.speakGate)


      const refreshAll = () => {
        resetGetCache()   // 手动刷新要绕过 W4-4 的 30s 复用
        if (persona && persona.refresh) persona.refresh()
        prevHook.refresh(); exprHook.refresh(); loreHook.refresh(); versHook.refresh()
        checkupHook.refresh(); historyHook.refresh()
      }
      const switchPreset = async (id) => {
        setBusy(id); setMsg('')
        try {
          const r = await apiPost('/persona/preset?id=' + encodeURIComponent(id))
          setMsg(r.ok ? '已切换到预设 ' + id : '切换失败：' + (r.error || '未知'))
          if (r.ok) refreshAll()
        } catch (e) { setMsg('切换失败：' + String(e?.message ?? e)) } finally { setBusy('') }
      }
      const saveCard = async () => {
        setJsonErr(''); setMsg('')
        let parsed = null
        try { parsed = JSON.parse(jsonDraft == null ? JSON.stringify(card) : jsonDraft) } catch (e) {
          setJsonErr('JSON 解析失败：' + String(e?.message ?? e)); return
        }
        setBusy('save')
        try {
          const r = await apiPut('/persona', { card: parsed })
          if (!r.ok) {
            setJsonErr((r.errors || []).map((x) => (x.path ? x.path + '：' : '') + x.msg).join('；') || r.error || '保存失败')
          } else {
            setMsg('已保存并生效' + (r.warnings && r.warnings.length ? '（' + r.warnings.length + ' 条提醒）' : ''))
            refreshAll()
          }
        } catch (e) { setJsonErr('保存失败：' + String(e?.message ?? e)) } finally { setBusy('') }
      }
      const restore = async (name) => {
        if (!await askConfirm({ title: '回滚到 ' + name + '？', text: '当前卡会先存一份新快照。', confirmText: '回滚' })) return
        setBusy(name); setMsg('')
        try {
          const r = await apiPost('/persona/versions/restore', { name })
          setMsg(r.ok ? '已回滚到 ' + name : '回滚失败：' + (r.error || '未知'))
          if (r.ok) refreshAll()
        } catch (e) { setMsg('回滚失败：' + String(e?.message ?? e)) } finally { setBusy('') }
      }

      const bankStartAdd = () => { setBankEditId('new'); setBankDraft({ text: '', source: '', heat: 0, status: 'active' }) }
      const bankStartEdit = (e0) => { setBankEditId(e0.id); setBankDraft({ text: e0.text, source: e0.source || '', heat: e0.heat || 0 }) }
      const bankSave = async () => {
        setBusy('bankSave'); setMsg('')
        try {
          const p = bankEditId === 'new'
            ? { action: 'add', form: curBucket, text: bankDraft.text, source: bankDraft.source, heat: Number(bankDraft.heat) || 0, status: bankDraft.status || 'active' }
            : { action: 'edit', form: curBucket, id: bankEditId, text: bankDraft.text, source: bankDraft.source, heat: Number(bankDraft.heat) || 0 }
          const r = await apiPost('/persona/expression', p)
          if (!r.ok) setMsg('语料保存失败：' + (r.error || '未知'))
          else { setMsg('语料库已更新'); setBankEditId(''); setBankDraft(null); refreshAll() }
        } catch (e) { setMsg('语料保存失败：' + String(e?.message ?? e)) } finally { setBusy('') }
      }
      const bankToggle = async (e0) => {
        setBusy('bt-' + e0.id); setMsg('')
        try {
          const r = await apiPost('/persona/expression', {
            action: 'status', form: curBucket, id: e0.id, status: e0.status === 'active' ? 'candidate' : 'active',
          })
          if (!r.ok) setMsg('切换失败：' + (r.error || '未知'))
          else refreshAll()
        } catch (e) { setMsg('切换失败：' + String(e?.message ?? e)) } finally { setBusy('') }
      }
      const bankRemove = async (e0) => {
        if (!await askConfirm({ title: '删除这条语料？', text: '软删除，可在回收站恢复。', confirmText: '删除' })) return
        setBusy('br-' + e0.id); setMsg('')
        try {
          const r = await apiPost('/persona/expression', { action: 'remove', form: curBucket, id: e0.id })
          if (!r.ok) setMsg('删除失败：' + (r.error || '未知'))
          else { setMsg(r.soft === true ? '已移入回收站（可恢复）' : '已删除'); refreshAll() }
        } catch (e) { setMsg('删除失败：' + String(e?.message ?? e)) } finally { setBusy('') }
      }
      /* W3-3：软删除留痕 —— 回收站里的条目可以恢复；「彻底删除」单独二次确认。 */
      const bankRestore = async (e0) => {
        setBusy('brr-' + e0.id); setMsg('')
        try {
          const r = await apiPost('/persona/expression', { action: 'restore', form: curBucket, id: e0.id })
          setMsg(r.ok ? '已恢复' : '恢复失败：' + (r.error || '未知'))
          if (r.ok) refreshAll()
        } catch (e) { setMsg('恢复失败：' + String(e?.message ?? e)) } finally { setBusy('') }
      }
      const bankPurge = async (e0) => {
        if (!await askConfirm({ title: '彻底删除这条语料？', text: '删除后不可恢复。', confirmText: '彻底删除', danger: true })) return
        setBusy('brp-' + e0.id); setMsg('')
        try {
          const r = await apiPost('/persona/expression', { action: 'purge', form: curBucket, id: e0.id })
          setMsg(r.ok ? '已彻底删除' : '彻底删除失败：' + (r.error || '未知'))
          if (r.ok) refreshAll()
        } catch (e) { setMsg('彻底删除失败：' + String(e?.message ?? e)) } finally { setBusy('') }
      }

      const loreStartEdit = () => {
        if (!curLore) return
        setLoreNew(null)
        setLoreDraft({ keys: (curLore.keys || []).join(', '), oneLine: curLore.oneLine || '', body: curLore.body || '' })
      }
      const loreStartAdd = () => { setLoreDraft(null); setLoreNew({ id: '', keys: '', oneLine: '', body: '' }) }
      const loreSave = async () => {
        setBusy('loreSave'); setMsg('')
        try {
          if (loreNew) {
            const r = await apiPost('/persona/lore', { action: 'add', id: loreNew.id, keys: loreNew.keys, oneLine: loreNew.oneLine })
            if (!r.ok) { setMsg('新增失败：' + (r.error || '未知')); return }
            if (String(loreNew.body || '').trim()) {
              const r2 = await apiPut('/persona/lore', { id: String(loreNew.id).trim(), body: loreNew.body })
              if (!r2.ok) { setMsg('索引已建，但正文保存失败：' + (r2.error || '未知')); refreshAll(); return }
            }
            setMsg('见闻已新增'); setLoreNew(null); refreshAll(); return
          }
          if (!curLore || !loreDraft) return
          const r = await apiPost('/persona/lore', { action: 'edit', id: curLore.id, keys: loreDraft.keys, oneLine: loreDraft.oneLine })
          if (!r.ok) { setMsg('索引保存失败：' + (r.error || '未知')); return }
          const r2 = await apiPut('/persona/lore', { id: curLore.id, body: loreDraft.body })
          if (!r2.ok) { setMsg('索引已存，但正文保存失败：' + (r2.error || '未知')); refreshAll(); return }
          setMsg('见闻已保存'); setLoreDraft(null); refreshAll()
        } catch (e) { setMsg('保存失败：' + String(e?.message ?? e)) } finally { setBusy('') }
      }
      const loreRemove = async (id) => {
        if (!await askConfirm({ title: '删除见闻「' + id + '」？', text: '软删除，可在回收站恢复；已落盘的正文文件保留。', confirmText: '删除' })) return
        setBusy('lr-' + id); setMsg('')
        try {
          const r = await apiPost('/persona/lore', { action: 'remove', id })
          if (!r.ok) setMsg('删除失败：' + (r.error || '未知'))
          else { setMsg(r.soft === true ? '已移入回收站（可恢复）' : '已删除'); setLoreId(''); setLoreDraft(null); refreshAll() }
        } catch (e) { setMsg('删除失败：' + String(e?.message ?? e)) } finally { setBusy('') }
      }
      const loreRestore = async (id) => {
        setBusy('lrr-' + id); setMsg('')
        try {
          const r = await apiPost('/persona/lore', { action: 'restore', id })
          setMsg(r.ok ? '已恢复' : '恢复失败：' + (r.error || '未知'))
          if (r.ok) refreshAll()
        } catch (e) { setMsg('恢复失败：' + String(e?.message ?? e)) } finally { setBusy('') }
      }
      const lorePurge = async (id) => {
        if (!await askConfirm({ title: '彻底删除见闻「' + id + '」？', text: '删除后不可恢复。', confirmText: '彻底删除', danger: true })) return
        setBusy('lrp-' + id); setMsg('')
        try {
          const r = await apiPost('/persona/lore', { action: 'purge', id })
          setMsg(r.ok ? '已彻底删除' : '彻底删除失败：' + (r.error || '未知'))
          if (r.ok) { setLoreId(''); setLoreDraft(null); refreshAll() }
        } catch (e) { setMsg('彻底删除失败：' + String(e?.message ?? e)) } finally { setBusy('') }
      }



      /* ── ① 人设卡：预设用下拉（切换前确认），九段卡内容折叠成只读小节 ── */
      const presetName = (id) => { const p0 = presets.find((x) => x.id === id); return p0 ? (p0.name || p0.id) : id }
      const applyPreset = async (id) => {
        if (!id || id === activeId) return
        const ok = await askConfirm({
          title: '切换到预设「' + presetName(id) + '」？',
          text: '当前生效的卡会被换下（自己编辑过的卡文件不会丢）。切换后下一轮起按新预设说话。',
          confirmText: '切换',
        })
        if (!ok) { bump(); return }   // 受控下拉要重绘，才能弹回当前生效项
        await switchPreset(id)
      }
      const presetOptions = presets.map((p) => [p.id, (p.name || p.id) + (p.version ? ' @' + p.version : '') + (p.oneLiner ? ' · ' + p.oneLiner : '')])
      if (act.mode !== 'preset' && card && !presets.some((p) => p.id === activeId)) presetOptions.unshift(['', '自己编辑的卡（生效中）'])
      const cardTab = h('div', { className: 'bf-pagebody' },
        h(Card, null,
          h('div', { className: 'bf-card-head' },
            h('span', { className: 'bf-card-title' }, '预设'),
            h('span', { className: 'bf-card-note' }, presets.length + ' 个内置 · 当前 ' + (activeId ? presetName(activeId) : '自己编辑的卡')),
          ),
          h(Row, { label: '用哪张卡', help: legacy ? 'legacy 直通生效中：切预设只改 active.json，不影响本轮注入' : '切换后下一轮生效；保存会先确认' },
            h(Select, { label: '预设', value: activeId, disabled: !!busy || !presets.length, onChange: applyPreset, options: presetOptions }))),
        h(Card, null,
          h('div', { className: 'bf-card-head' },
            h('span', { className: 'bf-card-title' }, legacy ? '人设卡（当前未生效）' : '人设卡'),
            h('span', { className: 'bf-card-note' },
              card ? (card.id + '@' + card.version + ' · ' + (card.license || '')) : '未加载'),
          ),
          card
            ? h('div', null,
                h('div', { style: { fontSize: 13, lineHeight: '20px' } }, card.identity && card.identity.oneLiner || ''),
                h('div', { className: 'bf-pf-sub' }, (card.identity && card.identity.background) || ''),
                [['identity', '身份'], ['voice', '口吻'], ['mindset', '心态'], ['taste', '品味'], ['stance', '立场'],
                 ['redlines', '红线'], ['canon', '被问到'], ['loreIndex', '见闻索引'], ['samples', '示例']]
                  .map(([k, label]) => {
                    const val = card[k]
                    const txt = JSON.stringify(val, null, 2) || ''
                    return h('details', { className: 'bf-group', key: k },
                      /* 字符数按正文文本算（不含 JSON 标点/键名）；对象按 fields 键值拼，数组按元素拼 */
                      h('summary', null, label + ' · ' + (plainTextOf(val).length ? plainTextOf(val).length + ' 字符' : '无内容')),
                      h('pre', { className: 'bf-doc', style: { marginTop: 8, maxHeight: 240 } }, txt),
                    )
                  }),
              )
            : h('div', { className: 'bf-note' }, '人设卡未加载；检查 active.json / preset。'),
        ),

      )

      /* ── ② 素材库（语料 + 见闻）：桶名用中文标签，len / heat 这类内部字段不再常驻 ── */
      const bankEntries = (buckets[curBucket] || [])
      const bankDisabled = bankEntries.filter((e) => e.disabled === true)
      const bankCard = h(Card, null,
        h('div', { className: 'bf-card-head' },
          h('span', { className: 'bf-card-title' }, '语料库'),
          h('span', { className: 'bf-card-note' },
            '逐字真实素材 · 注入时只学手感' + (bankDisabled.length ? ' · 回收站 ' + bankDisabled.length : '')),
          h(Sp),
          h(Btn, { small: true, variant: 'ghost', disabled: !!busy, onClick: bankStartAdd }, '＋ 新增'),
        ),

        h('div', { className: 'bf-chips', style: { marginTop: 10 }, role: 'group', 'aria-label': '语料分类' },
          bucketKeys.map((k) => {
            const list0 = buckets[k] || []
            const activeN = list0.filter((e) => e.status === 'active').length
            return h('button', { key: k, className: 'bf-chipbtn', 'aria-pressed': String(k === curBucket), onClick: () => setBucket(k) },
              (PF_DEBT_LABEL[k] || k) + ' ' + activeN + '/' + list0.length)
          })),
        h('div', { style: { marginTop: 10 } },
          bankEditId === 'new' && bankDraft ? h('div', { className: 'bf-edit-box' },
            h('textarea', {
              value: bankDraft.text, placeholder: '逐字语料（录入真人说的话）',
              'aria-label': '语料正文',
              onChange: (e) => setBankDraft({ ...bankDraft, text: e.target.value }),
            }),
            h('div', { className: 'bf-edit-actions' },
              h('input', {
                className: 'bf-input', style: { flex: 1, minWidth: 160 }, value: bankDraft.source,
                placeholder: '来源（可选）', 'aria-label': '来源',
                onChange: (e) => setBankDraft({ ...bankDraft, source: e.target.value }),
              }),
              h(Num, { value: Number(bankDraft.heat ?? 0), max: 999, label: 'heat', onChange: (v) => setBankDraft({ ...bankDraft, heat: v }) }),
              h(Btn, { small: true, disabled: !!busy || !String(bankDraft.text || '').trim(), onClick: bankSave }, '保存'),
              h(Btn, { small: true, variant: 'ghost', disabled: !!busy, onClick: () => { setBankEditId(''); setBankDraft(null) } }, '取消'),
            ),
          ) : null,
          bankEntries.length
            ? bankEntries.map((e, i) => h('div', {
                key: e.id || i, className: 'bf-citem',
              },
                e.disabled === true ? h('div', { style: { opacity: .55 } },
                  h('div', { style: { fontSize: 13, lineHeight: '20px', textDecoration: 'line-through' } }, e.text),
                  h('div', { className: 'bf-tools', style: { marginTop: 2 } },
                    h('span', { className: 'bf-note' }, (e.source || '') + ' · 已删除（回收站）'),
                    h(Sp),
                    h('span', { className: 'bf-citem-ops' },
                      h(Btn, { small: true, variant: 'ghost', disabled: !!busy, onClick: () => bankRestore(e) }, '恢复'),
                      h(Btn, { small: true, variant: 'ghost', disabled: !!busy, onClick: () => bankPurge(e) }, '彻底删除')),
                  ),
                ) : bankEditId === e.id && bankDraft ? h('div', null,
                  h('textarea', {
                    value: bankDraft.text, 'aria-label': '语料正文',
                    onChange: (ev) => setBankDraft({ ...bankDraft, text: ev.target.value }),
                  }),
                  h('div', { className: 'bf-edit-actions' },
                    h('input', {
                      className: 'bf-input', style: { flex: 1, minWidth: 160 }, value: bankDraft.source,
                      placeholder: '来源', 'aria-label': '来源',
                      onChange: (ev) => setBankDraft({ ...bankDraft, source: ev.target.value }),
                    }),
                    h(Num, { value: Number(bankDraft.heat ?? 0), max: 999, label: 'heat', onChange: (v) => setBankDraft({ ...bankDraft, heat: v }) }),
                    h(Btn, { small: true, disabled: !!busy, onClick: bankSave }, '保存'),
                    h(Btn, { small: true, variant: 'ghost', disabled: !!busy, onClick: () => { setBankEditId(''); setBankDraft(null) } }, '取消'),
                  ),
                ) : h('div', null,
                  h('div', { style: { fontSize: 13, lineHeight: '20px' } }, e.text),
                  h('div', { className: 'bf-tools', style: { marginTop: 2 } },
                    h('span', { className: 'bf-note' },
                      (e.source || '来源未标注') + (e.status && e.status !== 'active' ? ' · 候选（' + e.status + '）' : '')
                      + (Number(e.heat) ? ' · 热度 ' + (e.heat || 0) : '')),
                    h(Sp),
                    /* §9.2：改 / 停用 / 删 平时不占版面，悬停或键盘聚焦才浮出 */
                    h('span', { className: 'bf-citem-ops' },
                      h(Btn, { small: true, variant: 'ghost', disabled: !!busy, onClick: () => bankToggle(e) },
                        e.status === 'active' ? '停用' : '启用'),
                      h(Btn, { small: true, variant: 'ghost', disabled: !!busy, onClick: () => bankStartEdit(e) }, '改'),
                      h(Btn, { small: true, variant: 'ghost', disabled: !!busy, onClick: () => bankRemove(e) }, '删')),
                  ),
                ),
              ))
            : h('div', { className: 'bf-note' }, '这个桶还是空的。'),
        ),
      )

      const loreDisabled = loreEntries.filter((e) => e.disabled === true)
      const loreCard = h(Card, null,
        h('div', { className: 'bf-card-head' },
          h('span', { className: 'bf-card-title' }, '见闻库'),
          h('span', { className: 'bf-card-note' },
            loreEntries.length + ' 条 · 索引常驻，正文命中才读'
            + (loreDisabled.length ? ' · 回收站 ' + loreDisabled.length : '')),
          h(Sp),
          h(Btn, { small: true, variant: 'ghost', disabled: !!busy, onClick: loreStartAdd }, '＋ 新增'),
        ),
        h('div', { className: 'bf-split' },
          h('div', null,
            loreNew ? h('div', { className: 'bf-edit-box' },
              h('input', {
                className: 'bf-input', style: { width: '100%' }, value: loreNew.id,
                placeholder: 'id（字母数字-连字符，如 night-market）', 'aria-label': '见闻 id',
                onChange: (e) => setLoreNew({ ...loreNew, id: e.target.value }),
              }),
              h('input', {
                className: 'bf-input', style: { width: '100%', marginTop: 6 }, value: loreNew.keys,
                placeholder: '触发词，逗号分隔', 'aria-label': '触发词',
                onChange: (e) => setLoreNew({ ...loreNew, keys: e.target.value }),
              }),
              h('input', {
                className: 'bf-input', style: { width: '100%', marginTop: 6 }, value: loreNew.oneLine,
                placeholder: '一行摘要（≤40 字，会注入 prompt）', 'aria-label': '一行摘要',
                onChange: (e) => setLoreNew({ ...loreNew, oneLine: e.target.value }),
              }),
              h('textarea', {
                style: { marginTop: 6, minHeight: 80 }, value: loreNew.body,
                placeholder: '正文（可选；不注入）', 'aria-label': '见闻正文',
                onChange: (e) => setLoreNew({ ...loreNew, body: e.target.value }),
              }),
              h('div', { className: 'bf-edit-actions' },
                h(Btn, { small: true, disabled: !!busy || !String(loreNew.id || '').trim(), onClick: loreSave }, '创建'),
                h(Btn, { small: true, variant: 'ghost', disabled: !!busy, onClick: () => setLoreNew(null) }, '取消'),
              ),
            ) : null,
            loreEntries.length
              ? loreEntries.map((e) => {
                /* §9.2：列表行直接带触发词，不用点开才知道这条见闻什么时候会被读到 */
                const keys = Array.isArray(e.keys) ? e.keys.filter(Boolean) : []
                const label = e.id + (keys.length ? ' · ' + keys.join(' / ') : '')
                return h('div', {
                  key: e.id, style: { display: 'flex', alignItems: 'center', gap: 6, padding: '4px 0', opacity: e.disabled ? .55 : 1 },
                },
                  e.disabled === true ? h('div', {
                    className: 'bf-list-btn', style: { flex: 1, minWidth: 0, cursor: 'default' },
                  }, h('span', { className: 'l', style: { textDecoration: 'line-through' }, title: label }, label),
                     h('span', { className: 'm' }, '已删除')) : h('button', {
                    className: 'bf-list-btn', style: { flex: 1, minWidth: 0 },
                    'aria-current': String((curLore || {}).id === e.id), title: label,
                    onClick: () => { setLoreId(e.id); setLoreDraft(null) },
                  }, h('span', { className: 'l' }, label),
                     h('span', { className: 'm' }, e.usedToday ? '今天用过' : '可用')),
                  e.disabled === true
                    ? h(Btn, { small: true, variant: 'ghost', disabled: !!busy, onClick: () => loreRestore(e.id) }, '恢复')
                    : h(Btn, { small: true, variant: 'ghost', disabled: !!busy, onClick: () => loreRemove(e.id) }, '删'),
                  e.disabled === true
                    ? h(Btn, { small: true, variant: 'ghost', disabled: !!busy, onClick: () => lorePurge(e.id) }, '彻底删除')
                    : null,
                )
              })
              : h('div', { className: 'bf-note' }, '卡里还没有 loreIndex。'),
          ),
          h('div', null,
            h('div', { className: 'bf-card-head' },
              h('span', { className: 'bf-card-title' }, '正文（不注入，命中才读）'),
              h('span', { className: 'bf-card-note' }, curLore ? curLore.chars + ' 字符' : ''),
              h(Sp),
              curLore && !loreDraft && !loreNew
                ? h(Btn, { small: true, variant: 'ghost', disabled: !!busy, onClick: loreStartEdit }, '编辑') : null,
            ),
            curLore && loreDraft ? h('div', null,
              h('input', {
                className: 'bf-input', style: { width: '100%' }, value: loreDraft.keys,
                placeholder: '触发词，逗号分隔', 'aria-label': '触发词',
                onChange: (e) => setLoreDraft({ ...loreDraft, keys: e.target.value }),
              }),
              h('input', {
                className: 'bf-input', style: { width: '100%', marginTop: 6 }, value: loreDraft.oneLine,
                placeholder: '一行摘要（≤40 字，会注入 prompt）', 'aria-label': '一行摘要',
                onChange: (e) => setLoreDraft({ ...loreDraft, oneLine: e.target.value }),
              }),
              h('textarea', {
                style: { marginTop: 6, minHeight: 180 }, value: loreDraft.body, 'aria-label': '见闻正文',
                onChange: (e) => setLoreDraft({ ...loreDraft, body: e.target.value }),
              }),
              h('div', { className: 'bf-edit-actions' },
                h(Btn, { small: true, disabled: !!busy, onClick: loreSave }, '保存'),
                h(Btn, { small: true, variant: 'ghost', disabled: !!busy, onClick: () => setLoreDraft(null) }, '取消'),
              ),
            ) : curLore ? h('div', null,
              h('div', { className: 'bf-note', style: { marginBottom: 6 } }, '键：' + (curLore.keys || []).join(' / ')),
              h('div', { className: 'bf-pf-sub', style: { marginBottom: 8 } }, curLore.oneLine),
              h('pre', { className: 'bf-doc', style: { maxHeight: 360 } }, curLore.body || '（正文文件缺失）'),
            ) : h('div', { className: 'bf-note' }, '选一条见闻看正文。'),
          ),
        ),
      )


      const materialsTab = h('div', { className: 'bf-pagebody' }, bankCard, loreCard)

      const budgetCard = h(Card, null,
        h('div', { className: 'bf-card-head' },
          h('span', { className: 'bf-card-title' }, '五块预算'),
          h('span', { className: 'bf-card-note' }, stats ? '合计 ' + n0(stats.total) + ' / ' + stats.totalMax : '等待编译数据'),
        ),
        per.length
          ? per.map((x) => h('div', { className: 'bf-pf-budget', key: x.name },
              h('span', { className: 'bf-note' }, PF_BLOCK_LABEL[x.name] || x.name),
              h('div', { className: 'bf-bar' }, h('i', {
                className: x.len > x.max ? 'over' : x.len > x.max * 0.9 ? 'warn' : '',
                style: { width: Math.min(100, Math.round((x.len / (x.max || 1)) * 100)) + '%' },
              })),
              h('span', { className: 'bf-pf-num' }, x.len + '/' + x.max),
            ))
          : h('div', { className: 'bf-note' }, '暂无编译数据'),
      )


      /* ── ② 本轮实际注入：五块进度条 + 命中见闻 + 降级徽标 ── */
      const injectLayers = inject && Array.isArray(inject.layers) ? inject.layers : []
      const injectHits = inject && Array.isArray(inject.hits) ? inject.hits : []
      const injectDegraded = inject && Array.isArray(inject.degraded) ? inject.degraded : []
      const injectNotes = inject && Array.isArray(inject.notes) ? inject.notes : []
      const injectCard = h('div', { 'data-block': 'persona-inject' },
        h(Card, null,
          h('div', { className: 'bf-card-head' },
            h('span', { className: 'bf-card-title' }, '本轮实际注入'),
            h('span', { className: 'bf-card-note' },
              inject
                ? (injectTag || '未知') + ' · 合计 ' + (Number(inject.total) || 0)
                  + ' / ' + (Number(inject.totalMax) || 0) + ' 字符'
                : ovd ? '暂无数据' : '正在连接…'),
            h(Sp),
            inject && Number(inject.totalMax) && Number(inject.total) > Number(inject.totalMax)
              ? h(Tag, { kind: 'err' }, '超预算') : null,
          ),
          inject
            ? h('div', null,
                injectLayers.length
                  ? injectLayers.map((l) => h('div', { className: 'bf-pf-budget', key: l.name },
                      h('span', { className: 'bf-note' }, PF_BLOCK_LABEL[l.name] || l.name),
                      h('div', { className: 'bf-bar' }, h('i', {
                        className: Number(l.max) && Number(l.chars) > Number(l.max) ? 'over'
                          : Number(l.max) && Number(l.chars) > Number(l.max) * 0.9 ? 'warn' : '',
                        style: {
                          width: Math.min(100, Math.round(
                            ((Number(l.chars) || 0) / (Number(l.max) || 1)) * 100,
                          )) + '%',
                        },
                      })),
                      h('span', { className: 'bf-pf-num' }, (Number(l.chars) || 0) + '/' + (Number(l.max) || 0)),
                    ))
                  : h('div', { className: 'bf-note' }, '这轮没有分块统计（旧版账本事件）。'),
                h('div', { className: 'bf-tools', style: { marginTop: 10 } },
                  h('span', { className: 'bf-note' }, '命中'),
                  injectHits.length
                    ? injectHits.map((x, i) => h(Tag, { kind: 'cmt', key: i },
                        (PF_HIT_LABEL[(x && x.kind)] || (x && x.kind) || '') + ' ' + String((x && x.id) || '')))
                    : h('span', { className: 'bf-note' }, '无'),
                  h(Sp),
                  injectDegraded.length
                    ? injectDegraded.map((d0, i) => h(Tag, { kind: 'warn', key: i },
                        '降级 ' + String(d0 == null ? '' : d0)))
                    : h(Tag, { kind: 'rep' }, '无降级'),
                ),
                inject.guard
                  ? h('div', { className: 'bf-pf-sub' },
                      '守卫：' + (inject.guard.level || 'ok')
                      + (Number(inject.guard.len)
                        ? ' · ' + inject.guard.len + ' / 软线 ' + (inject.guard.softMax || '—')
                          + ' / 硬线 ' + (inject.guard.hardMax || '—')
                        : ''))
                  : null,
                injectNotes.length
                  ? h('div', { className: 'bf-pf-sub' },
                      injectNotes.map((n, i) => h('div', { key: i }, '· ' + String(n == null ? '' : n))))
                  : null,
              )
            : h('div', { className: 'bf-note' },
                ovd ? '这轮账本里还没有 persona-inject 记录（未走卡链路或还没跑完）。' : '正在连接…'),
          /* W7-2 发言门控一行：解释这轮为什么说 / 不说（与被注入的口径同源，不新增请求） */
          h('div', {
            className: 'bf-tools', 'data-block': 'persona-gate',
            style: { marginTop: 10, paddingTop: 8, borderTop: '.5px solid var(--border-l2)' },
          },
            h('span', { className: 'bf-note st' }, '发言门控'),
            injectGate
              ? h(React.Fragment, null,
                  h(SpeakGateTags, { gate: injectGate }),
                  injectGate.reason ? h('span', { className: 'bf-note' }, '· ' + injectGate.reason) : null,
                  injectGate.featText ? h('span', { className: 'bf-note' }, '· ' + injectGate.featText) : null,
                )
              : h('span', { className: 'bf-note' }, ovd ? '暂无数据' : '正在连接…'),
          ),
        ),
      )


      /* ── ③ 体检：说话还像它吗（近 N 条 vs 52,464 条基线） ── */
      const ckMetrics = (ck && ck.metrics) || null
      const ckN = Number(ck && ck.n) || 0
      const ckMetric = (k) => Number(ckMetrics && ckMetrics[k]) || 0
      // 至少有一个已知指标才算「有数据」；半截 metrics 按暂无数据处理，别渲染一排 0 假装体检过
      const ckHasMetrics = !!ckMetrics && ['medianChars', 'periodPerComment', 'emojiRatio', 'questionRatio', 'avoidHits']
        .some((k) => Number.isFinite(Number(ckMetrics[k])))
      const ckView = PF_CHECKUP_VERDICT[(ck && ck.verdict && ck.verdict.level) || 'ok'] || PF_CHECKUP_VERDICT.ok
      const ckSamples = (ck && Array.isArray(ck.samples) ? ck.samples : [])
        .filter((s0) => s0 && typeof s0 === 'object')
      const ckReasons = ck && ck.verdict && Array.isArray(ck.verdict.reasons) ? ck.verdict.reasons : []
      const checkupCard = h('div', { 'data-block': 'persona-checkup' },
        h(Card, null,
          h('div', { className: 'bf-card-head' },
            h('span', { className: 'bf-card-title' }, '体检'),
            h('span', { className: 'bf-card-note' },
              ck && ckN
                ? '近 ' + ckN + ' 条 vs 52,464 条基线 · 窗口 ' + (Number(ck.windowDays) || 14) + ' 天'
                : ck ? '暂无数据' : '正在连接…'),
            h(Sp),
            ck && ckN ? h(Tag, { kind: ckView.kind }, ckView.text) : null,
          ),
          !ck || !ckN || !ckHasMetrics
            ? h('div', { className: 'bf-note' },
                ck ? '暂无数据' + (ckReasons[0] ? '：' + ckReasons[0] : '') : '正在连接…')
            : h('div', null,
                /* §9.2：结论先说。原来的顺序是「四个指标 → 原因」，要读到最底下才知道该不该慌 */
                h('div', { className: 'bf-verdict' },
                  h(Tag, { kind: ckView.kind }, ckView.text),
                  h('span', { className: 'bf-note' },
                    ckReasons.length ? ckReasons.join('；') : '各项指标都在基线附近。')),
                h('div', { className: 'bf-grid-4' },
                  h(Metric, { label: '中位字数', value: String(ckMetric('medianChars')) + ' 字', foot: '基线 19 字' }),
                  h(Metric, { label: '句号 / 条', value: ckMetric('periodPerComment').toFixed(3), foot: '基线 0.170' }),
                  h(Metric, { label: '表情占比', value: pctText(ckMetric('emojiRatio')), foot: '基线 31.4%' }),
                  h(Metric, { label: '问号占比', value: pctText(ckMetric('questionRatio')), foot: '基线 7.4%' }),
                ),
                h('div', { className: 'bf-tools', style: { marginTop: 8 } },
                  h('span', { className: 'bf-note' }, '禁用词命中 ' + pctText(ckMetric('avoidHits')) + '（基线 0）'),
                  h(Sp),
                  h('span', { className: 'bf-note' }, '样本 ' + ckN + ' 条'),
                ),
                ckSamples.length
                  ? h('div', { style: { marginTop: 8 } }, ckSamples.slice(0, 5).map((s0, i) => h('div', {
                      key: (s0.bvid || '') + i,
                      style: { padding: '6px 0', borderTop: i ? '.5px solid var(--border-l2)' : 0 },
                    },
                      h('div', { style: { fontSize: 13, lineHeight: '20px' } }, (i + 1) + '. ' + String(s0.text || '')),
                      h('div', { className: 'bf-note' },
                        [s0.bvid || '', s0.t ? hhmm(s0.t) : ''].filter(Boolean).join(' · ')),
                    )))
                  : null,
              ),
        ),
      )


      /* ── ④ 换卡对比：改了卡有变好吗（按 personaTag 分组，各 3 条评论 + 赞） ── */
      const histTags = (hist && Array.isArray(hist.tags) ? hist.tags : [])
        .filter((g) => g && typeof g === 'object')
      const historyCard = h('div', { 'data-block': 'persona-history' },
        h(Card, null,
          h('div', { className: 'bf-card-head' },
            h('span', { className: 'bf-card-title' }, '换卡对比'),
            h('span', { className: 'bf-card-note' },
              histTags.length
                ? histTags.length + ' 组人设 · 每组近 3 条评论 + 赞'
                : hist ? '暂无数据' : '正在连接…'),
          ),
          histTags.length
            ? h('div', { className: 'bf-grid-2' }, histTags.map((g) => h('div', {
                key: String(g.personaTag || ''),
                style: {
                  border: '.5px solid var(--border-l2)', borderRadius: 12,
                  padding: '10px 12px', background: 'var(--bg-layer-1)',
                },
              },
                h('div', { className: 'bf-tools' },
                  h('span', { className: 'bf-strong', style: { fontSize: 13, lineHeight: '20px' } },
                    String(g.personaTag || '未知')),
                  h(Sp),
                  h('span', { className: 'bf-note' },
                    (Number(g.rounds) || 0) + ' 轮 · 赞 ' + (Number(g.likes) || 0)),
                  g.lastAt ? h('span', { className: 'bf-note' }, hhmm(g.lastAt)) : null,
                ),
                (Array.isArray(g.samples) ? g.samples : []).filter((s0) => s0 && typeof s0 === 'object').length
                  ? (Array.isArray(g.samples) ? g.samples : [])
                      .filter((s0) => s0 && typeof s0 === 'object').map((s0, i) => h('div', {
                      key: i, style: { padding: '6px 0', borderTop: '.5px solid var(--border-l2)' },
                    },
                      h('div', { style: { fontSize: 13, lineHeight: '20px' } }, String(s0.text || '')),
                      h('div', { className: 'bf-note' }, (s0.bvid || '') + ' · 赞 ' + (Number(s0.likes) || 0)),
                    ))
                  : h('div', { className: 'bf-note', style: { marginTop: 6 } }, '这版人设还没有评论样本。'),
              )))
            : h('div', { className: 'bf-note' },
                hist ? '还没有 persona-inject 归因数据（跑过卡轮后出现）。' : '正在连接…'),
        ),
      )



      /* ── ③ 质量：体检 / 本轮注入 / 预算 / L0 / 今日状态 / 欠账；换卡对比与编译产物默认折叠 ── */
      const qualityTab = h('div', { className: 'bf-pagebody' },
        h('div', { className: 'bf-grid-2' }, checkupCard, injectCard),
        h('div', { className: 'bf-grid-2' },
        h(Card, null,
          h('div', { className: 'bf-card-head' },
            h('span', { className: 'bf-card-title' }, 'L0 六条'),
            h('span', { className: 'bf-card-note' }, l0 ? (l0.ok ? '全部通过' : '有未通过项') : '暂无'),
            h(Sp),
            h(Tag, { kind: l0checks.length && l0pass === l0checks.length ? 'rep' : 'warn' },
              'L0 ' + l0pass + '/' + (l0checks.length || 6)),
          ),
          l0checks.length
            /* §9.2：六条判据原来是一张三列表格，六行里五行的「明细」是空的；改成两列紧凑清单 */
            ? h('div', { className: 'bf-l0list' }, l0checks.map((c) => h('div', { className: 'bf-l0row', key: c.id },
                h(Tag, { kind: c.level === 'pass' ? 'rep' : c.level === 'warn' ? 'warn' : 'err' },
                  c.level === 'pass' ? '通过' : c.level === 'warn' ? '警示' : '未过'),
                h('span', { className: 'n' }, c.name),
                h('span', { className: 'd' }, c.detail || ''),
              )))
            : h('div', { className: 'bf-note' }, '暂无 L0 结果'),
        ),

          budgetCard,
        ),
        h(Card, null,
          h('div', { className: 'bf-card-head' },
            h('span', { className: 'bf-card-title' }, '今日状态'),
            h('span', { className: 'bf-card-note' }, '注入 P3 的那一块：心情 / 时段由当天日期决定'),
          ),
        h('div', { className: 'bf-grid-4' },
          h(Metric, { label: '今日日期', value: (st && st.date) || '—', foot: 'mood seed 固定' }),
          h(Metric, {
            label: '心情', value: (st && st.mood && st.mood.label) || '—',
            foot: '精力 ' + ((st && st.mood && st.mood.energy) ?? '—'),
          }),
          h(Metric, {
            label: '时段', value: (st && st.timeOfDay && st.timeOfDay.label) || '—',
            foot: '上限 ' + ((st && st.timeOfDay && st.timeOfDay.maxChars) ?? '—') + ' 字',
          }),
          h(Metric, { label: '沉默计数', value: String((st && st.skipStreak) ?? 0), foot: '连续没接上话' }),
        ),

        h('div', { className: 'bf-grid-2' },
          h(Card, null,
            h('div', { className: 'bf-card-head' },
              h('span', { className: 'bf-card-title' }, '欠账'),
              h('span', { className: 'bf-card-note' }, '宿主算，模型不用数'),
            ),
            h('div', { className: 'bf-chips' },
              debtKeys.map((k) => h(Tag, { kind: 'warn', key: k }, '欠 ' + PF_DEBT_LABEL[k])),
              st && st.recent && st.recent.debt && st.recent.debt.judgeHeavy
                ? h(Tag, { kind: 'warn' }, '判断收尾偏多') : null,
              !debtKeys.length && !(st && st.recent && st.recent.debt && st.recent.debt.judgeHeavy)
                ? h(Tag, { kind: 'rep' }, '无欠账') : null,
            ),
            h('div', { className: 'bf-pf-sub' },
              '最近 5 条形态：' + ((st && st.recent && st.recent.forms5 && st.recent.forms5.join(' / ')) || '—')),
          ),
        ),

          h(Fold, {
            id: 'cmp', label: '换卡对比', open: isFold('cmp'), onToggle: setFoldOpen,
            sub: histTags.length ? histTags.length + ' 组人设 · 改了卡有变好吗' : (hist ? '还没有数据' : '正在连接…'),
          }, historyCard),
        ),
        h(Fold, {
          id: 'preview', label: '编译产物', open: isFold('preview'), onToggle: setFoldOpen,
          sub: pvInjected ? (pv.tag || '') + ' · ' + pvInjected.length + ' 字符 · C1/C2 与线上注入同源' : '暂无编译结果',
        },
          h(Card, { p0: true },
            h('div', { className: 'bf-card-head' },
              h('span', { className: 'bf-card-title' }, '编译产物'),
              h('span', { className: 'bf-card-note' }, pvInjected ? pvInjected.length + ' 字符 · ' + (pv.tag || '') : '暂无'),
            ),
            pvInjected
              ? h('div', null,
                  h('div', { className: 'bf-note', style: { marginBottom: 8 } },
                    '前段（C1）插在章程之前、后段（C2）插在整轮 prompt 末尾；两段与线上注入逐字节一致，这里按 C1 → C2 拼接展示。'),
                  h('pre', { className: 'bf-doc', style: { maxHeight: 360 } }, pvInjected),
                  (pv.notes || []).map((n, i) => h('div', { className: 'bf-note', key: i, style: { marginTop: 4 } }, '· ' + n)),
                )
              : h('div', { className: 'bf-note' }, '暂无编译结果'),
          ),

        ),
        h('div', { className: 'bf-sech', style: { marginTop: 8 }, role: 'heading', 'aria-level': '3' },
          h('span', { className: 'bf-sech-t' }, '高级'), h('span', { className: 'bf-note' }, '平时不用动')),
        h('details', { className: 'bf-group' },
          h('summary', null, '高级：JSON 编辑（保存写入用户卡并留版本快照）'),
          h('div', { style: { marginTop: 8 } },
            h('textarea', {
              className: 'bf-json', 'aria-label': '人设卡 JSON',
              value: jsonDraft == null ? JSON.stringify(card || {}, null, 2) : jsonDraft,
              onChange: (e) => setJsonDraft(e.target.value),
            }),
            jsonErr ? h('div', { className: 'bf-inline-err', style: { marginTop: 8 } }, jsonErr) : null,
            h('div', { className: 'bf-edit-actions' },
              h(Btn, { variant: 'primary', disabled: !card || !!busy, onClick: saveCard }, '保存并生效'),
              h(Btn, {
                variant: 'ghost', disabled: jsonDraft == null,
                onClick: () => { setJsonDraft(null); setJsonErr('') },
              }, '重置为当前卡'),
            ),
            h('div', { className: 'bf-pf-sub' },
              '保存会校验 schema + L0 前六条（红线三件套/禁止句/手段表/词频/矛盾/示例），失败返回字段级错误。'),
          ),
        ),

        h(LegacyFallback, { legacy, onChanged: refreshAll }),
        h(Fold, { id: 'vers', label: '版本快照', open: isFold('vers'), onToggle: setFoldOpen,
          sub: versions.length + ' 份 · 保留最近 20 份' }, h('div', { style: { paddingTop: 10 } },
        h(Card, null,
          h('div', { className: 'bf-card-head' },
            h('span', { className: 'bf-card-title' }, '版本快照'),
            h('span', { className: 'bf-card-note' }, versions.length + ' 份 · 保留最近 20 份'),
          ),
          versions.length
            ? h('div', { className: 'bf-tbl-wrap' }, h('table', { className: 'bf-grid' },
                h('thead', null, h('tr', null, ['快照', '时间', ''].map((t, i) => h('th', { key: i }, t)))),
                h('tbody', null, versions.map((v) => h('tr', { key: v.name },
                  h('td', { className: 'mono' }, v.name),
                  h('td', { className: 'mono' }, new Date(v.mtime).toLocaleString()),
                  h('td', null,
                    h(Btn, { small: true, variant: 'ghost', disabled: !!busy, onClick: () => restore(v.name) }, '回滚')),
                ))),
              ))
            : h('div', { className: 'bf-note' }, '还没有版本快照；保存卡或回滚后会出现。'),
        ),

        )),
      )

      const tabsBar = h('div', { className: 'bf-pftabs', role: 'tablist', 'aria-label': '人设' },
        PERSONA_TABS.map(([k, label]) => h('button', {
          key: k, role: 'tab', 'aria-selected': String(tab === k), onClick: () => setTab(k),
        }, label)))

      /* 「现在是谁」一行：名字 / 版本 / 生效状态 / L0 / 字符数 / 上轮注入。v4 在页头工具栏、这一行、
       * 人设卡标题各说一遍；现在只在这里说，卡标题只留 id 与许可。 */
      const whoName = cur ? (cur.name || cur.id) : (card ? (card.name || card.id) : '')
      const whoVersion = cur?.version || card?.version || ''
      const whoNow = whoName ? whoName + (whoVersion ? ' @' + whoVersion : '') : ''
      const identity = (cur ? (cur.name || cur.id) : (card ? card.name : '未加载'))
        + (cur?.version ? ' @' + cur.version : '') + ' · ' + modeInfo.text
        + (l0checks.length ? ' · L0 ' + l0pass + '/' + l0checks.length : '')
        + (stats ? ' · ' + n0(stats.total) + '/' + stats.totalMax + ' 字符' : '')
      const pfLoaded = !!(persona && persona.data) || !!(initial && initial.persona)
      const budgetPct = stats && stats.totalMax
        ? Math.min(100, Math.round((n0(stats.total) / stats.totalMax) * 100)) : null
      /* §9.2 页头卡：吉祥物 + 卡名@版本 + 生效标签 + 许可 + 一句自述 + 四个事实 + 字符预算条。
       * 原来的 .bf-who 把这些塞成三行小字，L0 / 语料 / 字符 / 上轮注入四个数全挤在一句话里。 */
      const head = h('div', { className: 'bf-phead', 'data-block': 'persona-who', title: identity },
        h(Mascot, { alt: '' }),
        h('div', { className: 'bf-phead-tx' },
          h('div', { className: 'bf-phead-name' },
            whoNow || (pfLoaded ? '未加载' : '正在连接…'),
            whoNow ? h(Pill, { tone: legacy ? 'warn' : mode === 'card' ? 'ok' : 'err' }, modeInfo.text) : null),
          card && card.identity && card.identity.oneLiner
            ? h('div', { className: 'bf-phead-line' }, card.identity.oneLiner) : null,
          card && card.license ? h('div', { className: 'bf-phead-lic' }, '许可 ' + card.license) : null,
          h('div', { className: 'bf-whos' },
            'L0 ' + l0pass + '/' + (l0checks.length || 6)
            + ' · 语料 ' + ((d.bank || {}).total ?? 0) + ' 条'
            + ' · 上轮注入 ',
            injectTag ? h(React.Fragment, null, h(Tag, { kind: 'like' }, injectTag),
              inject && Number(inject.totalMax)
                ? h('span', null, (Number(inject.total) || 0) + ' / ' + Number(inject.totalMax) + ' 字符') : null)
              : h('span', null, ovd ? '暂无数据' : '正在连接…')),
          budgetPct == null ? null : h('div', { className: 'bf-pbudget' },
            h('div', {
              className: 'bf-bar', role: 'img',
              'aria-label': '注入预算 ' + n0(stats.total) + ' / ' + stats.totalMax + ' 字符',
            }, h('i', {
              className: budgetPct >= 100 ? 'over' : budgetPct >= 85 ? 'warn' : '',
              style: { width: budgetPct + '%' },
            })),
            h('span', { className: 'bf-pbudget-n' }, n0(stats.total) + ' / ' + stats.totalMax + ' 字符')),
          msg ? h('div', { className: 'bf-note', role: 'status' }, msg) : null),
        h('div', { className: 'bf-phead-act' },
          tab === 'card' ? null
            : h(Btn, { small: true, variant: 'ghost', onClick: () => setTab('card') }, '换卡'),
          h(Btn, { small: true, variant: 'ghost', onClick: refreshAll, 'aria-label': '刷新人设数据' }, h(Icon, { name: 'refresh' }), '刷新')),
      )

      const body = tab === 'card' ? cardTab : tab === 'materials' ? materialsTab : qualityTab

      return h('div', { className: 'bf-pagebody' },
        legacy ? h('div', { className: 'bf-banner warn' },
          h('span', null, '配置里填了 personaPrompt：本轮走 legacy 直通，本页的卡与编译预览不生效；切预设只改 active.json，不会覆盖配置。'
            + '要回到人设卡，去「质量 → 高级 → 回滚出口」点「清空：回到人设卡」。')) : null,
        mode === 'missing' ? h('div', { className: 'bf-banner error' },
          h('span', null, '人设卡读不到：' + (health.detail || '未知原因') + '，可切一个内置预设恢复。')) : null,
        err ? h('div', { className: 'bf-banner error' }, h('span', null, '读取失败：' + err)) : null,
        /* 页头 + 子页签合成一张卡，正文另起 —— 页头是「它是谁」，不该和「改它」挤在同一块里 */
        h(Card, null, head, tabsBar),
        body)
    }

    /* ═══════════════════════ §6 今日（原「概览」，v5 一屏工作台） ═══════════════════════
     * v4 是 8 张卡竖排（约 1480px）；v5 = 提示区 → 今天数字 → 最近说的 │ 下一轮 / 近 7 天 / 上一轮 / 人设，
     * 空闲态一屏放得下；运行中多一条吸顶运行条 + 首屏实时流。
     * 五条原则：异常才出声 · 一个事实只说一遍 · 先结论后细节 · 主操作只在吸顶栏 · 渐进披露。 */

    /** 数字补间（V6-P2）：首帧直接给目标值（SSR / 冒烟不会看到 0），之后的变化用 rAF 缓动过去。
     *  只在浏览器里跑；没有 rAF 的环境直接跳到目标值，不报错。 */
    const useTween = (target, ms = 600) => {
      const t = Number(target) || 0
      const [v, setV] = React.useState(t)
      const cur = React.useRef(t)
      React.useEffect(() => {
        const from = cur.current
        if (from === t) return undefined
        if (typeof requestAnimationFrame !== 'function') { cur.current = t; setV(t); return undefined }
        const t0 = Date.now()
        let raf = 0
        const tick = () => {
          const k = Math.min(1, (Date.now() - t0) / ms)
          const next = Math.round(from + (t - from) * (1 - Math.pow(1 - k, 3)))
          cur.current = next
          setV(next)
          if (k < 1) raf = requestAnimationFrame(tick)
        }
        raf = requestAnimationFrame(tick)
        return () => cancelAnimationFrame(raf)
      }, [t, ms])
      return v
    }
    const TweenNum = ({ value }) => String(useTween(value))

    /** 环形进度（V7-D4）：conic-gradient + @property --p；首帧从 0 生长，不支持 @property 时退化为静态满环。 */
    const Ring = ({ p, off, label }) => {
      const [v, setV] = React.useState(0)
      React.useEffect(() => {
        if (typeof requestAnimationFrame !== 'function') { setV(p); return undefined }
        const raf = requestAnimationFrame(() => setV(p))
        return () => cancelAnimationFrame(raf)
      }, [p])
      return h('div', {
        className: 'bf-ring' + (off ? ' off' : ''), style: { '--p': v },
        role: 'img', 'aria-label': label,
      })
    }

    const Metric = ({ label, value, unit, foot, bar, tone }) =>
      h('div', { className: 'bf-metric' },
        h('div', { className: 'bf-metric-label' }, label),
        h('div', { className: 'bf-metric-value' }, String(value ?? '—'), unit ? h('small', null, unit) : null),
        foot ? h('div', { className: 'bf-metric-foot' }, foot) : null,
        bar == null ? null : h('div', { className: 'bf-bar' }, h('i', { className: tone || '', style: { width: bar } })),
      )

    const HEALTH_KIND = { pass: 'rep', warn: 'warn', fail: 'err' }
    const LIVE_PHASES = [['think', '思考'], ['find', '找内容'], ['watch', '看内容'], ['act', '发言']]
    const LIVE_KINDS = [['all', '全部'], ['host', '宿主'], ['tool', '工具'], ['reasoning', '推理'],
      ['text', '输出'], ['state', '状态'], ['error', '错误']]

    const liveClock = (iso) => {
      try { return new Date(iso).toTimeString().slice(0, 8) } catch { return '' }
    }

    /* V6-P3：实时流一行一个组件，事件对象本身不变就整行跳过重渲染 */
    const LiveLine = React.memo(function LiveLine({ e }) {
      const kind = e?.kind || 'text'
      const text = String(e?.text || '')
      const kindLabel = e?.tool && !text.startsWith('→') ? e.tool : (LIVE_KIND_CN[kind] || '')
      return h('div', { className: 'bf-live-line ' + kind },
        h('span', { className: 'bf-live-t' }, liveClock(e?.t)),
        h('span', { className: 'bf-live-kind' }, kindLabel),
        h('span', { className: 'bf-live-text' }, text),
      )
    })



    /** 秒表：<1h 用 mm:ss，<1d 用 h:mm:ss，≥1d 用「N 天 h:mm:ss」
     *  （原来的纯 mm:ss 跑过一小时会显示 534:21 这种没人看得懂的串） */
    const fmtMMSS = (ms) => {
      const s = Math.max(0, Math.round((Number(ms) || 0) / 1000))
      const ss = String(s % 60).padStart(2, '0')
      const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0')
      const hh = Math.floor((s % 86400) / 3600)
      if (s < 3600) return String(Math.floor(s / 60)).padStart(2, '0') + ':' + ss
      if (s < 86400) return hh + ':' + mm + ':' + ss
      return Math.floor(s / 86400) + ' 天 ' + hh + ':' + mm + ':' + ss
    }
    const n0 = (v) => Number(v) || 0

    /** 距上一轮值班过了几天（不知道就 null） */
    const daysSinceLastRun = (round) => {
      const ms = Date.parse(String((round && round.lastRunAt) || ''))
      return Number.isFinite(ms) && ms > 0 ? Math.floor((Date.now() - ms) / 86400_000) : null
    }

    /** 「跑一轮」被挡住的原因（只认「确定没准备好」的信号；探测中 / 首帧未到一律不拦） */
    const runBlockers = (data, hasData) => {
      const out = []
      if (!hasData) return out
      if (data.account && data.account.loggedIn === false) out.push('未登录')
      const h0 = data.health || {}
      if (h0.cli !== undefined && h0.cli !== null && !h0.cli) out.push('找不到 dsh CLI')
      return out
    }

    /** 需要主人处理的事（v5 把 v4 的异常横幅 + 状态条 + 人设与健康卡收成这一处）。
     *  每条 { tone: 'warn' | 'error', text, sub, act, label }；act 由 ConsolePage 统一分发。
     *  没有问题就一条都不出 —— 「一切正常」由页面上的那一行负责。 */
    function collectAlerts(data, hasData) {
      const out = []
      if (!hasData) return out
      const duty = data.duty || {}
      const round = data.round || {}
      const health = data.health || {}
      const inbox = data.inbox
      const sb = data.shadowban && typeof data.shadowban === 'object' ? data.shadowban : null
      const running = !!round.running

      /* 压审：熔断排最前（红），只是有不可见排第二（黄） */
      if (sb && sb.tripped) {
        out.push({
          tone: 'error',
          text: '疑似压审：今天已有 ' + n0(sb.todayInvisible) + ' 条评论发出后不可见，自动值班已暂停（手动跑一轮不受影响）。',
          sub: '复核 ' + n0(sb.visible) + '/' + n0(sb.checked) + ' 条公开可见',
          act: 'ack-shadowban', label: '我已确认，恢复值班',
        })
      } else if (sb && n0(sb.invisible) > 0) {
        out.push({
          tone: 'warn', text: '近 7 天 ' + sb.invisible + '/' + sb.checked + ' 条评论发出后不可见（疑似压审）',
          sub: '换主号翻一下评论区确认，别重发同文。', act: 'goto-invisible', label: '看是哪条',
          bvid: Array.isArray(sb.items) && sb.items[0] ? sb.items[0].bvid : '',
        })
      }
      if (health && health.cli !== undefined && health.cli !== null && !health.cli) {
        out.push({ tone: 'error', text: '找不到 dsh CLI，值班轮跑不起来',
          sub: '到「配置 → 模型与环境」填写 dshBin。', act: 'goto-env', label: '去设置' })
      }
      if (health && health.routeOk === false) {
        out.push({ tone: 'error', text: '控制台路由未挂载', sub: '/api/bili-fenshen 不可用：重启宿主，或检查插件是否加载成功。' })
      }
      if (round && round.lastCode != null && round.lastCode !== 0) {
        out.push({ tone: 'error', text: '上一轮异常退出（退出码 ' + round.lastCode + '）',
          sub: (round.lastWhy || '未知来源') + (round.lastRunAt ? ' · ' + hhmm(round.lastRunAt) : '')
            + ' · 看本轮报告，或到「配置 → 模型与环境 → 宿主日志」看尾部。',
          act: 'goto-last-report', label: '看报告' })
      }
      if (inbox && n0(inbox.pendingReply) > 0) {
        out.push({ tone: 'warn', text: n0(inbox.pendingReply) + ' 条回复还没跟',
          sub: '下一轮会自动扫描；想现在就跟，跑一轮。', act: 'goto-pending', label: '查看' })
      }
      if (round && round.lastRound && round.lastRound.proactiveMissing) {
        out.push({ tone: 'warn', text: '上一轮没有接话扫描记录',
          sub: '看过视频却没扫描楼中楼 —— 检查 prompts/duty.md 的「接话扫描」纪律是否生效。' })
      }
      const daysSince = daysSinceLastRun(round)
      if (!duty.autoDuty && daysSince != null && daysSince >= 7 && !running) {
        out.push({ tone: 'warn', text: '自动值班已关闭，上次运行 ' + daysSince + ' 天前',
          sub: (duty.scheduleLabel ? '排班已配：' + duty.scheduleLabel + '，' : '') + '但总开关关着。',
          act: 'auto-on', label: '开启自动值班' })
      }
      return out
    }

    /** 账号：头像 + 昵称 + 等级，点一下重新扫码。v4 的整张「当前账号」卡收进吸顶栏；
     *  粉丝 / 关注 / 硬币与值班无关，挪到「配置 → 模型与环境 → 数据位置」。 */
    function AccountChip({ account, onLogin }) {
      const [faceOk, setFaceOk] = React.useState(true)
      const a = account || null
      const uname = (a && a.uname) || ''
      const showFace = !!(a && a.face && faceOk)
      return h('button', {
        className: 'bf-acct', onClick: onLogin, 'aria-label': '重新扫码登录',
        title: a && a.mid ? uname + ' · UID ' + a.mid + ' · 点一下重新扫码' : '重新扫码登录',
      },
        h('span', { className: 'bf-avatar sm', 'aria-hidden': 'true' },
          showFace
            ? h('img', { src: a.face, alt: '', referrerPolicy: 'no-referrer', onError: () => setFaceOk(false) })
            : (uname || 'B').slice(0, 1)),
        h('span', { className: 'bf-acct-name' }, uname || '已登录'),
        a && a.level != null ? h('span', { className: 'bf-lv' }, 'LV' + a.level) : null)
    }

    /** 运行条（吸顶）：阶段 + 秒表 + 本轮已用 + 实时流开关。中止按钮只在吸顶栏，这里不重复。 */
    function RunBar({ live, round, quota, liveOpen, onToggleLive }) {
      const d = live?.data || LIVE_EMPTY
      const running = !!(d.running || (round && round.running))
      const elapsed = useElapsed(running, d.startedAt, d.elapsedMs || (round && round.elapsedMs))
      const phaseKey = (d.phase && d.phase.key) || (round && round.phase && round.phase.key) || 'think'
      const phaseLabel = (d.phase && d.phase.label) || (round && round.phase && round.phase.label) || '思考'
      const phaseIdx = Math.max(0, LIVE_PHASES.findIndex(([k]) => k === phaseKey))
      const per = (quota && quota.perRound) || (d.quota && d.quota.perRound) || null
      return h('div', { className: 'bf-runbar', role: 'status', 'aria-label': '本轮进度' },
        h('span', { className: 'bf-pill' }, h('i', { className: 'bf-dot ok', 'aria-hidden': 'true' }), '运行中'),
        h('span', { className: 'bf-live-clock', title: '本轮已运行' }, fmtMMSS(elapsed)),
        h('ol', { className: 'bf-phase', 'aria-label': '阶段：' + phaseLabel },
          LIVE_PHASES.map(([k, label], i) => h('li', { key: k, className: i < phaseIdx ? 'done' : i === phaseIdx ? 'cur' : '' }, label))),
        h(Sp),
        per
          ? h('span', { className: 'bf-note' },
              '本轮 看 ' + n0(per.picked) + ' · 赞 ' + n0(per.likes) + ' · 评 ' + n0(per.comments) + ' · 接话 ' + n0(per.proactive))
          : null,
        h(Btn, { small: true, variant: 'ghost', onClick: onToggleLive, 'aria-expanded': !!liveOpen },
          liveOpen ? '收起实时' : '展开实时'))
    }

    /** 实时流（原「运行详情」运行态）：它正在做什么。可筛选、自动滚动、断流时写明在降级轮询。 */
    function LivePanel({ live, round }) {
      const d = live?.data || LIVE_EMPTY
      const mode = live?.mode || 'poll'
      const err = live?.error || ''
      const [filter, setFilter] = React.useState('all')
      const [autoScroll, setAutoScroll] = React.useState(true)
      const bodyRef = React.useRef(null)
      const events = d.events || []
      const counts = React.useMemo(() => {
        const c = {}
        for (const e of events) { const k = (e && e.kind) || 'text'; c[k] = (c[k] || 0) + 1 }
        return c
      }, [events])
      const shown = React.useMemo(
        () => (filter === 'all' ? events : events.filter((e) => ((e && e.kind) || 'text') === filter)),
        [events, filter])
      const stats = d.stats || (round && round.stats) || {}
      const acts = stats.actions || {}
      const toolTotal = Object.values(stats.tools || {}).reduce((n, v) => n + (Number(v) || 0), 0)

      React.useEffect(() => {
        const el = bodyRef.current
        if (!el || !autoScroll) return
        /* V6-P3：平滑滚到底；不支持 scrollTo 的环境退回直接赋值 */
        if (typeof el.scrollTo === 'function') el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
        else el.scrollTop = el.scrollHeight
      }, [shown.length, autoScroll])

      const onScroll = () => {
        const el = bodyRef.current
        if (!el) return
        const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 24
        if (!nearBottom && autoScroll) setAutoScroll(false)
      }

      return h(Card, { className: 'bf-live-panel' },
        h('div', { className: 'bf-live-h' },
          h('span', { className: 'bf-note st' }, '它正在做什么'),
          h('span', { className: 'bf-note' },
            '· 工具 ' + toolTotal + ' 次 · 赞 ' + n0(acts.like) + ' · 评 ' + n0(acts.comment)
            + ' · 接话 ' + n0(acts.proactive) + ' · 扫描 ' + n0(acts.scan)),
          stats.errors ? h(Tag, { kind: 'err' }, '错误 ' + stats.errors) : null,
          h(Sp),
          LIVE_KINDS.map(([k, label]) => h('button', {
            key: k, className: 'bf-chipbtn', 'aria-pressed': String(filter === k), onClick: () => setFilter(k),
          }, label + ' ' + (k === 'all' ? events.length : (counts[k] || 0))))),
        h('div', { className: 'bf-live-body', ref: bodyRef, onScroll },
          shown.length
            ? shown.map((e, i) => h(LiveLine, { key: e?.seq != null ? e.seq : i, e }))
            : h('div', { className: 'bf-live-empty' }, '等待第一条事件…（工具调用 / 推理 / 宿主日志都会出现在这里）')),
        h('div', { className: 'bf-live-foot' },
          h('span', null, '事件 ' + events.length + (filter !== 'all' ? ' · 筛选后 ' + shown.length : '')),
          err ? h('span', { className: 'bf-live-err', role: 'status' }, err) : null,
          h('span', null, '自动滚动'),
          h(Switch, { checked: autoScroll, label: '自动滚动', onChange: setAutoScroll })))
    }

    /** 最近说的：一条一行，带状态（已回复 / 待回 / 不可见） */
    const SaidRow = React.memo(function SaidRow({ e, invisible, onClick }) {
      let status = h(Tag, null, '评论')
      if (e.type === 'reply-out') status = h(Tag, { kind: 'cmt' }, '接话')
      else if (e.type === 'dynamic') status = h(Tag, { kind: 'like' }, '动态')
      else if (invisible) status = h(Tag, { kind: 'err' }, '不可见')
      else if (e.pending > 0) status = h(Tag, { kind: 'warn' }, '待回')
      else if (e.replied) status = h(Tag, { kind: 'rep' }, '已回复')
      return h('button', {
        className: 'bf-said-r', onClick, disabled: !onClick,
        title: onClick ? '到记录里看这条视频' : undefined,
      },
        h('span', { className: 'bf-said-t' }, e.text || '（正文未存档）'),
        h('span', { className: 'bf-said-m' }, status,
          e.title ? h('span', { className: 'ti' }, e.title) : null,
          h('span', { className: 't' }, hhmm(e.t) || '')))
    })

    function TodayPage({ rt, act, persona, live, onLogin, onGo, onAlert, liveOpen, onToggleLive }) {
      const data = (rt && rt.data) || {}
      // ⭐ 真正的信封一定有内容；空对象（首帧未到 / 失败兜底）不算「有数据」，
      //    否则会把未加载状态渲染成「未登录 / 未找到 / 数据 刚刚」这类假结论。
      const hasData = !!(rt && rt.data && Object.keys(rt.data).length > 0)
      const duty = data.duty || {}
      const round = data.round || {}
      const quota = data.quota || {}
      const account = data.account || null
      const health = data.health || {}
      const presence = data.presence || null
      const running = !!round.running || !!(live && live.data && live.data.running)
      const err = (rt && rt.error) || ''

      /* 首帧未到：按最终布局画骨架，不谎报任何结论 */
      if (!hasData) {
        return h('div', { className: 'bf-pagemain' },
          h('span', { className: 'bf-sr', role: 'status' }, '正在连接…'),
          err ? h('div', { className: 'bf-banner error', role: 'alert' }, h('span', null, '连接不上：' + err)) : null,
          h('div', { className: 'bf-skel bf-skel-title' }),
          h('div', { className: 'bf-wb' },
            h('div', { className: 'bf-secs' },
              h('div', { className: 'bf-skel bf-skel-card' }),
              h('div', null,
                h('div', { className: 'bf-skel bf-skel-sec' }),
                [0, 1, 2].map((i) => h('div', { key: i, className: 'bf-skel bf-skel-row' })))),
            h('div', { className: 'bf-skel bf-skel-side' })))
      }

      const blockers = runBlockers(data, hasData)
      const alerts = React.useMemo(() => collectAlerts(data, hasData), [data, hasData])
      const sb = data.shadowban && typeof data.shadowban === 'object' ? data.shadowban : null
      const invisibleRpids = React.useMemo(
        () => (sb && Array.isArray(sb.items) ? sb.items.map((x) => Number(x && x.rpid)).filter(Number.isFinite) : []),
        [sb])

      /* ── 提示区：被挡住写原因；有问题出卡；都没事一行「一切正常」 ── */
      let line = null
      if (blockers.length) {
        line = h('div', { className: 'bf-allclear warn', role: 'status' },
          h('i', { className: 'bf-dot warn', 'aria-hidden': 'true' }),
          '「跑一轮」暂不可用（按钮已灰）：' + blockers.join('、') + ' —— 处理后自动恢复可点')
      } else if (!alerts.length) {
        const parts = ['一切正常']
        if (sb && n0(sb.checked)) parts.push('复核 ' + n0(sb.visible) + '/' + n0(sb.checked) + ' 公开可见')
        else if (health.cred) parts.push('凭证有效')
        line = h('div', { className: 'bf-allclear', role: 'status' },
          h('i', { className: 'bf-dot ok', 'aria-hidden': 'true' }), parts.join(' · '))
      }
      const alertList = alerts.length
        ? h('div', { className: 'bf-alerts', role: 'alert' }, alerts.map((a, i) =>
            h('div', { className: 'bf-alert ' + (a.tone === 'error' ? 'error' : 'warn'), key: i },
              h('i', { className: 'bf-dot ' + (a.tone === 'error' ? 'err' : 'warn'), 'aria-hidden': 'true' }),
              h('div', null,
                h('span', { className: 'bf-alert-t' }, a.text),
                a.sub ? h('span', { className: 'bf-alert-s' }, a.sub) : null),
              a.label ? h(Btn, { small: true, onClick: () => onAlert && onAlert(a) }, a.label) : null)))
        : null

      /* ── 今天：数字带自带进度。v4 的「今日产出」「配额」「运行卡上一轮」三处各说一遍，现在只说一遍 ── */
      const limits = quota.limits || {}
      const per = quota.perRound || {}
      const todayKey = dayKeyOf()
      const now = new Date()
      const cells = [
        { k: 'picked', label: '看', n: quota.picked, max: limits.perDay, off: n0(limits.perDay) === 0 },
        { k: 'likes', label: '赞', n: quota.likes, max: limits.likesPerDay, off: n0(limits.likesPerDay) === 0 },
        { k: 'comments', label: '评', n: quota.comments, max: limits.commentsPerDay, off: n0(limits.commentsPerDay) === 0 },
        /* 接话只有「每轮上限」，没有每日上限：如实不给上限与进度条，不造一个看着像配额的假数 */
        { k: 'proactive', label: '接话', n: quota.repliesProactive, max: null,
          title: '每轮主动接话配额 ' + n0(limits.replyOthersPerRound) + '（不计入每日配额）' },
        { k: 'dynamics', label: '动态', n: quota.dynamics, max: limits.dynamicsPerDay, off: n0(limits.dynamicsPerDay) === 0 },
      ]
      /* V7-L1：按「会不会真实写进 B 站」分主次 —— 评 / 接话 当主卡（环形），看 / 赞 / 动态 当次级条。
       * 数字口径不变：仍然写「已用 / 上限」，上限为 0 才标「· 已关」。 */
      const HERO_KEYS = ['comments', 'proactive']
      const cellView = (c) => {
        const used = n0(c.n)
        const max = n0(c.max)
        const ratio = max ? Math.round((used / max) * 100) : 0
        return { used, max, ratio, label: c.label + (c.off ? ' · 已关' : '') }
      }
      const heroCell = (c) => {
        const v = cellView(c)
        return h('div', { className: 'bf-hero', key: c.k, 'data-k': c.k },
          h(Ring, { p: Math.min(100, v.ratio), off: !v.max, label: c.label + ' ' + v.used + (v.max ? ' / ' + v.max : '') }),
          h('div', { className: 'bf-hero-tx' },
            h('div', { className: 'bf-tcell-v' }, h(TweenNum, { value: v.used }), v.max ? h('small', null, '/ ' + v.max) : null),
            h('div', { className: 'bf-tcell-l', title: c.title }, v.label)))
      }
      const minorCell = (c) => {
        const v = cellView(c)
        return h('div', { className: 'bf-minor', key: c.k, 'data-k': c.k },
          h('div', { className: 'bf-minor-h' },
            h('div', { className: 'bf-tcell-l', title: c.title }, v.label),
            h('div', { className: 'bf-minor-v' }, h(TweenNum, { value: v.used }), v.max ? h('small', null, '/ ' + v.max) : null)),
          h('div', { className: 'bf-bar', role: 'img', 'aria-label': c.label + ' ' + v.used + (v.max ? ' / ' + v.max : '') },
            h('i', {
              // 用满（=100%）是正常状态，只有超配才标红
              className: v.ratio > 100 ? 'over' : v.ratio >= 80 ? 'warn' : '',
              style: { width: Math.min(100, v.ratio) + '%' },
            })))
      }
      const nums = h('div', { className: 'bf-nums', 'data-block': 'overview-today' },
        h('div', { className: 'bf-heroes' }, cells.filter((c) => HERO_KEYS.includes(c.k)).map(heroCell)),
        h('div', { className: 'bf-minors' }, cells.filter((c) => !HERO_KEYS.includes(c.k)).map(minorCell)))

      /* ── 最近说的：评论 / 接话 / 动态混排。只在数据变化时算一次（v4 每次渲染都全量展开两遍） ── */
      const actData = act && act.data
      const said = React.useMemo(() => saidToday(actData, 4), [actData])
      const latest = (presence && presence.latest) || quota.latest || null
      const saidBody = said.length
        ? h('div', { className: 'bf-said' }, said.map((e, i) => h(SaidRow, {
            key: String(e.t) + ':' + i, e, invisible: e.type === 'comment' && invisibleRpids.includes(Number(e.rpid)),
            onClick: e.bvid ? () => onGo && onGo({ tab: 'records', bvid: e.bvid }) : null,
          })))
        : account && account.loggedIn === false
          ? h(EmptyState, { mascot: true, title: '还没有登录', text: '登录后才能开始。' })
          : latest
            ? [h('div', { className: 'bf-note', key: 'a' }, '今天还没说过话。'),
               /* 「上一次说的」不是今天的事实，必须写清是历史记录，否则紧挨着「今天还没说过话」看着自相矛盾 */
               h('button', { className: 'bf-said-r', key: 'b', onClick: latest.bvid ? () => onGo && onGo({ tab: 'records', bvid: latest.bvid }) : null, disabled: !latest.bvid },
                 h('span', { className: 'bf-said-t' }, latest.text),
                 h('span', { className: 'bf-said-m' }, h(Tag, null, '上一次说的'),
                   latest.title ? h('span', { className: 'ti' }, latest.title) : null,
                   latest.t ? h('span', { className: 't' }, hhmm(latest.t) ? hhmm(latest.t) : '') : null))]
            : h('div', { className: 'bf-note' }, '今天还没说过话。跑一轮后，它说过的话会出现在这里。')

      /* ── 右栏 ① 下一轮 ── */
      const nextLabel = duty.nextWindowLabel || round.nextWindowLabel || '—'
      const schedule = duty.scheduleLabel || ''
      const dormant = !duty.autoDuty && (daysSinceLastRun(round) ?? 0) >= 7 && !running
      let nextTitle = '—'
      let nextSub = ''
      let nextBtn = null
      if (running) { nextTitle = '本轮结束后'; nextSub = '下一窗口 ' + nextLabel }
      else if (duty.autoDuty) { nextTitle = nextLabel; nextSub = schedule ? '按排班：' + schedule : '按排班进行' }
      else {
        nextSub = (schedule ? '排班已配：' + schedule + '，' : '') + '但总开关关着'
        // 开启按钮只放一处：≥7 天没跑时提示卡里已经有了，这里不再重复
        if (!dormant) nextBtn = h(Btn, { small: true, variant: 'ghost', onClick: () => onAlert && onAlert({ act: 'auto-on' }) }, '开启自动值班')
      }
      /* V7-L2：距上一轮过了多久（按 lastRunAt → nextRunAt 的间隔算），算不出来就不画条 */
      const lastMs = Date.parse(String(round.lastRunAt || ''))
      const nextMs = Number(duty.nextRunAt) || 0
      const gapPct = Number.isFinite(lastMs) && nextMs > lastMs
        ? Math.max(0, Math.min(100, Math.round(((Date.now() - lastMs) / (nextMs - lastMs)) * 100)))
        : null

      /* ── 右栏 ② 近 7 天（服务端算；收赞没有数据源时给说明，不给假 0） ──
       * ⭐ trend 是「按天发评数」，本身有效；likesAvailable 只决定「收到点赞」这一格说不说。
       * 旧口径在 available:false 时连趋势都不画，等于丢掉能画的事实；但收赞那一格也不能跟着显示 0。 */
      const trend = (presence && Array.isArray(presence.trend)) ? presence.trend : []
      const likesAvail = !!presence && presence.likesAvailable !== false
      const maxTrend = Math.max(1, ...trend.map((x) => n0(x && x.count)))
      const spark = h('section', { className: 'bf-scsec' },
        h('div', { className: 'bf-sch' }, h('span', null, '近 7 天'), h(Sp),
          trend.length ? h('span', null, '被回复 ' + n0(presence.replies7d) + ' · 发评 ' + n0(presence.comments7d)) : null),
        !trend.length
          ? h('div', { className: 'bf-scs' }, (presence && (presence.note || presence.noteText)) || '暂无数据')
          : null,
        /* B站没有「收到的赞」接口：这一格永不显示数字，写清原因（否则读者会以为漏了） */
        !likesAvail
          ? h('div', { className: 'bf-scs', style: { marginTop: 4 } },
              (presence && presence.note) || '收到点赞：暂无数据源（B站不提供「收到的赞」通知）')
          : null,
        !trend.length
          ? null
          : h('div', { className: 'bf-spark', role: 'img', 'aria-label': '近 7 天每天发评' },
              trend.map((d, i) => {
                const n = n0(d.count)
                /* 0 那天画虚线占位（不是一根几乎看不见的灰条），悬停仍能看日期与数值 */
                return h('div', { className: 'bf-spark-col', key: d.date || i, title: (d.date || '') + ' · 发评 ' + n },
                  h('div', { className: 'bf-spark-bars' },
                    h('div', {
                      className: 'bf-spark-b' + (n ? '' : ' zero'),
                      style: n ? { height: Math.max(2, Math.round((n / maxTrend) * 44)) } : null,
                    })),
                  h('div', { className: 'bf-spark-l' }, String(d.date || '').slice(5)))
              }),
            maxTrend <= 1 && !trend.some((d) => n0(d.count)) ? h('div', { className: 'bf-scs' }, '近 7 天没有发言') : null))

      /* ── 右栏 ③ 上一轮：上一轮就是今天那一轮时不再重复计数；发言门控从常驻一张卡降为这里一行 ── */
      const last = round.lastRound || null
      const endedDay = last && last.endedAt ? dayKeyOf(last.endedAt) : (round.lastRunAt ? dayKeyOf(round.lastRunAt) : '')
      const reportDay = endedDay || todayKey
      const c = (last && last.counts) || {}
      const lastLines = []
      if (last) {
        lastLines.push(h('div', { className: 'bf-scs' },
          (relDayLabel(endedDay) || '—') + ' ' + (hhmm(last.endedAt) || hhmm(last.startedAt) || '—') + ' 那一轮'
          + (last.durationMs ? ' · 用时 ' + fmtDur(last.durationMs) : '')))
        if (endedDay !== todayKey) {
          lastLines.push(h('div', { className: 'bf-scs' },
            '看 ' + n0(c.views) + ' · 赞 ' + n0(c.likes) + ' · 评 ' + n0(c.comments) + (n0(c.proactive) ? ' · 接话 ' + n0(c.proactive) : '')))
        }
      } else {
        lastLines.push(h('div', { className: 'bf-scs' }, round.lastRunAt ? '上次运行 ' + round.lastRunAt.slice(0, 16).replace('T', ' ') : '还没跑过'))
      }
      /* 发言门控（W7-2 口径不变）：数据来自概览信封的 round.speakGate；缺失时给「暂无数据」而不是藏掉。
       * 纪律：观察档必须写明「观察中 / 不拦」，否则主人会以为已经在强制拦截。 */
      const gate = speakGateOf(round.speakGate)
      const gateLine = h('div', { className: 'bf-tools', 'data-block': 'overview-speak-gate',
        title: running ? '本轮为什么说 / 不说' : '上一轮为什么说 / 不说', style: { marginTop: 6 } },
        h('span', { className: 'bf-note st' }, '发言门控'),
        gate
          ? h(React.Fragment, null,
              h(SpeakGateTags, { gate }),
              gate.decision === 'throttle'
                ? h('span', null, '建议本轮最多 ' + gate.suggestedMaxComments + ' 条'
                  + (gate.mode === 'enforce' ? '（本轮评论上限压到 ' + gate.suggestedMaxComments + ' 条）'
                    : gate.mode === 'observe' ? '（观察中，不强制）' : ''))
                : null,
              gate.decision === 'forced' ? h('span', null, '被回复 / 被 @ 直接放行，仍占配额') : null,
              gate.featText ? h('span', { className: 'bf-note' }, '· ' + gate.featText) : null,
              gate.modeKnown === false ? h('span', { className: 'bf-note' }, '· mode 字段缺失或无法识别，按观察档显示（不谎称在强制拦截）') : null)
          : h('span', { className: 'bf-note' }, '暂无数据（这一轮没跑过带门控的值班，或门控已关闭）'))

      /* ── 右栏 ④ 人设一句话 ── */
      const p = (persona && persona.data) || {}
      const pact = p.active || {}
      const ph = p.health || {}
      const preset = (p.presets || []).find((x) => x.id === pact.presetId) || null
      // 生效的是用户自己编辑的卡（active.mode='file'，没有 presetId）时，preset 查不到，但 p.card 里有真实卡名
      const cardName = preset?.name || (p.card && p.card.name) || ''
      const cardVer = preset?.version || (p.card && p.card.version) || ''
      const l0checks = ((ph.l0 || {}).checks) || []
      const personaLoaded = !!persona && !!persona.data
      const personaBlock = h('section', { className: 'bf-scsec' },
        h('div', { className: 'bf-sch' }, h('span', null, '人设'), h(Sp),
          h(Btn, { small: true, variant: 'ghost', onClick: () => onGo && onGo({ tab: 'config', section: 'persona' }) }, '调整')),
        h('div', { className: 'bf-scv' }, personaLoaded ? (cardName ? cardName + (cardVer ? ' @' + cardVer : '') : (ph.mode === 'legacy' ? '旧格式人设' : '未加载')) : '正在连接…'),
        personaLoaded && cardName
          ? h('div', { className: 'bf-scs' },
              (ph.mode === 'legacy' ? 'legacy 直通' : '卡生效') + (l0checks.length ? ' · L0 ' + l0checks.filter((x) => x.level === 'pass').length + '/' + l0checks.length : ''))
          : null)

      return h('div', { className: 'bf-pagemain' },
        running ? h(RunBar, { live, round, quota, liveOpen, onToggleLive }) : null,
        running && liveOpen ? h(LivePanel, { live, round }) : null,
        line, alertList,
        h('div', { className: 'bf-wb' },
          h('div', { className: 'bf-secs' },
            h('section', null,
              h('div', { className: 'bf-sech' }, h('span', { className: 'bf-sech-t' }, '今天'),
                h('span', { className: 'bf-note' }, todayKey.slice(5) + ' 周' + WEEKDAY_CN[now.getDay()])),
              h(Card, null, nums)),
            h('section', null,
              h('div', { className: 'bf-sech' }, h('span', { className: 'bf-sech-t' }, '最近说的'), h(Sp),
                h(Btn, { small: true, variant: 'ghost', onClick: () => onGo && onGo({ tab: 'records' }) }, '全部记录')),
              saidBody)),
          h('aside', { className: 'bf-sidecard', 'aria-label': '接下来与最近' },
            h('section', { className: 'bf-scsec bf-nextbox' },
              h('div', { className: 'bf-sch' }, '下一轮', nextBtn ? h(Sp) : null, nextBtn),
              h('div', { className: 'bf-scv' }, nextTitle),
              nextSub ? h('div', { className: 'bf-scs' }, nextSub) : null,
              gapPct == null
                ? null
                : h('div', {
                    className: 'bf-bar', role: 'img',
                    'aria-label': '距上一轮已过 ' + gapPct + '%（下一轮在 ' + nextLabel + '）',
                    title: '距上一轮已过 ' + gapPct + '%',
                  }, h('i', { style: { width: gapPct + '%' } }))),
            spark,
            h('section', { className: 'bf-scsec' },
              h('div', { className: 'bf-sch' }, '上一轮', h(Sp),
                h('button', { className: 'bf-link', onClick: () => onAlert && onAlert({ act: 'goto-report', day: reportDay }) }, '本轮报告')),
              lastLines,
              gateLine),
            personaBlock)))
    }

    /* ═══════════════════════ §9 页面壳（3 页签，v5） ═══════════════════════ */

    /** 吸顶栏：页签 + 运行状态 + 账号 + 唯一主操作。v4 的页头（标题 + 介绍 + 工具条，约占 110px）取消。 */
    function ConsoleHeader({ tab, onTab, rt, live, onLogin, onRun, onStop, runBusy }) {
      const data = (rt && rt.data) || {}
      const hasData = !!(rt && rt.data && Object.keys(rt.data).length > 0)
      const running = !!(data.round && data.round.running) || !!(live && live.data && live.data.running)
      const account = data.account || null
      const loggedIn = !!account && account.loggedIn !== false
      const blockers = runBlockers(data, hasData)
      const canRun = !blockers.length
      return h('header', { className: 'bf-hd' },
        h('h1', { className: 'bf-sr' }, 'B站分身 · ' + (PAGE_TITLE[tab] || '')),
        h('nav', { className: 'bf-tabs', role: 'tablist', 'aria-label': '控制台页面' },
          TABS.map(([k, label]) => h('button', {
            key: k, role: 'tab', 'aria-selected': String(tab === k), id: 'bf-tab-' + k,
            'aria-controls': 'bf-panel-' + k, title: PAGE_INTRO[k], onClick: () => onTab(k),
          }, label, h('span', { className: 'bf-tab-ic', 'aria-hidden': 'true' }, h(Icon, { name: TAB_ICON[k], size: 16 }))))),
        h('div', { className: 'bf-hdr' },
          h('span', { className: 'bf-hdst', role: 'status' },
            !hasData
              ? '正在连接…'
              : running
                ? [h('i', { className: 'bf-dot ok', 'aria-hidden': 'true', key: 'd' }), '运行中']
                : (data.duty || {}).autoDuty
                  ? '自动值班开'
                  : [h('i', { className: 'bf-dot', 'aria-hidden': 'true', key: 'd' }), '自动值班已关']),
          h(Freshness, { seenAt: rt && rt.seenAt, mode: (rt && rt.mode) || 'poll', error: (rt && rt.error) || '', hasData }),
          h('span', { className: 'bf-vr', 'aria-hidden': 'true' }),
          h(IconBtn, { label: '刷新', onClick: () => rt && rt.refresh() }, h(Icon, { name: 'refresh' })),
          !hasData
            ? null
            : loggedIn
              ? h(AccountChip, { account, onLogin })
              : h(Btn, { small: true, onClick: onLogin }, h(Icon, { name: 'qr' }), T.login),
          running
            ? h(Btn, { variant: 'danger', onClick: onStop }, h(Icon, { name: 'stop' }), T.stop)
            : h(Btn, {
                variant: 'primary', onClick: onRun, disabled: !canRun || !!runBusy,
                title: canRun ? '按当前配置跑一轮值班' : '暂不可用：' + blockers.join('、'),
                'aria-disabled': !canRun,
                'aria-busy': runBusy ? 'true' : undefined,
              }, h('span', { className: runBusy ? 'bf-spin' : '', style: { display: 'inline-flex' } },
                h(Icon, { name: runBusy ? 'spin' : 'play' })), runBusy ? '启动中…' : T.run)))
    }

    /** 配置页：左侧 5 组常驻，点哪组只看哪组 */
    function ConfigPage({ ov, initial, section, onSection, persona, initialPersonaTab, initialPersonaPage }) {
      const cur = CFG_ALIAS[section] || section
      return h('div', { className: 'bf-cfg' },
        h('nav', { className: 'bf-cfgnav', 'aria-label': '配置分组' },
          CFG_SECTIONS.map(([k, label]) => h('button', {
            key: k, 'aria-current': String(cur === k), onClick: () => onSection(k),
          }, h('span', { className: 'bf-nav-ic', 'aria-hidden': 'true' }, h(Icon, { name: CFG_ICON[k], size: 16 })), label)),
          h('div', { className: 'bf-cfgtip' }, '改了要保存才生效；保存只写覆盖层，不动你的配置文件。')),
        h('div', { className: 'bf-config', style: { gap: 0 } },
          h(ConfigPane, { ov, initial, section: cur, persona, initialPersonaTab, initialPersonaPage })))
    }

    function ConsolePage(props) {
      const p = props || {}
      const init = p.initialData || null
      const TAB_IDS = TABS.map(([k]) => k)
      const initTab = TAB_ALIAS[p.initialTab] || p.initialTab || 'today'
      const [tab, setTabRaw] = React.useState(TAB_IDS.includes(initTab) ? initTab : 'today')
      const [recView, setRecView] = React.useState(p.initialTab === 'reports' || p.initialView === 'reports' ? 'reports' : 'feed')
      /* 记录页的筛选 / 搜索 / 展开状态放在这里：切走再切回来不丢（v4 切页签即卸载，展开态全丢） */
      const [recUi, setRecUi] = React.useState(null)
      /* 深链目标：提示卡「看是哪条 / 查看回复」→ 记录页拉开对应轮与视频 */
      const [recTarget, setRecTarget] = React.useState(p.initialView === 'seen' ? { filter: 'view' } : null)
      const [recKey, setRecKey] = React.useState(0)
      const [reportDay, setReportDay] = React.useState(null)
      const [cfgSection, setCfgSection] = React.useState(() => {
        if (p.initialTab === 'persona' || p.initialPersonaTab) return 'persona'
        const s = CFG_ALIAS[p.initialSub] || p.initialSub
        return CFG_SECTIONS.some(([k]) => k === s) ? s : 'rhythm'
      })
      const [liveOpen, setLiveOpen] = React.useState(true)
      const [loginOpen, setLoginOpen] = React.useState(false)
      /* 动作回执：/run、/stop、/duty 这类「点一下就该有反应」的操作，失败必须说话 */
      const [notice, setNotice] = React.useState(null)
      const noticeTimer = React.useRef(null)
      const showNotice = React.useCallback((tone, text) => {
        setNotice({ tone, text })
        if (noticeTimer.current) clearTimeout(noticeTimer.current)
        noticeTimer.current = setTimeout(() => setNotice(null), 8000)
      }, [])
      React.useEffect(() => () => { if (noticeTimer.current) clearTimeout(noticeTimer.current) }, [])

      /* 每个页签记住自己的滚动位置 */
      const rootRef = React.useRef(null)
      const scrollMemo = React.useRef({})
      React.useEffect(() => {
        const el = rootRef.current
        if (el) el.scrollTop = scrollMemo.current[tab] || 0
      }, [tab])
      const leave = (next, reset) => {
        if (rootRef.current) scrollMemo.current[tab] = rootRef.current.scrollTop
        if (reset) scrollMemo.current[next] = 0
      }
      const setTab = (next) => { if (next === tab) return; leave(next, false); setTabRaw(next) }

      /* 实时信封：概览 + 账号 + 运行态（唯一数据源） */
      const rt = useRealtime(init?.ov)
      const data = rt.data || null
      const running = !!(data && data.round && data.round.running)
      /* 活动流：今日页（最近说的）15s 慢轮询；记录页在运行中才 3s */
      const actHook = useActivity(running && tab === 'records', tab === 'today' || tab === 'records')
      const act = actHook.data ? actHook : (init?.act ? { ...actHook, data: init.act } : actHook)
      const personaHook = usePersona(tab === 'today' || tab === 'config')
      const persona = personaHook.data ? personaHook : (init?.persona ? { ...personaHook, data: init.persona } : personaHook)
      /* 事件流：只在今日页需要 */
      const liveHook = useLive(tab === 'today')
      const live = p.live || liveHook

      const onToggle = React.useCallback(async (v) => {
        try {
          const r = await apiPost('/duty', { autoDuty: v })
          if (r && r.ok === false) showNotice('error', '自动值班开关没保存成功：' + (r.error || '未知错误'))
          else showNotice('ok', v ? '已开启自动值班：从下一个排班点开始' : '已关闭自动值班')
        } catch (e) {
          showNotice('error', '自动值班开关没保存成功：' + String(e?.message ?? e))
        }
        rt.refresh()
      }, [rt.refresh, showNotice])
      const [runBusy, setRunBusy] = React.useState(false)
      const onRun = React.useCallback(async () => {
        let r = null
        setRunBusy(true)
        try {
          r = await apiPost('/run')
        } catch (e) {
          showNotice('error', '启动失败：' + String(e?.message ?? e))
          rt.refresh()
          return
        } finally {
          setRunBusy(false)
        }
        /* runDuty 的失败是「HTTP 200 + started:false + error」：
           找不到 CLI / 上一轮没结束 / overlay 写不出，全走这条，不提示就等于没反应。 */
        if (r && r.started === false && r.error) {
          showNotice('error', '这一轮没跑起来：' + r.error)
          rt.refresh()
          return
        }
        if (r && r.ok === false) {
          showNotice('error', '启动失败：' + (r.error || '未知错误'))
          rt.refresh()
          return
        }
        rt.refresh()
        liveHook.refresh()
        if (r?.started || r?.ok) { setLiveOpen(true); setTab('today') }
      }, [rt.refresh, liveHook.refresh, showNotice, tab])
      const onStop = React.useCallback(async () => {
        if (!await askConfirm({ title: '中止本轮值班？', text: '子进程会被杀掉，本轮不会留下完整报告。', confirmText: '中止', danger: true })) return
        try {
          const r = await apiPost('/stop')
          if (r && r.ok === false) showNotice('error', '中止失败：' + (r.error || '未知错误'))
          else showNotice('ok', '已中止本轮')
        } catch (e) {
          showNotice('error', '中止失败：' + String(e?.message ?? e))
        }
        rt.refresh()
        liveHook.refresh()
      }, [rt.refresh, liveHook.refresh, showNotice])
      const onAckShadowban = React.useCallback(async () => {
        try {
          const r = await apiPost('/shadowban/ack')
          if (r && r.ok === false) showNotice('error', '恢复失败：' + (r.error || '未知错误'))
          else showNotice('ok', '已确认：自动值班恢复，之后再有不可见记录会重新计数')
        } catch (e) {
          showNotice('error', '恢复失败：' + String(e?.message ?? e))
        }
        rt.refresh()
      }, [rt.refresh, showNotice])
      const onLogin = React.useCallback(() => { window.dispatchEvent(new CustomEvent('bf-login')) }, [])
      React.useEffect(() => {
        const open = () => setLoginOpen(true)
        window.addEventListener('bf-login', open)
        return () => window.removeEventListener('bf-login', open)
      }, [])
      const onLoggedIn = React.useCallback(() => {
        setLoginOpen(false)
        rt.refresh(); personaHook.refresh()
      }, [rt.refresh, personaHook.refresh])

      /** 站内跳转：{ tab, section?, bvid? }。带 bvid = 深链到记录里的那条视频 */
      const go = React.useCallback((dst) => {
        const d = dst || {}
        const next = TAB_ALIAS[d.tab] || d.tab || 'today'
        if (next === 'config' && d.section) setCfgSection(d.section)
        if (next === 'records' && d.bvid) {
          setRecView('feed'); setRecUi(null); setRecTarget({ bvid: d.bvid }); setRecKey((k) => k + 1)
        }
        if (next === tab) { scrollMemo.current[tab] = 0; if (rootRef.current) rootRef.current.scrollTop = 0 }
        else { leave(next, true); setTabRaw(next) }
      }, [tab])
      /** 提示卡的按钮：把人直接带到能处理的地方 */
      const onAlert = React.useCallback((a) => {
        const link = (t) => {
          setRecView('feed'); setRecUi(null); setRecTarget(t); setRecKey((k) => k + 1)
          if (tab === 'records') { scrollMemo.current.records = 0; if (rootRef.current) rootRef.current.scrollTop = 0 }
          else { leave('records', true); setTabRaw('records') }
        }
        const report = (day) => {
          if (day) setReportDay(day)
          setRecView('reports')
          if (tab === 'records') { scrollMemo.current.records = 0; if (rootRef.current) rootRef.current.scrollTop = 0 }
          else { leave('records', true); setTabRaw('records') }
        }
        switch (a && a.act) {
          case 'login': onLogin(); return
          case 'ack-shadowban': onAckShadowban(); return
          case 'auto-on': onToggle(true); return
          case 'goto-env': setCfgSection('env'); go({ tab: 'config', section: 'env' }); return
          case 'goto-pending': link({ filter: 'reply-in' }); return
          case 'goto-invisible': link({ filter: 'comment', bvid: a.bvid }); return
          case 'goto-last-report': case 'goto-report': report(a.day || dayKeyOf()); return
          default: return
        }
      }, [tab, go, onLogin, onAckShadowban, onToggle])

      const sb = data && data.shadowban && typeof data.shadowban === 'object' ? data.shadowban : null
      const invisible = sb && Array.isArray(sb.items) ? sb.items : null

      /* 记录空态要能直接「跑一轮」，和吸顶栏用同一个 runBlockers */
      const runBlocked = runBlockers((rt && rt.data) || {}, !!(rt && rt.data && Object.keys(rt.data).length > 0))

      let body = null
      if (tab === 'today') {
        body = h(TodayPage, {
          rt, act, persona, live, onLogin, onGo: go, onAlert, liveOpen,
          onToggleLive: () => setLiveOpen((v) => !v),
        })
      } else if (tab === 'records') {
        body = h(RecordsPage, {
          key: 'rec-' + recKey,
          data: act.data, view: recView,
          onView: (v) => { if (v === 'refresh') { actHook.refresh(); return } setRecView(v) },
          initial: init && init.reports ? { reports: init.reports } : null,
          target: recTarget, ui: recUi, onUi: setRecUi, invisible,
          fetchError: actHook.error, reportDay, onReportDay: setReportDay,
          loading: !act.data && !actHook.error,
          onRun, runBusy, runBlocked,
        })
      } else if (tab === 'config') {
        body = h(ConfigPage, {
          ov: { data }, initial: init?.config, section: cfgSection, onSection: setCfgSection,
          persona, initialPersonaTab: p.initialPersonaTab,
          initialPersonaPage: init?.personaPage || p?.persona || null,
        })
      }

      return h('div', { className: 'bf-console bf-root', 'data-tab': tab, ref: rootRef },
        h('div', { className: 'bf-page bf-page-v5' },
          h(ConsoleHeader, { tab, onTab: setTab, rt, live, onLogin, onRun, onStop, runBusy }),
          h('section', {
            role: 'tabpanel', id: 'bf-panel-' + tab, 'aria-labelledby': 'bf-tab-' + tab,
            style: { display: 'flex', flexDirection: 'column', minWidth: 0 },
          }, body),
        ),
        /* V6-P2：回执改成固定在底部居中的 toast，不再挤占首屏（原来插在吸顶栏下面会把工作台往下顶） */
        notice ? h('div', {
          className: 'bf-toast ' + (notice.tone === 'ok' ? 'ok' : 'error'), role: 'status', 'aria-live': 'polite',
        },
          h('span', null, notice.text),
          h(Btn, { small: true, variant: 'ghost', onClick: () => setNotice(null) }, '知道了'),
        ) : null,
        loginOpen ? h(LoginModal, { onClose: () => setLoginOpen(false), onLoggedIn }) : null,
        h(ConfirmHost),
      )
    }

    /* ─── 设置页瘦身版（settings.section：安装自检 + 打开控制台） ─── */

    let ctxLayout = null

    function SettingsEntry() {
      const rt = useRealtime(undefined, { sse: false })
      const diag = useDiagnose()
      const a = (rt.data && rt.data.account) || {}
      return h('div', { className: 'bf-console', style: { display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 760 } },
        h('div', null,
          h('h2', { style: { margin: 0, fontSize: 18, lineHeight: '26px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)' } }, 'B站分身'),
          h('div', { className: 'bf-note', style: { marginTop: 4 } },
            '让小号在B站保持存在感；安装自检、账号与完整控制台都在这里进入。'),
        ),
        h(Card, null,
          h('div', { className: 'bf-card-head' },
            h('span', { className: 'bf-card-title' }, '安装自检'),
            h('span', { className: 'bf-card-note' }, '检查插件依赖、MCP 连接、登录与模型是否就绪'),
          ),
          h(DiagnosePanel, {
            report: diag.report, loading: diag.loading, error: diag.error, onRun: diag.run, compact: true,
          }),
        ),
        h('div', { className: 'bf-tools' },
          h('span', { className: 'bf-note' },
            a.loggedIn ? '当前账号：' + (a.uname || '—') + '（UID ' + (a.mid || '—') + '）' : '当前未登录'),
          h(Sp),
          h(Btn, {
            variant: 'primary',
            onClick: () => { try { ctxLayout?.selectPanel?.(PANEL_ID) } catch { /* 老版本宿主没有该 API */ } },
          }, '打开控制台'),
        ),
      )
    }

    /* ═══════════════════════ §10 注册 ═══════════════════════ */

    /** 注册处统一套边界：页面崩了也看得见原因，而不是整块白屏。
     *  ⚠️ 类定义必须懒执行（放在 guardPage 里）：factory 期的 require('react') 在
     *  vm 直载单测里是空 stub（没有 Component），`class extends undefined` 会在
     *  工厂期就炸掉整个 client.js 加载；真宿主/渲染冒烟里 React.Component 都在。 */
    const guardPage = (Comp) => {
      if (!React || typeof React.Component !== 'function') return Comp
      class BiliFenshenBoundary extends React.Component {
        constructor(props) { super(props); this.state = { error: null } }
        static getDerivedStateFromError(error) { return { error } }
        componentDidCatch(error) { try { console.error('[bili-fenshen] 控制台渲染失败：', error) } catch (e) { /* 忽略 */ } }
        render() {
          if (this.state && this.state.error) {
            const msg = String((this.state.error && this.state.error.message) || this.state.error)
            return h('div', { className: 'bf-console bf-root', style: { padding: 16 } },
              h('div', {
                style: { color: 'var(--dsw-alias-state-error-primary,#a83a2c)', fontWeight: 600, marginBottom: 8 },
              }, '这个页面渲染时出错了'),
              h('div', { className: 'bf-note', style: { whiteSpace: 'pre-wrap', wordBreak: 'break-all' } }, msg),
              h('div', { className: 'bf-note', style: { marginTop: 8 } },
                '刷新页面即可恢复（客户端代码是页面加载时取的）；把这段报错发给主人可定位。值班调度不受影响（它跑在宿主侧）。'),
            )
          }
          return this.props.children
        }
      }
      return function BiliFenshenGuardedPage(props) {
        return h(BiliFenshenBoundary, null, h(Comp, props))
      }
    }

    /* 图标：ownerProps { size, active }；B站粉/蓝只用于侧栏图标 */
    function PanelIcon({ size = 20 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none' },
        h('rect', { x: 2.5, y: 5.5, width: 11, height: 9, rx: 2.4, fill: '#fb7299' }),
        h('rect', { x: 10.5, y: 9.5, width: 11, height: 9, rx: 2.4, fill: '#23ade5', fillOpacity: .92 }),
        h('path', { d: 'M5 3.2l2 1.8M11 3.2l-2 1.8', stroke: '#fb7299', strokeWidth: 1.4, strokeLinecap: 'round' }),
        h('path', { d: 'M13.6 7.2l2 1.8M19.6 7.2l-2 1.8', stroke: '#23ade5', strokeWidth: 1.4, strokeLinecap: 'round' }),
        h('circle', { cx: 6.2, cy: 9.6, r: .95, fill: '#fff' }),
        h('circle', { cx: 9.8, cy: 9.6, r: .95, fill: '#fff' }),
        h('circle', { cx: 14, cy: 13.6, r: .9, fill: '#fff' }),
        h('circle', { cx: 17.6, cy: 13.6, r: .9, fill: '#fff' }),
      )
    }

    const plugin = {
      inject: ['slots', 'layout'],
      apply(ctx) {
        ctxLayout = ctx.get?.('layout') ?? ctx.layout ?? ctxLayout
        ensureStyle()
        // 每个注册独立兜底：一个槽位失败不影响其余
        try {
          ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
            name: 'sidebar.panellist',
            id: PANEL_ID,
            order: 15,
            label: () => T.title,
          }, PanelIcon))
        } catch (e) { console.error('[bili-fenshen] 注册侧栏图标失败：', e) }
        try {
          ctx.slots.inject('main', () => ctx.slots.register({
            name: 'main',
            key: PANEL_ID,
          }, guardPage(ConsolePage)))
        } catch (e) { console.error('[bili-fenshen] 注册 main 面板失败：', e) }
        try {
          ctx.slots.inject('settings.section', () => ctx.slots.register({
            name: 'settings.section', id: PANEL_ID, order: 35, label: T.title,
          }, guardPage(SettingsEntry)))
        } catch (e) { console.error('[bili-fenshen] 注册设置页入口失败：', e) }
      },
    }
    // 测试钩子（render-smoke / 单测验证 W4-4 的 30s 复用）只在测试沙箱里暴露：
    // 生产包不带这个全局面（宿主只读 inject / apply，本来也不碰它）。
    if (globalThis.__BF_TEST__) plugin.__bfTest = { cachedGet, resetGetCache, GET_CACHE, GET_TTL_MS }
    return plugin
  },
})
