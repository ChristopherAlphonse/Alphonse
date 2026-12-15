// Crockford base32: no I, L, O or U, so a code read aloud or retyped survives.
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
// 12 symbols of 5 bits: a squatter that records one pairing attempt must search 2^60 codes offline within the code's lifetime.
export const CODE_LENGTH = 12;
const CODE_GROUP = 4;
const NONCE_BYTES = 32;
const KEY_BITS = 256;
const HKDF_INFO = "alphonse-browse pairing v1";
const HEX = 16;
const CODE_PATTERN = new RegExp(`^[${ALPHABET}]{${CODE_LENGTH}}$`);
const HEX_256_PATTERN = /^[0-9a-f]{64}$/;

const encoder = new TextEncoder();
const hex = (bytes) =>
  [...new Uint8Array(bytes)].map((byte) => byte.toString(HEX).padStart(2, "0")).join("");
const fromHex = (text) =>
  new Uint8Array(text.match(/../g).map((pair) => Number.parseInt(pair, HEX)));

// The alphabet has 32 symbols, so masking 5 bits of a random byte is unbiased (a modulo by a non-power of 2 would not be).
export function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH));
  return [...bytes].map((byte) => ALPHABET[byte & (ALPHABET.length - 1)]).join("");
}

export function formatCode(code) {
  return code.match(new RegExp(`.{1,${CODE_GROUP}}`, "g")).join("-");
}

export function normalizeCode(input) {
  const code = String(input)
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
  return CODE_PATTERN.test(code) ? code : null;
}

export const isHex256 = (value) => typeof value === "string" && HEX_256_PATTERN.test(value);

export const newNonce = () => hex(crypto.getRandomValues(new Uint8Array(NONCE_BYTES)));

export const newKeyPair = () =>
  crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);

const pointOf = (jwk) => ({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y }); // oxlint-disable-line id-length -- JWK names the point coordinates x and y

export const publicJwk = async (pair) =>
  pointOf(await crypto.subtle.exportKey("jwk", pair.publicKey));

export async function sharedBits(pair, peerJwk) {
  const peer = await crypto.subtle.importKey(
    "jwk",
    pointOf(peerJwk),
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  return crypto.subtle.deriveBits({ name: "ECDH", public: peer }, pair.privateKey, KEY_BITS);
}

/** The pairing key: both sides derive it from the ECDH secret and the code, so neither crosses the socket. */
export async function pairKey(bits, code) {
  const material = await crypto.subtle.importKey("raw", bits, "HKDF", false, ["deriveBits"]);
  return hex(
    await crypto.subtle.deriveBits(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: encoder.encode(code),
        info: encoder.encode(HKDF_INFO),
      },
      material,
      KEY_BITS,
    ),
  );
}

/** Each side signs both nonces under its own role, so a proof cannot be replayed as the other side's or on another connection. */
export async function proof(key, role, bridgeNonce, extensionNonce) {
  const hmac = await crypto.subtle.importKey(
    "raw",
    fromHex(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(
    await crypto.subtle.sign(
      "HMAC",
      hmac,
      encoder.encode(`${role}\n${bridgeNonce}\n${extensionNonce}`),
    ),
  );
}

export function sameText(left, right) {
  if (typeof left !== "string" || typeof right !== "string" || left.length !== right.length) {
    return false;
  }
  let diff = 0;
  for (let index = 0; index < left.length; index++) {
    diff |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return diff === 0;
}

/**
 * The extension's side of one connection. Nothing from the bridge is obeyed until it proves it holds the key.
 * A pending code wins over a stored key, so pairing again replaces a key the bridge no longer has.
 */
export class ExtensionHandshake {
  constructor({ key, code }) {
    this.key = isHex256(key) ? key : null;
    this.code = code ?? null;
    this.codeSpent = false;
    this.expecting = "hello";
    this.pair = null;
    this.bridgeNonce = "";
    this.nonce = "";
    this.pendingKey = null;
  }

  async start(message) {
    if (!isHex256(message.nonce)) {
      return { fail: "the bridge sent a malformed nonce; not obeying it" };
    }
    this.bridgeNonce = message.nonce;
    if (this.code) {
      this.pair = await newKeyPair();
      this.expecting = "pairPub";
      return { send: { hs: "pair", pub: await publicJwk(this.pair) } };
    }
    if (this.key) {
      return this.auth(this.key);
    }
    return { fail: "not paired: run `browse pair` and enter its code in the extension's options" };
  }

  async auth(key) {
    this.pendingKey = key;
    this.nonce = newNonce();
    this.expecting = "ok";
    this.codeSpent = this.code !== null;
    return {
      send: {
        hs: "auth",
        nonce: this.nonce,
        proof: await proof(key, "extension", this.bridgeNonce, this.nonce),
      },
    };
  }

  async onMessage(message) {
    const expected = this.expecting;
    this.expecting = null;
    if (message.hs !== expected) {
      return { fail: `unexpected handshake message ${message.hs}` };
    }
    if (expected === "hello") {
      return this.start(message);
    }
    if (expected === "pairPub") {
      const bits = await sharedBits(this.pair, message.pub).catch(() => null);
      return bits
        ? this.auth(await pairKey(bits, this.code))
        : { fail: "the bridge sent an unusable public key; not obeying it" };
    }
    const expectedProof = await proof(this.pendingKey, "bridge", this.bridgeNonce, this.nonce);
    if (!sameText(message.proof, expectedProof)) {
      return { fail: "the bridge could not prove the pairing key; not obeying it" };
    }
    return this.code ? { trusted: true, newKey: this.pendingKey } : { trusted: true };
  }
}
