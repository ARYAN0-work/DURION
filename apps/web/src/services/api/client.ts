import axios, { type AxiosInstance } from 'axios';
import { normalizeApiError } from './errors';

export const DEFAULT_API_TIMEOUT_MS = 10_000;

export function resolveApiBaseUrl(rawBaseUrl?: string): string {
  const configured = rawBaseUrl ?? import.meta.env.VITE_API_BASE_URL ?? '';
  return configured.trim().replace(/\/+$/, '');
}

export interface ApiClientOptions {
  readonly baseURL?: string;
  readonly timeoutMs?: number;
}

export function createApiClient(
  options: ApiClientOptions = {},
): AxiosInstance {
  const client = axios.create({
    baseURL: resolveApiBaseUrl(options.baseURL),
    timeout: options.timeoutMs ?? DEFAULT_API_TIMEOUT_MS,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
  });

  client.interceptors.response.use(
    (response) => response,
    (error: unknown) => Promise.reject(normalizeApiError(error)),
  );

  return client;
}

export const apiClient = createApiClient();
