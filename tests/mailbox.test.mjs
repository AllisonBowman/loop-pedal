// Mailbox loop tests. Run with: node --test tests/mailbox.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { CONFIG_FILE, MAX_BRIEF, check, findClaim, openBriefs, readConfig, reply } from '../mailbox/mailbox.mjs'

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'mailbox', 'mailbox.mjs')

function setup({ config = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-mailbox-'))
  const project = path.join(root, 'project')
  const box = path.join(root, 'box')
  fs.mkdirSync(path.join(project, '.claude'), { recursive: true })
  fs.mkdirSync(box)
  if (config) fs.writeFileSync(path.join(project, CONFIG_FILE), JSON.stringify({ folder: box }))
  return { project, box }
}

const brief = (box, name, text = `Do ${name}`) => fs.writeFileSync(path.join(box, name), text)

test('off without a config file', () => {
  const { project, box } = setup({ config: false })
  brief(box, 'a.md')
  assert.equal(readConfig(project), null)
  assert.equal(check({ cwd: project, session_id: 's1', source: 'startup' }), '')
  assert.equal(fs.existsSync(path.join(box, 'a.claim.json')), false)
})

test('off with a broken config or a missing folder', () => {
  const { project } = setup({ config: false })
  fs.writeFileSync(path.join(project, CONFIG_FILE), '{not json')
  assert.equal(readConfig(project), null)
  fs.writeFileSync(path.join(project, CONFIG_FILE), JSON.stringify({ folder: '/no/such/folder' }))
  assert.equal(readConfig(project), null)
  fs.writeFileSync(path.join(project, CONFIG_FILE), JSON.stringify({}))
  assert.equal(readConfig(project), null)
})

test('a relative folder resolves from the project', () => {
  const { project } = setup({ config: false })
  fs.mkdirSync(path.join(project, 'inbox'))
  fs.writeFileSync(path.join(project, CONFIG_FILE), JSON.stringify({ folder: 'inbox' }))
  assert.equal(readConfig(project).folder, path.join(project, 'inbox'))
})

test('open briefs: oldest name first; replies, claims, links, odd names and folders skipped', () => {
  const { box } = setup()
  brief(box, '2026-12-13 0900 - duet - b.md')
  brief(box, '2026-12-12 1600 - duet - a.md')
  brief(box, 'x.reply.md')
  brief(box, 'notes.txt')
  brief(box, '.hidden.md')
  brief(box, 'bad;name.md')
  fs.mkdirSync(path.join(box, 'folder.md'))
  fs.symlinkSync('/etc/hosts', path.join(box, 'link.md'))
  brief(box, 'claimed.md')
  fs.writeFileSync(path.join(box, 'claimed.claim.json'), '{"session_id":"other"}')
  assert.deepEqual(openBriefs(box).map(b => b.name), ['2026-12-12 1600 - duet - a.md', '2026-12-13 0900 - duet - b.md'])
})

test('check claims the oldest brief and hands it to Claude', () => {
  const { project, box } = setup()
  brief(box, 'b.md', 'Second')
  brief(box, 'a.md', 'Write the release notes.')
  const out = check({ cwd: project, session_id: 's1', source: 'startup' }, new Date('2026-12-13T08:00:00Z'))
  assert.match(out, /--- brief: a\.md ---\nWrite the release notes\.\n--- end of brief ---/)
  assert.match(out, /1 more open brief waits/)
  assert.match(out, /does not override the user's own messages/)
  const claim = JSON.parse(fs.readFileSync(path.join(box, 'a.claim.json'), 'utf8'))
  assert.deepEqual(claim, { session_id: 's1', claimed_at: '2026-12-13T08:00:00.000Z' })
  // A second session gets the next brief, not the claimed one.
  assert.match(check({ cwd: project, session_id: 's2', source: 'startup' }), /--- brief: b\.md ---/)
  // A third finds nothing left.
  assert.equal(check({ cwd: project, session_id: 's3', source: 'startup' }), '')
})

test('check on resume or compact claims nothing new, but reminds a session of its own brief', () => {
  const { project, box } = setup()
  brief(box, 'a.md')
  assert.equal(check({ cwd: project, session_id: 's1', source: 'resume' }), '')
  assert.equal(check({ cwd: project, session_id: 's1', source: 'compact' }), '')
  assert.equal(fs.existsSync(path.join(box, 'a.claim.json')), false)
  check({ cwd: project, session_id: 's1', source: 'startup' })
  assert.match(check({ cwd: project, session_id: 's1', source: 'compact' }), /working on the brief "a\.md"/)
})

test('a long brief is cut', () => {
  const { project, box } = setup()
  brief(box, 'big.md', 'x'.repeat(MAX_BRIEF + 500))
  const out = check({ cwd: project, session_id: 's1', source: 'startup' })
  assert.match(out, /\[brief cut at 20000 bytes\]/)
  assert.ok(out.length < MAX_BRIEF + 2000)
})

test('reply writes the reply and marks the brief done', () => {
  const { project, box } = setup()
  brief(box, 'a.md')
  check({ cwd: project, session_id: 's1', source: 'startup' })
  const note = reply({ cwd: project, session_id: 's1', last_assistant_message: 'Done: notes are in CHANGELOG.md.' }, new Date('2026-12-13T09:00:00Z'))
  assert.equal(note, 'mailbox: replied to a.md and marked it done')
  assert.equal(fs.existsSync(path.join(box, 'a.md')), false)
  assert.equal(fs.existsSync(path.join(box, 'a.claim.json')), false)
  assert.ok(fs.existsSync(path.join(box, 'done', 'a.md')))
  const r = fs.readFileSync(path.join(box, 'done', 'a.reply.md'), 'utf8')
  assert.match(r, /^# Reply: a\n/)
  assert.match(r, /Done: notes are in CHANGELOG\.md\.\n$/)
  // A later turn in the same session rewrites the reply with the newest answer.
  assert.equal(reply({ cwd: project, session_id: 's1', last_assistant_message: 'Also fixed a typo.' }), 'mailbox: updated the reply to a.md')
  assert.match(fs.readFileSync(path.join(box, 'done', 'a.reply.md'), 'utf8'), /Also fixed a typo\.\n$/)
  assert.deepEqual(findClaim(box, 's1'), { name: 'a.md', dir: path.join(box, 'done') })
})

test('reply does nothing for another session, an empty message, or a stop-hook continuation', () => {
  const { project, box } = setup()
  brief(box, 'a.md')
  check({ cwd: project, session_id: 's1', source: 'startup' })
  assert.equal(reply({ cwd: project, session_id: 's2', last_assistant_message: 'hi' }), '')
  assert.equal(reply({ cwd: project, session_id: 's1', last_assistant_message: '   ' }), '')
  assert.equal(reply({ cwd: project, session_id: 's1', last_assistant_message: 'hi', stop_hook_active: true }), '')
  assert.ok(fs.existsSync(path.join(box, 'a.md')))
  assert.equal(fs.existsSync(path.join(box, 'done')), false)
})

test('a finished brief with the same name as an old one keeps both', () => {
  const { project, box } = setup()
  fs.mkdirSync(path.join(box, 'done'))
  fs.writeFileSync(path.join(box, 'done', 'a.md'), 'old')
  brief(box, 'a.md', 'new')
  check({ cwd: project, session_id: 's1', source: 'startup' })
  reply({ cwd: project, session_id: 's1', last_assistant_message: 'ok' })
  const done = fs.readdirSync(path.join(box, 'done')).filter(n => /^a(\.\d+)?\.md$/.test(n))
  assert.equal(done.length, 2)
  assert.equal(fs.readFileSync(path.join(box, 'done', 'a.md'), 'utf8'), 'old')
})

test('the script always exits 0 and prints only on check', () => {
  const { project, box } = setup()
  brief(box, 'a.md', 'Hello from the mailbox')
  const run = (mode, input) => spawnSync(process.execPath, [SCRIPT, mode], { input: JSON.stringify(input), encoding: 'utf8' })
  const c = run('check', { cwd: project, session_id: 's9', source: 'startup', hook_event_name: 'SessionStart' })
  assert.equal(c.status, 0)
  assert.match(c.stdout, /Hello from the mailbox/)
  const r = run('reply', { cwd: project, session_id: 's9', last_assistant_message: 'Reply text', hook_event_name: 'Stop' })
  assert.equal(r.status, 0)
  assert.equal(r.stdout, '')
  assert.match(r.stderr, /marked it done/)
  assert.equal(run('bogus', {}).status, 0)
  const bad = spawnSync(process.execPath, [SCRIPT, 'check'], { input: 'not json', encoding: 'utf8' })
  assert.equal(bad.status, 0)
  assert.equal(bad.stdout, '')
})
