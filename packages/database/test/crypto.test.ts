import { decryptSecret, encryptSecret, hashSecret, randomClaimCode, verifySecret } from '../src/crypto';

describe('crypto helpers', () => {
  it('hashes and verifies secrets with scrypt', async () => {
    const h = await hashSecret('correct horse 1');
    expect(h.startsWith('scrypt$')).toBe(true);
    expect(await verifySecret('correct horse 1', h)).toBe(true);
    expect(await verifySecret('wrong', h)).toBe(false);
    expect(await verifySecret('x', 'garbage')).toBe(false);
  });
  it('encrypts integration secrets with AES-256-GCM and detects tampering', () => {
    const key = 'a'.repeat(64);
    const enc = encryptSecret('api-key-123', key);
    expect(enc.ciphertext).not.toContain('api-key');
    expect(decryptSecret(enc, key)).toBe('api-key-123');
    expect(() => decryptSecret({ ...enc, ciphertext: Buffer.from('tampered').toString('base64') }, key)).toThrow();
  });
  it('generates unambiguous claim codes', () => {
    expect(randomClaimCode()).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
  });
});
