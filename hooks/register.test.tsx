import { expect, test } from 'claude-code/testing'
import { splitTitle, splitSize, parseTodoFile, parseWorkState, sortTodos, basePrompt, projectTokens, isForProject } from './parse'

const PANE = {
  plugin: 'todo-hotbar',
  component: 'Pane',
  requestId: 'todo-hotbar',
  props: { title: 'TODO', isFocused: false, bodyColumns: 50, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

const MD = '# Sprint\n- [ ] **Login** — fix login · **M/L**\n- [x] gia fatto\n```\n- [ ] in codice\n```\n## Done\n- [ ] vecchio\n'
const MEM = '- acme: status=open\n  - [doing] Build iOS (details=xyz), updated 2 days ago\n  - [todo] Token .env, updated 1 day ago\n- owner-goals: x=1\n  - [todo] Focus area: sito (goal_kind=ask), updated now\n'

test('parsing file and claude-mem', async () => {
  const f = parseTodoFile('TODO.md', MD)
  expect(f.map(t => t.text)).toEqual(['**Login** — fix login'])
  expect(f[0]!.line).toBe(2)
  expect(f[0]!.section).toBe('Sprint')
  expect(parseTodoFile('tasks.txt', '- a\n- b').length).toBe(2)
  const m = parseWorkState(MEM)
  expect(m.map(t => t.text)).toEqual(['Build iOS', 'Token .env', 'Focus area: sito'])
  expect(m[0]!.isDoing).toBe(true)
  expect(m[0]!.details).toBe('details=xyz')
  // Bare list header (no state fields, no colon), real claude-mem output.
  const bare = parseWorkState('- edilferro-todo\n  - [todo] SEO + GEO (schema LocalBusiness: llms.txt), updated about 1 hour ago\n')
  expect(bare.map(t => [t.where, t.text])).toEqual([['edilferro-todo', 'SEO + GEO (schema LocalBusiness: llms.txt)']])
  // Multiline field value (owner-goals evidence) must not leak into the text.
  const ml = parseWorkState('- owner-goals\n  - [todo] Ask: X: top bar (goal_kind=ask, evidence=2026-12-15 | a\n2026-12-15 | b), updated 3 hours ago\n  - [todo] Next\n')
  expect(ml.map(t => t.text)).toEqual(['Ask: X: top bar', 'Next'])
  expect(ml[0]!.details).toBe('goal_kind=ask, evidence=2026-12-15 | a · 2026-12-15 | b')
  expect(bare.filter(t => isForProject(t, projectTokens('/Users/x/Programs/edilferro-web'), [])).length).toBe(1)
  const s = sortTodos([...m, ...f])
  expect(s.map(t => t.text)).toEqual(['Build iOS', '**Login** — fix login', 'Token .env', 'Focus area: sito'])
  expect(basePrompt(f[0]!)).toContain('TODO.md:2')
  expect(basePrompt(m[1]!)).toContain('work_state_read list="acme"')
  expect(projectTokens('/Users/x/Programs/acme-app')).toEqual(['acmeapp', 'acme'])
  const toks = projectTokens('/Users/x/Programs/acme-app')
  expect(m.filter(t => isForProject(t, toks, [])).map(t => t.text)).toEqual(['Build iOS', 'Token .env'])
  expect(isForProject(m[2]!, toks, [m[2]!.id])).toBe(true)
  expect(isForProject(f[0]!, toks, [])).toBe(true)
})

test('effort size tag', async () => {
  expect(splitSize('**Q4b Altre varianti** — HapY: rifiutate · **M/L**')).toEqual({ text: '**Q4b Altre varianti** — HapY: rifiutate', size: 'M/L' })
  expect(splitSize('N2 cursore pace · **S**')).toEqual({ text: 'N2 cursore pace', size: 'S' })
  expect(splitSize('fix login [XL]').size).toBe('XL')
  expect(splitSize('fix login (s)').size).toBeUndefined()
  expect(splitSize('supporto iOS')).toEqual({ text: 'supporto iOS' })
  expect(splitSize('piano B M')).toEqual({ text: 'piano B M' })
  expect(splitSize('Build', 'size=m, x=1').size).toBe('M')
  expect(parseTodoFile('TODO.md', '- [ ] foo · **S**')[0]!.size).toBe('S')
  expect(splitTitle('**Q4b Altre varianti** — HapY: rifiutate')).toEqual({ title: 'Q4b Altre varianti', rest: 'HapY: rifiutate' })
  expect(splitTitle('**Solo titolo**')).toEqual({ title: 'Solo titolo', rest: '' })
  expect(splitTitle('fix **bold** dentro')).toEqual({ rest: 'fix **bold** dentro' })
})

test('the pane shows todos from both sources', async ($, on) => {
  on('command.register', () => ({ value: { command: 'todo' } }))
  on('ui.status', () => ({ value: undefined }))
  on('session.cwd', () => ({ value: '/Users/x/Programs/acme-app' }))
  on('store.get', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('clock.every', () => ({ deny: 'test' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.list', ($, e) => ({ value: /(docs|\.claude)$/.test(e.path) ? [] : [{ name: 'TODO.md', kind: 'file', size: 10, mtimeMs: 1, isLink: false }] }))
  on('fs.read', () => ({ value: MD }))
  on('mcp.connect', () => ({ value: { isConnected: true, server: 'plugin:claude-mem:mcp-search' } }))
  on('mcp.call', () => ({ value: { content: [{ type: 'text', text: MEM }], isError: false } }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'todo', args: '' } as never)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /fix login/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /Build iOS/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: ' M/L ' })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: 'Login' })).toBeTruthy()
  // Selected tab hides the owner-goals item that names another project.
  expect(await ui.find({ type: 'Text', text: /Focus area: sito/ })).toBeFalsy()
  await ui.unmount()
})

test('Ricarica re-reads after the state was lost', async ($, on) => {
  let md = ''
  on('command.register', () => ({ value: { command: 'todo' } }))
  on('ui.status', () => ({ value: undefined }))
  on('session.cwd', () => ({ value: '/Users/x/Programs/acme-app' }))
  on('store.get', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('clock.every', () => ({ deny: 'test' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.list', ($, e) => ({ value: /(docs|\.claude)$/.test(e.path) ? [] : [{ name: 'TODO.md', kind: 'file', size: md.length, mtimeMs: md.length, isLink: false }] }))
  on('fs.read', () => ({ value: md }))
  on('mcp.connect', () => ({ value: { isConnected: false, reason: 'down', message: 'x' } }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /fix login/ })).toBeFalsy()
  md = MD
  await ui.press({ key: 'reload' })
  expect(await ui.find({ type: 'Text', text: /fix login/ })).toBeTruthy()
  await ui.unmount()
})
