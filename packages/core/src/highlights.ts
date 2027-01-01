import type { ApiClient } from './client';
import type { BibleVersion, Collection, CreateHighlight, Highlight } from './types';
import { resolveAuthToken } from './auth-token';
import {
  HighlightColorSchema,
  HighlightCollectionWireSchema,
  HighlightPassageIdSchema,
  HighlightWireSchema,
  toHighlight,
} from './schemas/highlight';
import { BibleVersionIdSchema } from './schemas/version';
import { YouVersionPlatformConfiguration } from './YouVersionPlatformConfiguration';
import {
  isUsableBibleVersion,
  isVersionIdDecidablyUnusable,
  throwUnusableBibleVersion,
} from './version-filters';

/**
 * Options for getting highlights.
 * The API requires both a Bible version and a passage scope.
 */
export type GetHighlightsOptions = {
  /** Bible version identifier (sent to the API as `bible_id`). */
  version_id: number;
  /** Passage identifier in verse or chapter USFM format (e.g., "JHN.3" or "JHN.3.16"). */
  passage_id: string;
};

/**
 * Options for deleting highlights.
 */
export type DeleteHighlightOptions = {
  /** Bible version identifier (sent to the API as `bible_id`). */
  version_id: number;
};

type BearerAuthHeaders = {
  Authorization: string;
};

/**
 * Client for interacting with Highlights API endpoints.
 * Note: All endpoints require OAuth authentication with appropriate scopes
 * (`read_highlights` / `write_highlights`), passed as an
 * `Authorization: Bearer <token>` header.
 */
export class HighlightsClient {
  private client: ApiClient;

  /**
   * Creates a new HighlightsClient instance.
   * @param client The API client to use for requests.
   */
  constructor(client: ApiClient) {
    this.client = client;
  }

  /**
   * Gets the authentication token, either from the provided parameter or from the platform configuration.
   * @param accessToken - The signed-in user's OAuth access token. If omitted, the SDK uses
   *   the token it stored during browser sign-in.
   * @returns The authentication token.
   * @throws Error if no token is available.
   */
  private getAuthToken(accessToken?: string): string {
    return resolveAuthToken(accessToken, 'accessing highlights');
  }

  private authHeaders(accessToken?: string): BearerAuthHeaders {
    return { Authorization: `Bearer ${this.getAuthToken(accessToken)}` };
  }

  private validateVersionId(value: number): void {
    try {
      BibleVersionIdSchema.parse(value);
    } catch {
      throw new Error('Version ID must be a positive integer');
    }
  }

  private validatePassageId(value: string): void {
    try {
      HighlightPassageIdSchema.parse(value);
    } catch {
      throw new Error('Passage ID must be a non-empty string');
    }
  }

  private async assertUsableVersion(versionId: number): Promise<void> {
    if (isVersionIdDecidablyUnusable(versionId)) {
      throwUnusableBibleVersion();
    }
    if (YouVersionPlatformConfiguration.permittedLanguageTags === undefined) {
      return;
    }
    const version = await this.client.get<BibleVersion>(`/v1/bibles/${versionId}`);
    if (!isUsableBibleVersion({ id: version.id, languageTag: version.language_tag })) {
      throwUnusableBibleVersion();
    }
  }

  private validateColor(value: string): void {
    try {
      HighlightColorSchema.parse(value);
    } catch {
      throw new Error('Color must be a 6-character hex string without #');
    }
  }

  /**
   * Generates a unique `request_id` for a create call, which the API requires on
   * every create. Note: a new id is minted per call, so this does not by itself
   * make caller-level retries idempotent — reuse the same id across retries of a
   * single logical create if end-to-end idempotency is needed.
   */
  private generateRequestId(): string {
    if (globalThis.crypto?.randomUUID) {
      return globalThis.crypto.randomUUID();
    }
    // Extremely old runtimes only; uniqueness (not randomness quality) is what matters here.
    return `yvp-${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}`;
  }

