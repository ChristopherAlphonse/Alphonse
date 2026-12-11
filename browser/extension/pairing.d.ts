export type PublicJwk = { kty?: string; crv?: string; x?: string; y?: string };
export type Handshake = {
  hs: string;
  nonce?: string;
  proof?: string;
  pub?: PublicJwk;
};
export type HandshakeStep = {
  send?: Handshake;
  fail?: string;
  trusted?: boolean;
  newKey?: string;
};

export const CODE_LENGTH: number;
export function newCode(): string;
export function formatCode(code: string): string;
export function normalizeCode(input: unknown): string | null;
export function newNonce(): string;
export function newKeyPair(): Promise<CryptoKeyPair>;
export function publicJwk(pair: CryptoKeyPair): Promise<PublicJwk>;
export function sharedBits(pair: CryptoKeyPair, peerJwk: PublicJwk): Promise<ArrayBuffer>;
export function pairKey(bits: ArrayBuffer, code: string): Promise<string>;
export function proof(
  key: string,
  role: "bridge" | "extension",
  bridgeNonce: string,
  extensionNonce: string,
): Promise<string>;
export function sameText(left: unknown, right: unknown): boolean;

export class ExtensionHandshake {
  constructor(options: { key?: string | null; code?: string | null });
  onMessage(message: Handshake): Promise<HandshakeStep>;
}
