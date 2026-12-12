import { describe, expect, it } from 'vitest';
import {
  decryptToken,
  encryptToken,
  normalizeDriveFolderPath,
} from '../worker/services/googleDrive';
import type { CloudflareEnv } from '../worker/env';

const mockEnv = {
  SESSION_SECRET: 'test-32-byte-secret-for-aes-gcm-encryption-check',
} as CloudflareEnv;

describe('Google Drive path normalization & token encryption', () => {
  it('normalizes user folder paths safely', () => {
    expect(normalizeDriveFolderPath('ContextRead/Books')).toBe('ContextRead/Books');
    expect(normalizeDriveFolderPath(' /My Books//Finance/ ')).toBe('My Books/Finance');
    expect(normalizeDriveFolderPath('..\\..\\Reading\\Books')).toBe('Reading/Books');
    expect(normalizeDriveFolderPath('   /   ')).toBe('ContextRead/Books');
  });

  it('encrypts and decrypts OAuth tokens using AES-GCM roundtrip', async () => {
    const token = 'ya29.a0AfH6SM_example_google_drive_refresh_token';
    const encrypted = await encryptToken(mockEnv, token);
    expect(encrypted.startsWith('v1.')).toBe(true);
    expect(encrypted).not.toContain(token);

    const decrypted = await decryptToken(mockEnv, encrypted);
    expect(decrypted).toBe(token);
  });

  it('produces unique ciphertexts per encryption via random IV', async () => {
    const a = await encryptToken(mockEnv, 'same-token');
    const b = await encryptToken(mockEnv, 'same-token');
    expect(a).not.toBe(b);
    expect(await decryptToken(mockEnv, a)).toBe('same-token');
    expect(await decryptToken(mockEnv, b)).toBe('same-token');
  });
});
