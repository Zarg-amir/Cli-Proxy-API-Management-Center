/**
 * Resolves the Antigravity Hub User-Agent the same way the backend does, so quota checks
 * report the same client version as the backend's own Antigravity traffic.
 */

import { apiCallApi, type ApiCallRequest, type ApiCallResult } from './apiCall';
import {
  ANTIGRAVITY_HUB_FALLBACK_VERSION,
  ANTIGRAVITY_HUB_MANIFEST_URL,
  buildAntigravityRequestHeaders,
  buildAntigravityUserAgent,
} from '@/utils/quota/constants';

// Backend refreshes every 3h with a 6h TTL; 3h keeps us within one release of it.
const VERSION_TTL_MS = 3 * 60 * 60 * 1000;
// After a failed fetch, wait before asking again instead of retrying on every quota load.
const RETRY_AFTER_FAILURE_MS = 10 * 60 * 1000;

const SEMVER = /^\d+\.\d+\.\d+$/;

export const parseAntigravityManifestVersion = (manifest: string): string | null => {
  const match = /^version:\s*['"]?([^'"\s]+)['"]?\s*$/m.exec(manifest);
  const version = match?.[1]?.trim();
  return version && SEMVER.test(version) ? version : null;
};

type Request = (payload: ApiCallRequest) => Promise<ApiCallResult>;

export const createAntigravityUserAgentResolver = (
  request: Request,
  now: () => number = Date.now
) => {
  let version: string | null = null;
  let expiresAt = 0;
  let inflight: Promise<string> | null = null;

  const fetchVersion = async (): Promise<string> => {
    try {
      // No authIndex: the backend fetches the public manifest without any account token.
      const result = await request({
        method: 'GET',
        url: ANTIGRAVITY_HUB_MANIFEST_URL,
        header: { 'User-Agent': 'electron-builder', 'Cache-Control': 'no-cache' },
      });
      const fetched =
        result.statusCode === 200 ? parseAntigravityManifestVersion(result.bodyText) : null;
      if (fetched) {
        version = fetched;
        expiresAt = now() + VERSION_TTL_MS;
        return fetched;
      }
    } catch {
      // Fall through to the cached or fallback version, like the backend.
    }
    expiresAt = now() + RETRY_AFTER_FAILURE_MS;
    version ??= ANTIGRAVITY_HUB_FALLBACK_VERSION;
    return version;
  };

  const getVersion = (): Promise<string> => {
    if (version && now() < expiresAt) return Promise.resolve(version);
    inflight ??= fetchVersion().finally(() => {
      inflight = null;
    });
    return inflight;
  };

  return {
    getVersion,
    async getRequestHeaders(): Promise<Record<string, string>> {
      return buildAntigravityRequestHeaders(buildAntigravityUserAgent(await getVersion()));
    },
  };
};

const resolver = createAntigravityUserAgentResolver((payload) => apiCallApi.request(payload));

export const getAntigravityRequestHeaders = resolver.getRequestHeaders;
