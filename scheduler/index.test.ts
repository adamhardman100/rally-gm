import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startHourlyJob } from './index.ts';

const env = { REPO: 'someone/something', GITHUB_TOKEN: 'made-up' };

/** Stands in for fetch: gives each answer in turn and remembers what was asked. */
function fake(...answers: (number | Error)[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const send = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const a = answers[calls.length - 1];
    if (a instanceof Error) throw a;
    return new Response(a === 204 ? null : 'details', { status: a });
  }) as unknown as typeof fetch;
  return { calls, send };
}

test('starts the hourly job on main, once', async () => {
  const { calls, send } = fake(204);
  await startHourlyJob(env, send, 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.github.com/repos/someone/something/actions/workflows/data.yml/dispatches');
  assert.equal(calls[0].init.method, 'POST');
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), { ref: 'main', inputs: { job: 'hourly' } });
  assert.equal(new Headers(calls[0].init.headers).get('authorization'), 'Bearer made-up');
});

test('tries again when GitHub is having trouble', async () => {
  const { calls, send } = fake(502, new Error('timed out'), 204);
  await startHourlyJob(env, send, 0);
  assert.equal(calls.length, 3);
});

test('gives up after three tries and says why', async () => {
  const { calls, send } = fake(500, 500, 503);
  await assert.rejects(startHourlyJob(env, send, 0), /503/);
  assert.equal(calls.length, 3);
});

test('an expired token fails straight away with a plain reason, and the token is never in the message', async () => {
  const { calls, send } = fake(401);
  await assert.rejects(startHourlyJob(env, send, 0), (e: Error) => /expired/.test(e.message) && !e.message.includes('made-up'));
  assert.equal(calls.length, 1);
});

test('says so when no token has been entered', async () => {
  const { calls, send } = fake(204);
  await assert.rejects(startHourlyJob({ REPO: 'a/b' }, send, 0), /scheduler:token/);
  assert.equal(calls.length, 0);
});
