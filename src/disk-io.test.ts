import { assert, test } from 'orca/testing'
import { diskIo } from './disk-io'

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

test('mtime returns a positive timestamp for an existing file and null for a missing file', async () => {
  const existing = await diskIo.mtime?.('orca-plugin.json')
  assert.equal(typeof existing, 'number')
  assert.ok((existing ?? 0) > 0)
  assert.equal(await diskIo.mtime?.('/nonexistent-orca-file-xyz'), null)
})
