import { describe, expect, test } from 'bun:test';
import type { ApiCallRequest, ApiCallResult } from '../src/services/api/apiCall';
import {
  createAntigravityUserAgentResolver,
  parseAntigravityManifestVersion,
} from '../src/services/api/antigravityUserAgent';
import {
  ANTIGRAVITY_HUB_MANIFEST_URL,
  buildAntigravityUserAgent,
} from '../src/utils/quota/constants';

const ok = (bodyText: string): ApiCallResult => ({
  statusCode: 200,
  header: {},
  bodyText,
  body: bodyText,
});

describe('buildAntigravityUserAgent', () => {
  test('matches the backend format, with cl= only for known releases', () => {
    expect(buildAntigravityUserAgent('2.24.0')).toBe(
      'antigravity/hub/2.24.0 (aidev_client; os_type=darwin; arch=arm64; cl=1000335682)'
    );
    expect(buildAntigravityUserAgent('2.34.0')).toBe(
      'antigravity/hub/2.34.0 (aidev_client; os_type=darwin; arch=arm64)'
    );
  });
});

describe('parseAntigravityManifestVersion', () => {
  test('reads the version line and rejects non-semver', () => {
    expect(parseAntigravityManifestVersion('version: 2.34.0\nfiles:\n  - url: x\n')).toBe('2.34.0');
    expect(parseAntigravityManifestVersion("version: '2.35.1'\n")).toBe('2.35.1');
    expect(parseAntigravityManifestVersion('version: latest\n')).toBeNull();
    expect(parseAntigravityManifestVersion('')).toBeNull();
  });
});

describe('createAntigravityUserAgentResolver', () => {
  test('fetches the manifest without an account, caches it, and shares in-flight lookups', async () => {
    const calls: ApiCallRequest[] = [];
    let clock = 0;
    const resolver = createAntigravityUserAgentResolver(
      async (payload) => {
        calls.push(payload);
        return ok('version: 2.34.0\n');
      },
      () => clock
    );

    const [a, b] = await Promise.all([resolver.getRequestHeaders(), resolver.getRequestHeaders()]);
    expect(a['User-Agent']).toBe(
      'antigravity/hub/2.34.0 (aidev_client; os_type=darwin; arch=arm64)'
    );
    expect(b).toEqual(a);
    expect(a.Authorization).toBe('Bearer $TOKEN$');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(ANTIGRAVITY_HUB_MANIFEST_URL);
    expect(calls[0].authIndex).toBeUndefined();

    clock += 60 * 60 * 1000;
    await resolver.getVersion();
    expect(calls).toHaveLength(1);

    clock += 3 * 60 * 60 * 1000;
    await resolver.getVersion();
    expect(calls).toHaveLength(2);
  });

  test('falls back to the backend floor, then keeps the last good version on failure', async () => {
    let clock = 0;
    let response: () => Promise<ApiCallResult> = () => Promise.reject(new Error('offline'));
    const resolver = createAntigravityUserAgentResolver(
      () => response(),
      () => clock
    );

    expect(await resolver.getVersion()).toBe('2.24.0');

    response = async () => ok('version: 2.34.0\n');
    clock += 11 * 60 * 1000;
    expect(await resolver.getVersion()).toBe('2.34.0');

    response = async () => ({ statusCode: 503, header: {}, bodyText: '', body: null });
    clock += 4 * 60 * 60 * 1000;
    expect(await resolver.getVersion()).toBe('2.34.0');
  });
});
