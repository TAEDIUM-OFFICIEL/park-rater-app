import { FALLBACK_CONFIG } from '../config';

export type AddressConfig = {
  primaryUrl: string;
  mirrors: string[];
  githubUrl: string;
};

const DEFAULT_CONFIG: AddressConfig = {
  primaryUrl: FALLBACK_CONFIG.PRIMARY_URL,
  mirrors: FALLBACK_CONFIG.MIRRORS,
  githubUrl: FALLBACK_CONFIG.GITHUB_URL,
};

export async function resolveAddressConfig(): Promise<AddressConfig> {
  return DEFAULT_CONFIG;
}
