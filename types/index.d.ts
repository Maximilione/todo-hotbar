export type Todo = {
  id: string
  source: 'file' | 'mem'
  /** file path (relative) or claude-mem list name */
  where: string
  line?: number
  section?: string
  text: string
  /** effort tag (S, M, M/L…) found at the end of the text or in claude-mem details */
  size?: string
  details?: string
  isDoing?: boolean
}

declare module 'claude-code' {
  interface PluginState {
    'todo-hotbar': {
      todos: Shaped<Todo[]>
      memError: Shaped<string>
      optimized: Shaped<Record<string, string>>
      busy: Shaped<string>
      showAll: Shaped<boolean>
      tab: Shaped<'selected' | 'all'>
      pins: Shaped<string[]>
      tokens: Shaped<string[]>
    }
  }
}
