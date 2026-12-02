import { decryptCredentials } from "../crypto/vault.js";
import type { ColabAccountRow, Env } from "../types.js";
import { getSharedDemoMockProvider } from "./mock.js";
import { RealColabProvider } from "./real.js";
import type { ColabProvider, ProviderAccountContext } from "./types.js";

export function createColabProvider(
  env: Env,
  overrideProvider?: ColabProvider,
): ColabProvider {
  if (overrideProvider) return overrideProvider;
  if ((env.COLAB_PROVIDER ?? "real").toLowerCase() === "mock") {
    return getSharedDemoMockProvider();
  }
  return new RealColabProvider(
    env.GOOGLE_OAUTH_CLIENT_ID || env.COLAB_PUBLIC_OAUTH_CLIENT_ID,
    env.GOOGLE_OAUTH_CLIENT_SECRET || env.COLAB_PUBLIC_OAUTH_CLIENT_SECRET,
  );
}

export async function toProviderAccountContext(
  account: ColabAccountRow,
  vaultMasterKey: string,
): Promise<ProviderAccountContext> {
  const credentials = await decryptCredentials(
    account.encrypted_credentials,
    vaultMasterKey,
    account.account_id,
  );
  return {
    account_id: account.account_id,
    email: account.email,
    label: account.label,
    tier: account.tier,
    quota_project: account.quota_project ?? credentials.quota_project_id ?? null,
    credentials,
  };
}
