import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseOwnerVaultMembership } from './owner-vault.ts';

test('parseOwnerVaultMembership accepts active v1 memberships with valid vault ids', () => {
  assert.deepEqual(
    parseOwnerVaultMembership({ schemaVersion: 1, status: 'active', vaultId: 'vault_owner-123456' }),
    { schemaVersion: 1, status: 'active', vaultId: 'vault_owner-123456' },
  );
  assert.equal(parseOwnerVaultMembership({ schemaVersion: 2, status: 'active', vaultId: 'vault_owner-123456' }), null);
  assert.equal(parseOwnerVaultMembership({ schemaVersion: 1, status: 'revoked', vaultId: 'vault_owner-123456' }), null);
  assert.equal(parseOwnerVaultMembership({ schemaVersion: 1, status: 'active', vaultId: 'short' }), null);
  assert.equal(parseOwnerVaultMembership(null), null);
});
