import { assert, test } from 'orca/testing'
import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { diskIo } from '../../src/worker/disk-io'
import { checkPreflight } from '../../src/openspec/preflight'

test('preflight sees linked shared skills while normal file discovery ignores symlinks', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pilot-skills-'))
  try {
    const skills = join(root, '.agents', 'skills')
    await mkdir(skills, { recursive: true })
    await mkdir(join(root, 'shared'))
    await symlink(join(root, 'shared'), join(skills, 'using-superpowers'), 'dir')
    await symlink(join(root, 'missing'), join(skills, 'orca-openspec'), 'dir')
    assert.deepEqual(await diskIo.list(skills), [])
    const report = await checkPreflight({
      io: { ...diskIo, run: async () => '2.4.1' }, workspacePath: root, homeDir: '', agent: 'pi'
    })
    assert.equal(report.superpowers?.source, '.agents/skills/using-superpowers')
    assert.equal(report.hasOrcaOpenspec, false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a command that outlives its own timeout answers null, a quick one answers its output', async () => {
  assert.equal(await diskIo.run('sleep', ['5'], 50), null)
  assert.equal(await diskIo.run('echo', ['done'], 5000), 'done\n')
})

test('run supports cwd and optional non-zero stdout capture for JSON validators', async () => {
  const script = 'process.stdout.write(JSON.stringify({ cwd: process.cwd(), valid: false })); process.exit(1)'
  assert.equal(await diskIo.run('node', ['-e', script], { cwd: '/tmp' }), null)
  const captured = await diskIo.run('node', ['-e', script], { cwd: '/tmp', allowNonZeroStdout: true })
  assert.ok(captured !== null)
  const parsed = JSON.parse(captured) as { cwd: string; valid: boolean }
  assert.equal(parsed.valid, false)
  assert.ok(parsed.cwd.endsWith('/tmp'))
  assert.equal(await diskIo.run('nonexistent-orca-binary-xyz', [], { allowNonZeroStdout: true }), null)
})

test('run adds per-command environment variables without dropping the inherited ones', async () => {
  const script = 'process.stdout.write(JSON.stringify([process.env.GIT_TERMINAL_PROMPT, process.env.GIT_ASKPASS, Boolean(process.env.PATH)]))'
  const output = await diskIo.run('node', ['-e', script], { env: { GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '' } })
  assert.deepEqual(JSON.parse(output ?? 'null'), ['0', '', true])
})

test('mtime returns a positive timestamp for an existing file and null for a missing file', async () => {
  const existing = await diskIo.mtime?.('orca-plugin.json')
  assert.equal(typeof existing, 'number')
  assert.ok((existing ?? 0) > 0)
  assert.equal(await diskIo.mtime?.('/nonexistent-orca-file-xyz'), null)
})
