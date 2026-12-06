import { createServer } from 'http';
import { AddressInfo } from 'net';
import { exportJWK, generateKeyPair, JWTPayload, SignJWT } from 'jose';

const realm = 'Userenter';
const audience = 'socialbook-api';
export const spaClientId = 'socialbook';
const keyId = 'endpoint-test-key';

export async function startJwtFixture() {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = { ...await exportJWK(publicKey), alg: 'RS256', kid: keyId };
  const server = createServer((req, res) => {
    if (req.url !== `/realms/${realm}/protocol/openid-connect/certs`) {
      res.writeHead(404).end();
      return;
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ keys: [jwk] }));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const { port } = server.address() as AddressInfo;
  const keycloakUrl = `http://127.0.0.1:${port}`;
  return {
    env: {
      KEYCLOAK_URL: keycloakUrl,
      KEYCLOAK_REALM: realm,
      KEYCLOAK_PUBLIC_CLIENT_ID: spaClientId,
      KEYCLOAK_AUDIENCE: audience,
    },
    async authorization(subject: string, claims: JWTPayload): Promise<string> {
      const token = await new SignJWT({
        typ: 'Bearer',
        azp: spaClientId,
        aud: audience,
        ...claims,
      })
        .setIssuer(`${keycloakUrl}/realms/${realm}`)
        .setSubject(subject)
        .setIssuedAt()
        .setExpirationTime('5m')
        .setProtectedHeader({ alg: 'RS256', kid: keyId })
        .sign(privateKey);
      return `Bearer ${token}`;
    },
    close: () => new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
    }),
  };
}
