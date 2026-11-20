import { appStore } from '@/state/store';
import { getApiBaseUrl } from './base-url';
import { createApiClient, type ApiClient } from './client';

let client: ApiClient | null = null;

/** The app's API client: build-time origin plus the token held in the store. */
export function getAppApiClient(): ApiClient {
  client ??= createApiClient({
    baseUrl: getApiBaseUrl(),
    getToken: () => appStore.getState().session.token,
  });
  return client;
}
