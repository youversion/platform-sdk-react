import * as z from 'zod/mini';
import { object } from './schemas/object';
import type { ApiConfig } from './types';
import { getInstallationId } from './installation-id';
import { SDK_VERSION_HEADER_NAME, buildSdkVersionHeaderValue } from './version';

type PrimitiveQueryParam = string | number | boolean;
type QueryParamValue = PrimitiveQueryParam | PrimitiveQueryParam[];
type QueryParams = Record<string, QueryParamValue>;
type JsonPrimitive = string | number | boolean | null;
type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };
type RequestData = Record<string, JsonValue>;
type RequestHeaders = Record<string, string>;
/** The HTTP status and decoded body of a successful API request. */
export type ApiResponse<T> = Readonly<{
  /** Successful HTTP response status. */
  status: number;
  /** Decoded response body. Choose `T` to match the endpoint's body, including empty responses. */
  data: T;
  /** Whether the HTTP body is empty, distinct from a JSON empty string or null. */
  emptyBody: boolean;
}>;

const HttpStatusCarrierSchema = object({
  status: z.number(),
  method: z.optional(z.unknown()),
});

const ErrorBodySchema = object({
  message: z.optional(z.string()),
  error: z.optional(z.string()),
});

/** Returns the response status only for the given uppercase HTTP method, such as `POST`. */
export function getHttpStatus(cause: unknown, options: { method: string }): number | undefined;
/**
 * Returns the HTTP status code attached to an error thrown by an API client,
 * or undefined when the error did not come from an HTTP response (network
 * failure, timeout, validation error). This is the supported way to branch on
 * status codes; the error's internal shape is not part of the public API.
 */
export function getHttpStatus(cause: unknown): number | undefined;
export function getHttpStatus(cause: unknown, options?: { method: string }): number | undefined {
  const parsed = HttpStatusCarrierSchema.safeParse(cause);
  return parsed.success && (options?.method === undefined || parsed.data.method === options.method)
    ? parsed.data.status
    : undefined;
}

/**
 * ApiClient is a lightweight HTTP client for interacting with the API using fetch.
 * It provides convenient methods for GET and POST requests with typed responses.
 */
export class ApiClient {
  private baseURL: string;
  private timeout: number;
  private defaultHeaders: RequestHeaders;
  public config: ApiConfig;

  /**
   * Creates an instance of ApiClient.
   *
   * @param config - The API configuration object containing baseUrl, timeout, and appKey.
   */
  constructor(config: ApiConfig) {
    this.config = {
      ...config,
    };
    const apiHost = config.apiHost || 'api.youversion.com';
    if (!apiHost) {
      throw new Error('ApiClient requires a host name. Provide an apiHost in the config.');
    }
    this.baseURL = 'https://' + apiHost;
    this.timeout = config.timeout || 10000;
    const installationId = config.installationId || getInstallationId();
    this.defaultHeaders = {
      'Content-Type': 'application/json',
      'X-YVP-App-Key': this.config.appKey,
      ...(installationId && { 'X-YVP-Installation-Id': installationId }),
      [SDK_VERSION_HEADER_NAME]: buildSdkVersionHeaderValue(),
      ...config.additionalHeaders,
    };
  }

  /** @internal Whether requests use this app's resolved host and default app-key header. */
  matchesApp(appKey: string | null, apiHost: string): boolean {
    try {
      return (
        appKey !== null &&
        new URL(this.baseURL).origin === new URL(`https://${apiHost}`).origin &&
        new Headers(this.defaultHeaders).get('X-YVP-App-Key') === appKey
      );
    } catch {
      return false;
    }
  }

  /**
   * Builds the query string from parameters
   */
  private buildQueryString(params?: QueryParams): string {
    if (!params) return '';

    const searchParams = new URLSearchParams();

    Object.entries(params).forEach(([key, value]) => {
      if (Array.isArray(value)) {
        value.forEach((item) => searchParams.append(key, String(item)));
      } else {
        searchParams.append(key, String(value));
      }
    });

    const queryString = searchParams.toString();
    return queryString ? `?${queryString}` : '';
  }

