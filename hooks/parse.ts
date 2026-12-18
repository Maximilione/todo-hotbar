import type { Todo } from '../types'

// owner-goals is claude-mem's derived digest of past asks: shown, but last.
const MEM_LOW = new Set(['owner-goals'])

// ---------- parsing (pure, tested) ----------

// Effort tag at the end of a to-do: "… · **M/L**", "… — [S]", "… (XL)". A bare trailing
// letter is not enough (separator or wrapper required), so "piano B" or "iOS" never match.
const SZ = '(?:XXS|XS|S|M|L|XL|XXL)'
const SIZE_TAIL = new RegExp(`\\s*([·|—–]\\s*)?(\\*\\*|\\[|\\()?\\s*(${SZ}(?:\\s*[/-]\\s*${SZ})?)\\s*(?:\\*\\*|\\]|\\))?\\s*$`)
const SIZE_DETAIL = new RegExp(`\\b(?:size|effort|taglia|dimensione)=(${SZ}(?:[/-]${SZ})?)\\b`, 'i')

// Leading "**Title** — rest": the bold run is the title, the separator after it goes.
export function splitTitle(text: string): { title?: string; rest: string } {
  const m = /^\*\*(.+?)\*\*\s*(?:[—–:·|-]\s*)?([\s\S]*)$/.exec(text)
  return m ? { title: m[1]!.trim(), rest: m[2]! } : { rest: text }
}

export function splitSize(text: string, details?: string): { text: string; size?: string } {
  const m = SIZE_TAIL.exec(text)
  if (m && (m[1] || m[2]) && m.index > 0) return { text: text.slice(0, m.index).trim(), size: m[3]!.replace(/\s+/g, '') }
  const d = details ? SIZE_DETAIL.exec(details) : null
  return d ? { text, size: d[1]!.toUpperCase() } : { text }
}

export const CHECK = /^\s*(?:[-*+]|\d+[.)])\s+\[( |x|X)\]\s+(.+)$/
const BULLET = /^\s*(?:[-*+]|\d+[.)])\s+(.+)$/
const HEADING = /^#{1,6}\s+(.+?)\s*#*$/

export function parseTodoFile(path: string, text: string): Todo[] {
  const lines = text.split(/\r?\n/)
  const hasChecks = lines.some(l => CHECK.test(l))
  const out: Todo[] = []
  let section: string | undefined
  let inCode = false
  lines.forEach((line, i) => {
    if (/^\s*```/.test(line)) inCode = !inCode
    if (inCode) return
    const head = HEADING.exec(line)
    if (head) {
      section = head[1]
      return
    }
    // ponytail: sections named done/fatto are skipped; finer rules when asked.
    if (section && /^(done|fatto|completat|chiuso|closed)/i.test(section)) return
    let text: string | undefined
    if (hasChecks) {
      const m = CHECK.exec(line)
      if (m && m[1] === ' ') text = m[2]
    } else {
      text = BULLET.exec(line)?.[1]
    }
    if (!text?.trim()) return
    const sz = splitSize(text.trim())
    out.push({ id: `f:${path}:${i + 1}:${text.slice(0, 40)}`, source: 'file', where: path, line: i + 1, section, text: sz.text, size: sz.size })
  })
  return out
}

export function parseWorkState(text: string): Todo[] {
  const out: Todo[] = []
  let list = ''
  // A field value may hold newlines (owner-goals "evidence"): glue continuation lines back onto their item.
  const lines: string[] = []
  for (const raw of text.split('\n')) {
    if (lines.length && /^ {2}- \[/.test(lines[lines.length - 1]!) && raw.trim() && !/^(?:- |  - \[)/.test(raw)) lines[lines.length - 1] += ' · ' + raw.trim()
    else lines.push(raw)
  }
  for (const line of lines) {
    // List header: "- name: k=v …" with state fields, bare "- name" without.
    const l = /^- ([^\s:]+)(?::|\s*$)/.exec(line)
    if (l) {
      list = l[1]!
      continue
    }
    const m = /^ {2}- \[(todo|doing)\] (.+)$/.exec(line)
    if (!m || !list) continue
    let body = m[2]!.replace(/, updated [^,)]*$/, '')
    let details: string | undefined
    const d = /^(.*?) \((\w[\w_]*=.*)\)$/.exec(body)
    if (d) {
      body = d[1]!
      details = d[2]
    }
    const sz = splitSize(body, details)
    out.push({ id: `m:${list}:${body.slice(0, 60)}`, source: 'mem', where: list, text: sz.text, size: sz.size, details, isDoing: m[1] === 'doing' })
  }
  return out
}

export function sortTodos(list: Todo[]): Todo[] {
  const rank = (t: Todo) => (t.isDoing ? 0 : t.source === 'file' ? 1 : MEM_LOW.has(t.where) ? 3 : 2)
  return [...list].sort((a, b) => rank(a) - rank(b))
}

export function basePrompt(t: Todo): string {
  if (t.source === 'file') {
    const where = `${t.where}:${t.line}`
    const sec = t.section ? ` (sezione «${t.section}»)` : ''
    return [
      `Esegui il TODO di ${where}${sec}: «${t.text}».`,
      `1) Leggi ${t.where} e il codice coinvolto, traccia il flusso reale.`,
      `2) Piano breve, poi fix alla radice con diff minimo.`,
      `3) Verifica davvero (build/test/esecuzione), non solo a occhio.`,
      `4) Spunta la voce in ${t.where} ([x]) e dimmi cosa resta.`,
    ].join('\n')
  }
  return [
    `Riprendi il task claude-mem «${t.text}» (lista ${t.where}${t.isDoing ? ', in corso' : ''}).`,
    `1) work_state_read list="${t.where}" includeClosed=true per dettagli e storico.`,
    `2) Verifica lo stato reale nel codice prima di toccare nulla.`,
    `3) Piano breve, poi esegui fino in fondo e verifica end-to-end.`,
    `4) work_state_write: status done, o note precise su cosa manca.`,
  ].join('\n')
}


// Words of a folder name too generic to say which project a to-do is about.
const GENERIC = new Set(['app', 'apps', 'web', 'www', 'site', 'ios', 'android', 'src', 'next', 'core', 'panel', 'api', 'frontend', 'backend', 'server', 'client', 'mobile', 'new', 'old', 'main', 'dev', 'the', 'programs', 'users', 'home'])

export function projectTokens(cwd: string): string[] {
  const name = cwd.replace(/\/+$/, '').split('/').pop() ?? ''
  const words = name.toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 3 && !GENERIC.has(w))
  const joined = name.toLowerCase().replace(/[^a-z0-9]/g, '')
  return [...new Set(joined.length >= 3 ? [joined, ...words] : words)]
}

// ponytail: substring match on list/text/details; a per-project alias map when it misfires.
export function isForProject(t: Todo, tokens: string[], pins: readonly string[]): boolean {
  if (pins.includes(t.id)) return true
  if (t.source === 'file') return true
  const hay = `${t.where} ${t.text} ${t.details ?? ''}`.toLowerCase().replace(/[^a-z0-9]/g, '')
  return tokens.some(tok => hay.includes(tok))
}
