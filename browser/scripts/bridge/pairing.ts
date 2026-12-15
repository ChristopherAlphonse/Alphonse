import { createHash } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import {
  type Handshake,
  isHex256,
  newCode,
  newKeyPair,
  newNonce,
  pairKey,
  proof,
  publicJwk,
  sameText,
  sharedBits,
} from "../../extension/pairing.js";
import { PAIRING_CODE_TTL_MS, PAIRING_FAILURES_MAX } from "../shared/config.ts";
import { writePrivate } from "../shared/util.ts";

const KEY_ID_CHARS = 12;

type Step = { send?: Handshake; fail?: string; trusted?: boolean };
type PendingCode = { code: string; expires: number };

export class PairingStore {
  private codes: PendingCode[] = [];
  private failures = 0;
  private readonly keyFile: string;
  private readonly now: () => number;

  constructor(keyFile: string, now: () => number = Date.now) {
    this.keyFile = keyFile;
    this.now = now;
  }

  key(): string | null {
    try {
      const key = readFileSync(this.keyFile, "utf8").trim();
      return isHex256(key) ? key : null;
    } catch {
      return null;
    }
  }

  /** A short fingerprint, so `browse pair` can tell a new key from the one it replaces without seeing either. */
  keyId(): string | null {
    const key = this.key();
    return key ? createHash("sha256").update(key).digest("hex").slice(0, KEY_ID_CHARS) : null;
  }

  mint(): string {
    const code = newCode();
    this.codes = [...this.pending(), { code, expires: this.now() + PAIRING_CODE_TTL_MS }];
    return code;
  }

  hasPending(): boolean {
    return this.pending().length > 0;
  }

  /** Tries every live code against the extension's proof. Too many misses void them all, so codes cannot be guessed online. */
  async claim(
    bits: ArrayBuffer,
    bridgeNonce: string,
    extensionNonce: string,
    extensionProof: unknown,
  ): Promise<string | null> {
    for (const { code } of this.pending()) {
      const key = await pairKey(bits, code);
      if (sameText(extensionProof, await proof(key, "extension", bridgeNonce, extensionNonce))) {
        writePrivate(this.keyFile, key);
        this.codes = [];
        this.failures = 0;
        return key;
      }
    }
    this.failures++;
    if (this.failures >= PAIRING_FAILURES_MAX) {
      this.codes = [];
      this.failures = 0;
    }
    return null;
  }

  revoke(): void {
    rmSync(this.keyFile, { force: true });
    this.codes = [];
  }

  private pending(): PendingCode[] {
    const now = this.now();
    return this.codes.filter((entry) => entry.expires > now);
  }
}

/** The bridge's side of one extension connection. The socket joins the relay only once `trusted` comes back. */
export class BridgeHandshake {
  readonly nonce = newNonce();
  private bits: ArrayBuffer | null = null;
  private expecting: ReadonlySet<string> = new Set(["pair", "auth"]);
  private readonly store: PairingStore;

  constructor(store: PairingStore) {
    this.store = store;
  }

  hello(): Handshake {
    return { hs: "hello", nonce: this.nonce };
  }

  async onMessage(message: Handshake): Promise<Step> {
    const expected = this.expecting;
    this.expecting = new Set();
    if (!expected.has(message.hs)) {
      return { fail: `unexpected handshake message ${message.hs}` };
    }
    if (message.hs === "pair") {
      return this.pair(message);
    }
    if (!isHex256(message.nonce)) {
      return { fail: "the extension sent a malformed nonce" };
    }
    const key = await this.keyFor(message.nonce, message.proof);
    if (!key) {
      return {
        fail: this.bits ? "wrong pairing code" : "the extension is not paired with this bridge",
      };
    }
    return {
      send: { hs: "ok", proof: await proof(key, "bridge", this.nonce, message.nonce) },
      trusted: true,
    };
  }

  private async pair(message: Handshake): Promise<Step> {
    if (!this.store.hasPending() || !message.pub) {
      return { fail: "no pairing code is waiting; run `browse pair` first" };
    }
    const pair = await newKeyPair();
    this.bits = await sharedBits(pair, message.pub).catch(() => null);
    if (!this.bits) {
      return { fail: "the extension sent an unusable public key" };
    }
    this.expecting = new Set(["auth"]);
    return { send: { hs: "pairPub", pub: await publicJwk(pair) } };
  }

  private async keyFor(extensionNonce: string, extensionProof: unknown): Promise<string | null> {
    if (this.bits) {
      return this.store.claim(this.bits, this.nonce, extensionNonce, extensionProof);
    }
    const key = this.store.key();
    return key &&
      sameText(extensionProof, await proof(key, "extension", this.nonce, extensionNonce))
      ? key
      : null;
  }
}
