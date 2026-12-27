/**
 * DSH 路 dsh-golden-courtyard-forge / client.js
 * 黄金庭院工坊 —— 浏览器端经典脚本（无 JSX，不依赖任何 @deepseek-ai/* 包）。
 * 由 module loader 通过 window.__ModuleLoader__.load({ id, factory }) 注册：
 *   - 侧栏入口 sidebar.panellist → 「黄金庭院工坊」
 *   - 主面板 main（key = dsh-golden-courtyard-forge）→ 内嵌独立端口的完整工作台界面
 * 界面本身由同进程的独立 HTTP 端口（默认 38920 起）提供；侧栏只负责读取 webUrl 并 iframe 显示。
 */
window.__ModuleLoader__.load({
  id: 'dsh-golden-courtyard-forge',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement

    const PLUGIN_ID = 'dsh-golden-courtyard-forge'
    const API = '/dsh-golden-courtyard-forge'
    const PANEL_LABEL = '黄金庭院工坊'
    const FALLBACK_URL = 'http://127.0.0.1:38920/'

    const COL = {
      accent: '#f5a6d6',
      line: 'color-mix(in srgb, currentColor 16%, transparent)',
      muted: 'color-mix(in srgb, currentColor 60%, transparent)',
    }

    function ForgeIcon(props) {
      const size = Number(props && props.size) || 18
      const active = Boolean(props && props.active)
      return h('svg', {
        viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor',
        strokeWidth: active ? 2 : 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', style: { display: 'block' },
      },
        h('path', { d: 'M12 12c0-3.6 3.4-5.4 5.2-3.6s0 5.4-3.6 5.2c3.6 0 5.4 3.4 3.6 5.2s-5.4 0-5.2-3.6c0 3.6-3.4 5.4-5.2 3.6s0-5.4 3.6-5.2c-3.6 0-5.4-3.4-3.6-5.2s5.4 0 5.2 3.6Z' }),
        h('circle', { cx: 12, cy: 12, r: 1.6, fill: 'currentColor', stroke: 'none' }))
    }

    function ForgePanel() {
      const [url, setUrl] = React.useState('')
      const [err, setErr] = React.useState('')
      const [tick, setTick] = React.useState(0)
      const [loaded, setLoaded] = React.useState(false)

      React.useEffect(() => {
        let alive = true
        setErr('')
        fetch(API + '/api/state', { cache: 'no-store' })
          .then((r) => r.json())
          .then((st) => {
            if (!alive) return
            if (st && st.ok && st.webUrl) { setUrl(st.webUrl); setLoaded(true) }
            else setErr((st && st.error) || '服务端尚未就绪')
          })
          .catch((e) => { if (alive) setErr(String(e && e.message ? e.message : e)) })
        return () => { alive = false }
      }, [tick])

      const linkStyle = { fontSize: 12, color: COL.accent, textDecoration: 'none', whiteSpace: 'nowrap' }
      const btnStyle = {
        fontSize: 12, padding: '3px 9px', borderRadius: 8, cursor: 'pointer', color: 'inherit',
        background: 'color-mix(in srgb, currentColor 6%, transparent)',
        border: '1px solid ' + COL.line, fontFamily: 'inherit',
      }

      return h('div', { style: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, boxSizing: 'border-box', color: 'inherit' } },
        h('div', {
          style: {
            display: 'flex', alignItems: 'center', gap: 10, padding: '8px 14px', flexWrap: 'wrap', flex: 'none',
            borderBottom: '1px solid ' + COL.line,
          },
        },
          h('span', { style: { fontWeight: 700, fontSize: 13.5, letterSpacing: 0.3 } }, '❀ 黄金庭院工坊'),
          h('span', { style: { fontSize: 11.5, color: COL.muted } }, '角色资料提炼工作台 Pro · 语料 → 清洗 → 提炼 → 导出'),
          h('span', { style: { flex: 1 } }),
          url ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', style: linkStyle }, '↗ 在浏览器中打开') : null,
          h('button', { onClick: () => { setLoaded(false); setTick(tick + 1) }, style: btnStyle, title: '重新读取服务端状态' }, '⟳ 重新连接')),
        url
          ? (loaded ? null : h('div', { style: { padding: '24px 18px', fontSize: 12.5 } }, '正在载入界面…'))
          : h('div', { style: { padding: '24px 18px', fontSize: 12.5, lineHeight: 1.8 } },
              err ? '侧栏暂时读不到服务端状态：' + err : '正在连接黄金庭院工坊服务端…',
              h('div', { style: { color: COL.muted, marginTop: 6 } }, '也可以在新标签页打开独立端口：',
                h('a', { href: FALLBACK_URL, target: '_blank', rel: 'noopener noreferrer', style: linkStyle }, FALLBACK_URL))),
        url ? h('iframe', {
          src: url, title: '黄金庭院工坊', onLoad: () => setLoaded(true),
          style: { flex: 1, width: '100%', minHeight: 0, border: 0, background: '#14101a', display: 'block' },
        }) : null)
    }

    function apply(ctx) {
      ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PLUGIN_ID }, ForgePanel))
      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: PLUGIN_ID, order: 24, label: () => PANEL_LABEL }, ForgeIcon))
    }

    const plugin = { name: PLUGIN_ID, inject: ['slots'], apply }
    return plugin
  },
})
