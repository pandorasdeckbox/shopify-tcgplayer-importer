import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { AppDatabase } from '../database.js';

const databaseUrl = process.env.SHOPIFY_IMPORTER_TEST_DATABASE_URL;
if (databaseUrl) {
  const parsedUrl = new URL(databaseUrl);
  const databaseName = decodeURIComponent(parsedUrl.pathname.slice(1));
  if (
    !['postgres:', 'postgresql:'].includes(parsedUrl.protocol)
    || parsedUrl.hostname !== ''
    || parsedUrl.searchParams.get('host') !== '/tmp'
    || databaseName !== 'tcgplayer_importer_test'
  ) {
    throw new Error('SHOPIFY_IMPORTER_TEST_DATABASE_URL must use the /tmp Unix socket and local tcgplayer_importer_test database');
  }
}

test('PostgreSQL persists OAuth state and serializes refresh-token rotation', {
  skip: !databaseUrl && 'Set SHOPIFY_IMPORTER_TEST_DATABASE_URL to run local PostgreSQL integration tests',
}, async t => {
  const db = await new AppDatabase({ databaseUrl }).init();
  const shop = `${randomUUID()}.myshopify.com`;
  const state = randomUUID();
  const now = Date.now();
  t.after(async () => {
    await db.pool.query('DELETE FROM oauth_states WHERE shop = $1', [shop]);
    await db.deleteShopifySession(shop);
    await db.close();
  });

  const session = {
    shop,
    accessToken: 'access-token-1',
    scope: 'read_products',
    expiresAt: now + 60_000,
    refreshToken: 'refresh-token-1',
    refreshTokenExpiresAt: now + 3_600_000,
  };
  await db.storeShopifySession(session);
  const storedSession = await db.loadShopifySession(shop);
  assert.deepEqual(storedSession, { ...session, updatedAt: storedSession.updatedAt });
  assert.ok(Number.isInteger(storedSession.updatedAt));

  const rotatedSession = {
    ...session,
    accessToken: 'access-token-2',
    refreshToken: 'refresh-token-2',
  };
  const rotations = await Promise.all([
    db.rotateShopifySession(shop, session.refreshToken, rotatedSession),
    db.rotateShopifySession(shop, session.refreshToken, rotatedSession),
  ]);
  assert.equal(rotations.filter(Boolean).length, 1);
  assert.equal((await db.loadShopifySession(shop)).refreshToken, rotatedSession.refreshToken);

  await db.saveOAuthState(shop, state, Date.now() + 60_000);
  assert.equal(await db.consumeOAuthState(shop, state), true);
  assert.equal(await db.consumeOAuthState(shop, state), false);
});
