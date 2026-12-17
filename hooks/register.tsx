import { atom, read, update } from 'claude-code'
import type { Register, EngineInterface } from 'claude-code'

import type { Todo } from '../types'
import { CHECK, basePrompt, splitTitle, isForProject, parseTodoFile, parseWorkState, projectTokens, sortTodos } from './parse'

const PANE = 'todo-hotbar'
const TITLE = 'TODO'
const FILE_POLL_MS = 4000
const MEM_POLL_MS = 30000
const COLLAPSED = 10
// Names read as a to-do file, in the project root, docs/ and .claude/.
const TODO_NAME = /^(todo|todos|tasks|backlog|roadmap)(\.(md|markdown|txt))?$/i
const DIRS = ['.', 'docs', '.claude']
const MEM_SERVERS = ['plugin:claude-mem:mcp-search']

const todos = atom({ plugin: 'todo-hotbar', key: 'todos' } as const, [], { shape: 'todos-1' })
const memError = atom({ plugin: 'todo-hotbar', key: 'memError' } as const, '', { shape: 'err-1' })
const optimized = atom({ plugin: 'todo-hotbar', key: 'optimized' } as const, {}, { shape: 'opt-1' })
const busy = atom({ plugin: 'todo-hotbar', key: 'busy' } as const, '', { shape: 'busy-1' })
const showAll = atom({ plugin: 'todo-hotbar', key: 'showAll' } as const, false, { shape: 'all-1' })
const tab = atom({ plugin: 'todo-hotbar', key: 'tab' } as const, 'selected', { shape: 'tab-1' })
const pins = atom({ plugin: 'todo-hotbar', key: 'pins' } as const, [], { shape: 'pins-1' })
const tokens = atom({ plugin: 'todo-hotbar', key: 'tokens' } as const, [], { shape: 'tok-1' })
let cwd = ''

// Chip color follows the upper end of a range: M/L reads as L.
const sizeColor = (size: string) => {
  const top = size.split(/[/-]/).pop()!
  return top.endsWith('S') ? 'success' : top === 'M' ? 'warning' : 'error'
}

// ---------- io ----------

async function scanFiles($: EngineInterface): Promise<{ sig: string; files: string[] }> {
  const files: string[] = []
  const parts: string[] = []
  for (const dir of DIRS) {
    let entries
    try {
      entries = await $.fs.list(dir)
    } catch {
      continue
    }
    for (const e of entries) {
      if (e.kind !== 'file' || !TODO_NAME.test(e.name) || e.size > 2_000_000) continue
      const path = dir === '.' ? e.name : `${dir}/${e.name}`
      files.push(path)
      parts.push(`${path}@${e.mtimeMs}:${e.size}`)
    }
  }
  return { sig: parts.join('|'), files }
}

async function readMem($: EngineInterface): Promise<Todo[]> {
  const why: string[] = []
  for (const name of MEM_SERVERS) {
    try {
      // The server may still be starting or be deferred: connect brings it in first.
      const c = await $.mcp.connect(name)
      if (!c.isConnected) {
        why.push(`${c.reason}: ${c.message}`)
        continue
      }
      const r = await $.mcp.call(c.server, 'work_state_read', {})
      const text = r.content.map(x => x.text ?? '').join('\n')
      if (r.isError) {
        why.push(text)
        continue
      }
      await update($, memError, () => '')
      return parseWorkState(text)
    } catch (err) {
      why.push(String(err).replace(/^HooksError: todo-hotbar: /, ''))
    }
  }
  // Keep what was read last time: a blip should not empty the pane.
  await update($, memError, () => `claude-mem non raggiungibile (riprovo fra 30s): ${why[0]?.slice(0, 140) ?? ''}`)
  return memTodos
}

let fileTodos: Todo[] = []
let memTodos: Todo[] = []
let fileSig = '\0'

async function publish($: EngineInterface) {
  const all = sortTodos([...fileTodos, ...memTodos])
  await update($, todos, () => all)
  const open = all.length
  $.ui.status(open ? `☐ ${open} todo` : undefined)
}

async function refreshFiles($: EngineInterface, force = false) {
  const { sig, files } = await scanFiles($)
  if (!force && sig === fileSig) return
  fileSig = sig
  const found: Todo[] = []
  for (const f of files) {
    try {
      found.push(...parseTodoFile(f, await $.fs.read(f)))
    } catch {
      // vanished between list and read: next tick catches up
    }
  }
  fileTodos = found
  await publish($)
}

async function refreshMem($: EngineInterface) {
  memTodos = await readMem($)
  await publish($)
}

