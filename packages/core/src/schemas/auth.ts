import * as z from 'zod/mini';
import { object } from './object';

/** OAuth `state`-bound permission list persisted across the redirect handoff. */
export const StatePermissionsStashSchema = object({
  state: z.string(),
  permissions: z.array(z.string()),
});
export type StatePermissionsStash = z.infer<typeof StatePermissionsStashSchema>;

/** Optimistic data-exchange grants cached in storage, scoped to a user. */
export const StoredGrantsSchema = object({
  userId: z.string(),
  permissions: z.array(z.string()),
  highlightGrantId: z.optional(z.string()),
});
export type StoredGrants = z.infer<typeof StoredGrantsSchema>;

/** OAuth grants bound to the access token and verified profile that received them. */
export const StoredOAuthSessionSchema = object({
  accessToken: z.string(),
  refreshToken: z.nullable(z.string()),
  userId: z.string(),
  scope: z.string(),
  // Grant identity survives token rotation, but changes on a new authorization.
  authorizationId: z.optional(z.string()),
  // Optional for bindings written before expiry metadata was introduced.
  expiresAt: z.optional(z.nullable(z.number())),
});
export type StoredOAuthSession = z.infer<typeof StoredOAuthSessionSchema>;

/** Claims read from an ID token for UI display. Signature is not verified here. */
export const IdTokenClaimsSchema = object({
  sub: z.catch(z.optional(z.string()), undefined),
  name: z.catch(z.optional(z.string()), undefined),
  profile_picture: z.catch(z.optional(z.string()), undefined),
  email: z.catch(z.optional(z.string()), undefined),
});
export type IdTokenClaims = z.infer<typeof IdTokenClaimsSchema>;

/** Seconds until expiry. Live `/auth/token` sends a digit string; mocks may send a number. */
const TokenExpiresInSchema = z.pipe(
  z.union([z.number(), z.pipe(z.string().check(z.regex(/^\d+$/)), z.transform(Number))]),
  z.int().check(z.positive()),
);

export const TokenExchangeResponseSchema = object({
  access_token: z.string(),
  expires_in: TokenExpiresInSchema,
  id_token: z.string(),
  refresh_token: z.string(),
  scope: z.string(),
  token_type: z.string(),
});
export type TokenExchangeResponse = z.infer<typeof TokenExchangeResponseSchema>;

export const TokenRefreshResponseSchema = object({
  access_token: z.string(),
  expires_in: TokenExpiresInSchema,
  refresh_token: z.string(),
  scope: z.optional(z.string()),
  token_type: z.string(),
});
export type TokenRefreshResponse = z.infer<typeof TokenRefreshResponseSchema>;
