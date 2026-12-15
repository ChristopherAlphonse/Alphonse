// oxlint-disable-next-line id-length -- JWK names the point coordinates x and y
export type PublicJwk = { kty?: string; crv?: string; x?: string; y?: string };
export type Handshake = {
  hs: string;
  nonce?: string | undefined;
  proof?: string | undefined;
  pub?: PublicJwk | undefined;
};
export type HandshakeStep = {
  send?: Handshake | undefined;
  fail?: string | undefined;
  trusted?: boolean | undefined;
  newKey?: string | undefined;
};

export const CODE_LENGTH: number;
export function newCode(): string;
export function formatCode(code: string): string;
export function normalizeCode(input: unknown): string | null;
export function isHex256(value: unknown): value is string;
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
  readonly code: string | null;
  readonly codeSpent: boolean;
  onMessage(message: Handshake): Promise<HandshakeStep>;
}
