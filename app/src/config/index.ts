export const CONFIG = {
  SITE_URL: 'https://www.park-rater.com/tcg/parc',
  APP_NAME: 'Park Rater',
  USER_AGENT:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
};

export const UPDATE_CHECK = {
  MANIFEST_PATH: '/app/version.json',
  GITHUB_VERSION_RAW_PATH: '/raw/refs/heads/main/app/version.json',
  TIMEOUT_MS: 5000,
  PENDING_DOWNLOAD_KEY: 'update:pendingDownload',
};

export const FALLBACK_CONFIG = {
  PRIMARY_URL: 'https://www.park-rater.com/tcg/parc',
  MIRRORS: [] as string[],
  GITHUB_URL: 'https://www.park-rater.com/tcg/parc',
};
