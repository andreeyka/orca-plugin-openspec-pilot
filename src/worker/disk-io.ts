import { execFile } from 'node:child_process'
import { watch } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import type { Io } from './handlers'
import { readFocus } from './focused-tab'
import type { RunOptions } from '../shared/pull-requests'

const PATH = `${process.env.PATH ?? ''}:/opt/homebrew/bin:/usr/local/bin`
const RUN_TIMEOUT_MS = 30_000
const MAX_OUTPUT_BYTES = 4 * 1024 * 1024
const SETTLE_MS = 700

function normalizeRunOptions(options?: number | RunOptions): Required<Pick<RunOptions, 'timeoutMs' | 'allowNonZeroStdout'>> & {
  cwd?: string
  env?: Record<string, string>
} {
  if (typeof options === 'number') {
    return { timeoutMs: options, allowNonZeroStdout: false }
  }
  return {
    cwd: options?.cwd,
    timeoutMs: options?.timeoutMs ?? RUN_TIMEOUT_MS,
    allowNonZeroStdout: options?.allowNonZeroStdout === true,
    env: options?.env
  }
}

export const diskIo: Io = {
  readFocus,
  list: async (path, options) => {
    try {
      const entries = await readdir(path, { withFileTypes: true })
      const listed = entries
        .filter((entry) => entry.isDirectory() || entry.isFile())
        .map((entry) => ({ name: entry.name, directory: entry.isDirectory() }))
      if (options?.linkedDirectories) {
        for (const entry of entries) {
          if (!entry.isSymbolicLink()) continue
          const linked = await stat(`${path}/${entry.name}`).catch(() => null)
          if (linked?.isDirectory()) listed.push({ name: entry.name, directory: true })
        }
      }
      return listed
    } catch {
      return null
    }
  },
  text: async (path) => {
    try {
      return await readFile(path, 'utf8')
    } catch {
      return null
    }
  },
  mtime: async (path) => {
    try {
      return (await stat(path)).mtimeMs
    } catch {
      return null
    }
  },
  run: (command, args, options) => {
    const { cwd, timeoutMs, allowNonZeroStdout, env } = normalizeRunOptions(options)
    return new Promise((resolve) => {
      execFile(
        command,
        args,
        { cwd, env: { ...process.env, PATH, ...env }, timeout: timeoutMs, maxBuffer: MAX_OUTPUT_BYTES },
        (error, stdout) => {
          if (!error) {
            resolve(stdout)
            return
          }
          const code = (error as NodeJS.ErrnoException).code
          if (allowNonZeroStdout && code !== 'ENOENT' && !error.killed && typeof stdout === 'string' && stdout.trim() !== '') {
            resolve(stdout)
            return
          }
          resolve(null)
        }
      )
    })
  },
  watch: (path, onChange) => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const settled = () => {
      if (timer) {
        clearTimeout(timer)
      }
      timer = setTimeout(onChange, SETTLE_MS)
      timer.unref()
    }
    try {
      const watcher = watch(path, { recursive: true }, settled)
      watcher.on('error', () => watcher.close())
      watcher.unref()
      return () => {
        watcher.close()
        if (timer) {
          clearTimeout(timer)
        }
      }
    } catch {
      return () => undefined
    }
  }
}