  /**
   * Fetches a collection of highlights for a user.
   * The response will return a color per verse without ranges.
   * Requires OAuth with read_highlights scope.
   * @param options Query parameters scoping the fetch. `version_id` and `passage_id`
   *   (verse or chapter USFM, e.g. "JHN.3") are both required by the API.
   * @param accessToken - The signed-in user's OAuth access token. If omitted, the SDK uses
   *   the token it stored during browser sign-in.
   * @returns A collection of Highlight objects.
   */
  async getHighlights(
    options: GetHighlightsOptions,
    accessToken?: string,
  ): Promise<Collection<Highlight>> {
    this.validateVersionId(options.version_id);
    this.validatePassageId(options.passage_id);
    const headers = this.authHeaders(accessToken);
    await this.assertUsableVersion(options.version_id);

    const response = await this.client.get<unknown>(
      `/v1/highlights`,
      { bible_id: options.version_id, passage_id: options.passage_id },
      headers,
    );

    // The API returns 204 (empty body) when the passage has no highlights,
    // which is the common case. Treat it as an empty collection rather than a
    // parse failure.
    if (response === '' || response == null) {
      return { data: [], next_page_token: null };
    }

    const parsed = HighlightCollectionWireSchema.safeParse(response);
    if (!parsed.success) {
      throw new Error(`Unexpected highlights API response: ${parsed.error.message}`);
    }

    return {
      data: parsed.data.data.map(toHighlight),
      next_page_token: parsed.data.next_page_token ?? null,
    };
  }

  /**
   * Creates or updates a highlight on a passage.
   * Verse ranges may be used in the passage_id attribute.
   * Requires OAuth with write_highlights scope.
   * @param data The highlight data to create or update.
   * @param accessToken - The signed-in user's OAuth access token. If omitted, the SDK uses
   *   the token it stored during browser sign-in.
   * @returns The created or updated Highlight object.
   */
  async createHighlight(data: CreateHighlight, accessToken?: string): Promise<Highlight> {
    this.validateVersionId(data.version_id);
    this.validatePassageId(data.passage_id);
    this.validateColor(data.color);
    // A language filter may await a catalog request across an account change.
    const headers = this.authHeaders(accessToken);
    await this.assertUsableVersion(data.version_id);

    const response = await this.client.post<unknown>(
      `/v1/highlights`,
      {
        request_id: this.generateRequestId(),
        highlight: {
          bible_id: data.version_id,
          passage_id: data.passage_id,
          // The API only accepts lowercase hex; normalize so a caller-supplied
          // uppercase color doesn't get rejected server-side.
          color: data.color.toLowerCase(),
        },
      },
      undefined,
      headers,
    );

    const parsed = HighlightWireSchema.safeParse(response);
    if (!parsed.success) {
      throw new Error(`Unexpected highlights API response: ${parsed.error.message}`);
    }

    return toHighlight(parsed.data);
  }

  /**
   * Clears highlights for a passage.
   * Requires OAuth with write_highlights scope.
   *
   * UNVERIFIED / likely unsupported: passing a verse RANGE (e.g. "MAT.1.1-5")
   * returned a non-2xx from staging (observed with `JHN.1.2-3`), even though the
   * API stores highlights per verse and POST accepts ranges. Until the API team
   * confirms range delete, callers should send one DELETE per verse passage-id
   * (e.g. "MAT.1.1"). See YPE-1034.
   * @param passageId The passage identifier (single-verse USFM, e.g., "MAT.1.1").
   * @param options Query parameters; `version_id` is required by the API (sent as `bible_id`).
   * @param accessToken - The signed-in user's OAuth access token. If omitted, the SDK uses
   *   the token it stored during browser sign-in.
   * @returns Promise that resolves when highlights are deleted (204 response).
   */
  async deleteHighlight(
    passageId: string,
    options: DeleteHighlightOptions,
    accessToken?: string,
  ): Promise<void> {
    this.validatePassageId(passageId);
    this.validateVersionId(options.version_id);
    // A language filter may await a catalog request across an account change.
    const headers = this.authHeaders(accessToken);
    await this.assertUsableVersion(options.version_id);

    await this.client.delete<void>(
      `/v1/highlights/${encodeURIComponent(passageId)}`,
      { bible_id: options.version_id },
      headers,
    );
  }
}
