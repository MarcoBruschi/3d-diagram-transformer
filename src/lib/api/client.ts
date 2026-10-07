/**
 * Enterprise Client-Side API Client for 3D Diagram Transformer SaaS
 * Features:
 * 1. Automatic 429 Too Many Requests interception with live countdown toast
 * 2. Automatic 503 Service Unavailable handling without technical stack leaking
 * 3. Deep sanitization of all errors to prevent stack traces, SQL, or internal path leaks
 */

import { toast, formatUserErrorMessage } from '@/components/ui/Toast';

export class ApiError extends Error {
  public status: number;
  public data?: any;

  constructor(message: string, status: number = 500, data?: any) {
    super(formatUserErrorMessage(message));
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

export class RateLimitError extends ApiError {
  public retryAfter: number;

  constructor(message: string, retryAfter: number = 30, data?: any) {
    super(message, 429, data);
    this.name = 'RateLimitError';
    this.retryAfter = retryAfter;
  }
}

export class ServiceUnavailableError extends ApiError {
  constructor(message: string = 'Serviço temporariamente indisponível.', data?: any) {
    super(message, 503, data);
    this.name = 'ServiceUnavailableError';
  }
}

export interface ClientOptions extends RequestInit {
  timeoutMs?: number;
  silent?: boolean; // Do not pop automatic toasts
}

/**
 * Parses the Retry-After header which can be either seconds or an HTTP Date string.
 */
export function parseRetryAfterHeader(headerValue: string | null): number {
  if (!headerValue) return 30;

  const seconds = parseInt(headerValue, 10);
  if (!isNaN(seconds) && seconds > 0) {
    return seconds;
  }

  const dateMs = Date.parse(headerValue);
  if (!isNaN(dateMs)) {
    const diffSeconds = Math.ceil((dateMs - Date.now()) / 1000);
    return Math.max(1, diffSeconds);
  }

  return 30;
}

export async function client<T = any>(
  endpoint: string,
  options: ClientOptions = {}
): Promise<T> {
  const { timeoutMs = 20000, silent = false, headers: customHeaders, ...rest } = options;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  const headers = new Headers(customHeaders || {});
  if (!headers.has('Content-Type') && !(rest.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }

  // Include access token if available in browser
  if (typeof window !== 'undefined') {
    const token = localStorage.getItem('diag_access_token');
    if (token && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${token}`);
    }
  }

  try {
    const response = await fetch(endpoint, {
      ...rest,
      headers,
      signal: controller.signal,
      credentials: 'include',
    });

    clearTimeout(timeoutId);

    // 1. Success response handling
    if (response.ok) {
      const contentType = response.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        return (await response.json()) as T;
      }
      return (await response.text()) as unknown as T;
    }

    // 2. Extract error body safely
    let errorData: any = {};
    try {
      errorData = await response.json();
    } catch {
      errorData = { error: response.statusText || `HTTP ${response.status}` };
    }

    const rawMessage = errorData.error || errorData.message || `Erro ${response.status}`;

    // 3. Status 429 Too Many Requests Handling
    if (response.status === 429) {
      const retryHeader = response.headers.get('Retry-After');
      const retryAfter = errorData.retryAfter || parseRetryAfterHeader(retryHeader);

      if (!silent && typeof window !== 'undefined') {
        toast.rateLimit(retryAfter, `Muitas tentativas. Aguarde ${retryAfter} segundos para continuar.`);
      }

      throw new RateLimitError(
        `Limite de requisições excedido. Aguarde ${retryAfter} segundos.`,
        retryAfter,
        errorData
      );
    }

    // 4. Status 503 Service Unavailable Handling
    if (response.status === 503) {
      const friendlyMessage = 'Serviço temporariamente indisponível para manutenção. Tente novamente em instantes.';
      if (!silent && typeof window !== 'undefined') {
        toast.warning(friendlyMessage, 'Serviço Indisponível');
      }
      throw new ServiceUnavailableError(friendlyMessage, errorData);
    }

    // 5. General Error (sanitized, zero stack leaks)
    const sanitizedMsg = formatUserErrorMessage(rawMessage);
    if (!silent && typeof window !== 'undefined' && response.status >= 500) {
      toast.error(sanitizedMsg);
    }

    throw new ApiError(sanitizedMsg, response.status, errorData);
  } catch (err: any) {
    clearTimeout(timeoutId);

    if (err.name === 'AbortError') {
      const timeoutMessage = 'A requisição demorou muito para responder. Verifique sua conexão.';
      if (!silent && typeof window !== 'undefined') {
        toast.error(timeoutMessage);
      }
      throw new ApiError(timeoutMessage, 408);
    }

    if (err instanceof ApiError) {
      throw err;
    }

    const networkMsg = formatUserErrorMessage(err);
    if (!silent && typeof window !== 'undefined') {
      toast.error(networkMsg);
    }
    throw new ApiError(networkMsg, 0);
  }
}

// Convenience REST methods
client.get = <T = any>(url: string, options?: ClientOptions) =>
  client<T>(url, { ...options, method: 'GET' });

client.post = <T = any>(url: string, body?: any, options?: ClientOptions) =>
  client<T>(url, {
    ...options,
    method: 'POST',
    body: body instanceof FormData ? body : JSON.stringify(body),
  });

client.put = <T = any>(url: string, body?: any, options?: ClientOptions) =>
  client<T>(url, {
    ...options,
    method: 'PUT',
    body: body instanceof FormData ? body : JSON.stringify(body),
  });

client.delete = <T = any>(url: string, options?: ClientOptions) =>
  client<T>(url, { ...options, method: 'DELETE' });

export const apiClient = client;
