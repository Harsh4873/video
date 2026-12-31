import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCredentialStore } from './credential-store.ts';

function fakeUser(provider = 'google.com', verified = true) {
  return {
    uid: 'owner-uid',
    getIdTokenResult: async () =>
      ({
        token: 'id-token',
        signInProvider: provider,
        claims: { email: 'owner@example.com', email_verified: verified },
      }) as unknown as Awaited<ReturnType<import('firebase/auth').User['getIdTokenResult']>>,
  };
}

test('createCredentialStore reads, saves, and removes recall_credentials/{uid}', async () => {
  const calls: Array<{ url: string; method: string; auth: string; body?: string }> = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    const headers = init?.headers as Record<string, string>;
    calls.push({
      url: String(input),
      method: init?.method ?? 'GET',
      auth: headers.Authorization,
      body: init?.body ? String(init.body) : undefined,
    });
    if (init?.method === 'GET') {
      return new Response(JSON.stringify({ fields: { apiKey: { stringValue: 'tamu-secret' } } }), { status: 200 });
    }
    return new Response(null, { status: 200 });
  };
  const store = createCredentialStore('pickledgerpro', fakeUser(), new AbortController().signal, () => true, fakeFetch);
  assert.equal(await store.read(), 'tamu-secret');
  await store.save('next-key');
  await store.remove();
  assert.equal(calls.length, 3);
  assert.match(calls[0].url, /\/projects\/pickledgerpro\/databases\/\(default\)\/documents\/recall_credentials\/owner-uid$/);
  assert.equal(calls[0].auth, 'Bearer id-token');
  assert.equal(calls[1].method, 'PATCH');
  assert.deepEqual(JSON.parse(calls[1].body ?? '{}'), { fields: { apiKey: { stringValue: 'next-key' } } });
  assert.equal(calls[2].method, 'DELETE');
});

test('createCredentialStore returns null on 404 and rejects invalid keys or unverified accounts', async () => {
  const store404 = createCredentialStore(
    'pickledgerpro',
    fakeUser(),
    new AbortController().signal,
    () => true,
    async () => new Response(null, { status: 404 }),
  );
  assert.equal(await store404.read(), null);
  await assert.rejects(store404.save('bad key'), /valid TAMU API key/);

  const unverified = createCredentialStore(
    'pickledgerpro',
    fakeUser('google.com', false),
    new AbortController().signal,
    () => true,
    async () => new Response(null, { status: 200 }),
  );
  await assert.rejects(unverified.read(), /verified Google account/);
});