async function optimize($: EngineInterface, t: Todo) {
  await update($, busy, () => t.id)
  try {
    let context = t.details ? `Dettagli claude-mem: ${t.details}` : ''
    if (t.source === 'file' && t.line) {
      const lines = (await $.fs.read(t.where)).split('\n')
      context = lines.slice(Math.max(0, t.line - 15), t.line + 15).join('\n')
    }
    const r = await $.model.complete({
      model: 'haiku',
      maxTokens: 500,
      system:
        'Riscrivi il prompt per Claude Code: italiano, conciso, specifico, verificabile. Mantieni i riferimenti (file:riga, lista claude-mem). Aggiungi criteri di "fatto" concreti dedotti dal contesto. Nessun preambolo: rispondi solo con il prompt.',
      prompt: `Prompt di partenza:\n${basePrompt(t)}\n\nContesto:\n${context.slice(0, 6000)}`,
    })
    if (r.isAnswered) await update($, optimized, o => ({ ...o, [t.id]: r.text.trim() }))
    else $.ui.toast(`Ottimizzazione fallita: ${r.reason}`)
  } finally {
    await update($, busy, () => '')
  }
}

async function markDone($: EngineInterface, t: Todo) {
  if (t.source !== 'file' || !t.line) return
  const text = await $.fs.read(t.where)
  const lines = text.split('\n')
  const i = t.line - 1
  const cur = lines[i] ?? ''
  if (!CHECK.test(cur) || !cur.includes(t.text)) {
    $.ui.toast('La riga è cambiata: ricarico.')
  } else {
    lines[i] = cur.replace('[ ]', '[x]')
    await $.fs.write(t.where, lines.join('\n'))
  }
  await refreshFiles($, true)
}

async function togglePin($: EngineInterface, t: Todo) {
  await ensureRunning($)
  const next = await update($, pins, p => (p.includes(t.id) ? p.filter(x => x !== t.id) : [...p, t.id]))
  await $.store.set(`pins:${cwd}`, next)
}

// A separate Claude Code session in a new Terminal window, in this project, with the prompt.
// ponytail: Terminal.app only; iTerm/Ghostty via an option when asked.
async function runInNewSession($: EngineInterface, prompt: string) {
  await ensureRunning($)
  const file = `/private/tmp/todo-hotbar/${Date.now()}.md`
  await $.fs.write(file, prompt)
  const script = [
    'on run argv',
    'tell application "Terminal"',
    'activate',
    'do script "cd " & quoted form of (item 1 of argv) & " && claude -- \"$(cat " & quoted form of (item 2 of argv) & ")\""',
    'end tell',
    'end run',
  ]
  const r = await $.process.run(['osascript', ...script.flatMap(l => ['-e', l]), cwd, file])
  $.ui.toast(r.exitCode === 0 ? 'Avviata nuova sessione Claude Code nel Terminale' : `Avvio fallito: ${r.stderr.slice(0, 120)}`)
}

// ---------- lifecycle ----------

let timers: { cancel: () => void }[] = []

// The engine can hand the mod a fresh module copy mid-session (hooks worker lost, e.g. while the
// iTerm2 tab sat in the background): module variables and timers are gone and session.start does
// not run again. Every entry point calls this, so the polling comes back by itself.
async function ensureRunning($: EngineInterface) {
  if (!cwd) cwd = await $.session.cwd()
  if (timers.length) return
  timers = [
    await $.clock.every(FILE_POLL_MS, () => refreshFiles($)),
    await $.clock.every(MEM_POLL_MS, () => refreshMem($)),
  ]
}

async function reloadAll($: EngineInterface) {
  await ensureRunning($)
  await Promise.all([refreshFiles($, true), refreshMem($)])
}