  /**
   * Makes an HTTP request with timeout support
   */
  private async request<T>(url: string, options: RequestInit = {}): Promise<ApiResponse<T>> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.timeout);

    try {
      const headers = new Headers(this.defaultHeaders);
      new Headers(options.headers).forEach((value, key) => {
        headers.set(key, value);
      });

      const response = await fetch(url, {
        ...options,
        signal: controller.signal,
        headers,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        const isDevelopment = process.env.NODE_ENV === 'development';
        let errorMessage = `HTTP error! status: ${response.status}`;
        try {
          const errorBody = await response.text();
          if (errorBody) {
            try {
              const errorJson = ErrorBodySchema.safeParse(JSON.parse(errorBody));
              const detailedMessage = errorJson.success
                ? errorJson.data.message || errorJson.data.error || errorBody
                : errorBody;
              if (isDevelopment) {
                errorMessage = detailedMessage;
              } else {
                errorMessage = `Request failed with status ${response.status}`;
              }
            } catch {
              if (isDevelopment) {
                errorMessage = errorBody;
              }
            }
          }
        } catch (error) {
          if (isDevelopment && error instanceof Error) {
            console.error('Failed to read error response:', error.message);
          }
        }
        const error = Object.assign(new Error(errorMessage), {
          status: response.status,
          statusText: response.statusText,
          method: options.method ?? 'GET',
        });
        throw error;
      }

      const contentType = response.headers.get('content-type');
      if (contentType?.includes('application/json')) {
        // A successful (2xx) response can legitimately carry an EMPTY body even
        // with a JSON content-type — most notably a DELETE that returns
        // `200 application/json` with no payload. `response.json()` throws
        // "Unexpected end of JSON input" on an empty body, which would surface a
        // successful write as a failure (e.g. deleteHighlight rejecting on a
        // real delete). Read as text first and treat an empty body as "no data".
        const text = await response.text();
        if (!text) {
          // SAFETY: empty 2xx JSON bodies (DELETE 200 with no payload) are
          // treated as undefined for the caller-owned generic T.
          return { data: undefined as T, emptyBody: true, status: response.status };
        }
        // SAFETY: this client only decodes JSON text. Callers own T and parse
        // untrusted payloads with Zod at their boundary.
        return { data: JSON.parse(text) as T, emptyBody: false, status: response.status };
      } else {
        const text = await response.text();
        // SAFETY: non-JSON 2xx bodies are returned as raw text. Callers that
        // asked for T=string receive it; other T values are caller-owned.
        return { data: text as T, emptyBody: text.length === 0, status: response.status };
      }
    } catch (error) {
      clearTimeout(timeoutId);
      if (error instanceof Error && error.name === 'AbortError') {
        throw new Error(`Request timeout after ${this.timeout}ms`);
      }
      throw error;
    }
  }

  /**
   * Sends a GET request to the specified API path with optional query parameters.
   *
   * @typeParam T - The expected response type.
   * @param path - The API endpoint path (relative to baseURL).
   * @param params - Optional query parameters to include in the request.
   * @returns A promise resolving to the response data of type T.
   */
  async get<T>(path: string, params?: QueryParams, headers?: RequestHeaders): Promise<T> {
    const { data } = await this.getWithStatus<T>(path, params, headers);
    return data;
  }

  /**
   * Sends a GET request and returns its status alongside the decoded body.
   * @typeParam T - The expected response body type.
   * @param path - The API endpoint path (relative to baseURL).
   * @param params - Optional query parameters to include in the request.
   * @param headers - Optional headers merged over the default headers.
   * @returns The HTTP status and decoded response body.
   */
  async getWithStatus<T>(
    path: string,
    params?: QueryParams,
    headers?: RequestHeaders,
  ): Promise<ApiResponse<T>> {
    const url = `${this.baseURL}${path}${this.buildQueryString(params)}`;
    return this.request<T>(url, {
      method: 'GET',
      headers,
    });
  }

  /**
   * Sends a POST request to the specified API path with optional data and query parameters.
   *
   * @typeParam T - The expected response type.
   * @param path - The API endpoint path (relative to baseURL).
   * @param data - Optional request body data to send.
   * @param params - Optional query parameters to include in the request.
   * @param headers - Optional headers merged over the default headers.
   * @returns A promise resolving to the response data of type T.
   */
  async post<T>(
    path: string,
    data?: RequestData,
    params?: QueryParams,
    headers?: RequestHeaders,
  ): Promise<T> {
    const url = `${this.baseURL}${path}${this.buildQueryString(params)}`;
    const response = await this.request<T>(url, {
      method: 'POST',
      body: data ? JSON.stringify(data) : undefined,
      headers,
    });
    return response.data;
  }

  /**
   * Sends a JSON PATCH request and returns the decoded response.
   * @typeParam T - The expected response body type.
   * @param path - The API endpoint path (relative to baseURL).
   * @param data - JSON request body. Explicit `null` values are preserved.
   * @param params - Optional query parameters to include in the request.
   * @param headers - Optional headers merged over the default headers.
   * @returns The decoded response body.
   */
  async patch<T>(
    path: string,
    data: RequestData,
    params?: QueryParams,
    headers?: RequestHeaders,
  ): Promise<T> {
    const url = `${this.baseURL}${path}${this.buildQueryString(params)}`;
    const response = await this.request<T>(url, {
      method: 'PATCH',
      body: JSON.stringify(data),
      headers,
    });
    return response.data;
  }

  /**
   * Sends a DELETE request to the specified API path with optional query parameters.
   *
   * @typeParam T - The expected response type.
   * @param path - The API endpoint path (relative to baseURL).
   * @param params - Optional query parameters to include in the request.
   * @param headers - Optional headers merged over the default headers.
   * @returns A promise resolving to the response data of type T (may be empty for 204 responses).
   */
  async delete<T>(path: string, params?: QueryParams, headers?: RequestHeaders): Promise<T> {
    const url = `${this.baseURL}${path}${this.buildQueryString(params)}`;
    const response = await this.request<T>(url, {
      method: 'DELETE',
      headers,
    });
    return response.data;
  }
}
