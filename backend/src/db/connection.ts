import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const BUNDLED_CA_CERTIFICATE_PATH = fileURLToPath(
  new URL('../../certs/prod-ca-2021.crt', import.meta.url)
);

export function resolveCaCertificatePath(
  caCertificatePath: string,
  platform: NodeJS.Platform = process.platform
): string {
  const certificatePath = caCertificatePath.trim();
  if (
    platform !== 'win32' &&
    (/^[a-z]:[\\/]/i.test(certificatePath) || !existsSync(certificatePath)) &&
    existsSync(BUNDLED_CA_CERTIFICATE_PATH)
  ) {
    return BUNDLED_CA_CERTIFICATE_PATH;
  }
  return certificatePath;
}

export function getDatabaseConnectionString(
  connectionString: string | undefined,
  caCertificatePath = process.env.SUPABASE_SSL_ROOT_CERT
): string {
  if (!connectionString) {
    throw new Error('DATABASE_URL is missing from the backend environment.');
  }

  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    throw new Error('DATABASE_URL must be a valid PostgreSQL connection URL.');
  }

  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new Error('DATABASE_URL must use the postgres or postgresql protocol.');
  }

  url.searchParams.set('sslmode', 'verify-full');
  const configuredCaPath = caCertificatePath?.trim() || url.searchParams.get('sslrootcert')?.trim();
  if (configuredCaPath) {
    url.searchParams.set('sslrootcert', resolveCaCertificatePath(configuredCaPath));
  } else if (
    (url.hostname.endsWith('.supabase.co') || url.hostname.endsWith('.supabase.com')) &&
    existsSync(BUNDLED_CA_CERTIFICATE_PATH)
  ) {
    url.searchParams.set('sslrootcert', BUNDLED_CA_CERTIFICATE_PATH);
  }

  return url.toString();
}
