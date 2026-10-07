import type { AuthenticatedUser, Authenticator } from "./types.js";

/**
 * Not a credential. The phone client sends this when EXPO_PUBLIC_LOCAL=1.
 * Documented in server/.env.example. Keep it in sync with ojo-client src/env.ts.
 */
export const DEFAULT_LOCAL_DEV_TOKEN = "ojo-local-dev";

/** Anonymous local user. Stable so repeat scans share one public.users row. */
export const DEFAULT_LOCAL_USER_ID = "11111111-1111-4111-8111-111111111111";

export class LocalAuthenticator implements Authenticator {
  constructor(
    private readonly devToken: string,
    private readonly userId: string,
  ) {}

  async authenticate(token: string): Promise<AuthenticatedUser | null> {
    if (token !== this.devToken) return null;
    return { id: this.userId, token };
  }
}
