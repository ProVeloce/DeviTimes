import { BRAND_LOGO_DATA_URI } from './brand-logo-data';
export { BRAND_LOGO_DATA_URI };

const cachedDataUriMap = new Map<string, string>();

export function setCachedAssetDataUri(url: string, dataUri: string): void {
  cachedDataUriMap.set(url, dataUri);
}

export function getCachedAssetDataUri(url: string): string | undefined {
  return cachedDataUriMap.get(url);
}

export function resolveReceiptLogoSrc(logoUrl?: string): string {
  const url = logoUrl?.trim();
  if (url) {
    return cachedDataUriMap.get(url) ?? url;
  }
  return BRAND_LOGO_DATA_URI;
}
