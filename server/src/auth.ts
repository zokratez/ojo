import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import type { AuthenticatedUser, Authenticator } from "./types.js";

export class SupabaseAuthenticator implements Authenticator {
  private readonly client: SupabaseClient;

  constructor(url: string, publishableKey: string) {
    this.client = createClient(url, publishableKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
        detectSessionInUrl: false,
      },
    });
  }

  async authenticate(token: string): Promise<AuthenticatedUser | null> {
    const { data, error } = await this.client.auth.getUser(token);
    if (error || !data.user) return null;
    return { id: data.user.id, token };
  }
}