// ---------- hooks ----------

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'todo', description: 'Apri la hotbar dei TODO (file + claude-mem)' })
    cwd = await $.session.cwd()
    await update($, tokens, () => projectTokens(cwd))
    const saved = await $.store.get(`pins:${cwd}`)
    await update($, pins, () => (Array.isArray(saved) ? saved.filter((x): x is string => typeof x === 'string') : []))
    timers.forEach(t => t.cancel())
    timers = []
    void reloadAll($)
    void $.ui.open({ id: PANE, title: TITLE })
    return next(e)
  })

  on('command.run', { command: 'todo' }, async $ => {
    await reloadAll($)
    await $.ui.open({ id: PANE, title: TITLE, focus: true })
    return { text: 'Hotbar TODO aperta.' }
  })

  // claude-mem changes mostly during turns: re-read when one ends.
  on('session.stop', async ($, e, next) => {
    const r = await next(e)
    void reloadAll($)
    return r
  })

  // Back on this iTerm2 tab / window: re-read everything at once.
  on('state.set', { plugin: 'engine', key: 'focus' }, async ($, e, next) => {
    const r = await next(e)
    if (e.value === 'focused') void reloadAll($)
    return r
  })

  // Session back to idle: also restarts the polling if the module copy was replaced.
  on('session.state', async ($, e, next) => {
    const r = await next(e)
    if (e.status === 'idle') void reloadAll($)
    return r
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const everything = await read($, todos)
    const err = await read($, memError)
    const opt = await read($, optimized)
    const working = await read($, busy)
    const all = await read($, showAll)
    const current = await read($, tab)
    const pinned = await read($, pins)
    const toks = await read($, tokens)
    const selected = everything.filter(t => isForProject(t, toks, pinned))
    // Pinned first inside Selected, then the usual order.
    selected.sort((a, b) => Number(pinned.includes(b.id)) - Number(pinned.includes(a.id)))
    const list = current === 'selected' ? selected : everything
    const shown = all ? list : list.slice(0, COLLAPSED)
    const files = list.filter(t => t.source === 'file').length

    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="row" gap={1}>
          <Button key="tab-selected" variant={current === 'selected' ? 'primary' : 'secondary'} onPress={() => update($, tab, () => 'selected')}>
            Selected {selected.length}
          </Button>
          <Button key="tab-all" variant={current === 'all' ? 'primary' : 'secondary'} onPress={() => update($, tab, () => 'all')}>
            Tutti {everything.length}
          </Button>
          <Button key="reload" onPress={() => reloadAll($)}>⟳ Ricarica</Button>
        </Box>
        <Text dimColor wrap="truncate-end">
          {current === 'selected' ? `progetto: ${toks.join(', ') || '—'} · ` : ''}
          {files} file · {list.length - files} claude-mem
        </Text>
        {err !== '' && <Text color="warning">{err}</Text>}
        {list.length === 0 && (
          <Text dimColor>
            {current === 'selected'
              ? 'Niente per questo progetto. Fissa voci con 📌 da "Tutti", o crea TODO.md con "- [ ] cosa fare".'
              : 'Nessun TODO. Crea TODO.md con righe "- [ ] cosa fare".'}
          </Text>
        )}
        {shown.map(t => {
          const prompt = opt[t.id] ?? basePrompt(t)
          return (
            <Box key={t.id} flexDirection="column">
              <Text wrap="wrap">
                <Text color={t.isDoing ? 'warning' : t.source === 'file' ? 'suggestion' : 'success'}>
                  {t.isDoing ? '▶ ' : t.source === 'file' ? '◇ ' : '● '}
                </Text>
                {t.size && (
                  <Text>
                    <Text bold inverse color={sizeColor(t.size)}>{` ${t.size} `}</Text>{' '}
                  </Text>
                )}
                {(() => {
                  const { title, rest } = splitTitle(t.text)
                  return title ? (
                    <Text>
                      <Text bold color="claude">{title}</Text>
                      {rest ? ` — ${rest}` : ''}
                    </Text>
                  ) : (
                    t.text
                  )
                })()}
              </Text>
              <Text dimColor wrap="truncate-end">
                {t.source === 'file' ? `${t.where}:${t.line}` : t.where}
                {opt[t.id] ? ' · ✨ ottimizzato' : ''}
              </Text>
              <Box flexDirection="row" gap={1}>
                <Button key={`${t.id}:fill`} onPress={() => $.prompt.fill({ text: prompt })}>Inserisci</Button>
                <Button key={`${t.id}:run`} variant="primary" onPress={() => $.prompt.submit({ text: prompt })}>
                  Esegui
                </Button>
                <Button key={`${t.id}:opt`} onPress={() => (working ? undefined : optimize($, t))}>
                  {working === t.id ? '…' : '✨'}
                </Button>
                <Button key={`${t.id}:new`} onPress={() => runInNewSession($, prompt)}>⧉ Nuova sessione</Button>
                {t.source === 'mem' && (
                  <Button key={`${t.id}:pin`} onPress={() => togglePin($, t)}>{pinned.includes(t.id) ? '📌 Togli' : '📌'}</Button>
                )}
                {t.source === 'file' && <Button key={`${t.id}:done`} onPress={() => markDone($, t)}>✓</Button>}
              </Box>
            </Box>
          )
        })}
        {list.length > COLLAPSED && (
          <Button key="show-all" onPress={() => update($, showAll, v => !v)}>
            {all ? 'Mostra meno' : `Mostra tutti (${list.length})`}
          </Button>
        )}
      </Box>
    )
  })
}
