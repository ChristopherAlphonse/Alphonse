import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ExtensionHandshake,
  formatCode,
  type Handshake,
  newCode,
  newKeyPair,
  normalizeCode,
  publicJwk,
} from "../../extension/pairing.js";
import { parseHandshake } from "../bridge/bridge.ts";
import { PAIRING_CODE_TTL_MS, PAIRING_FAILURES_MAX } from "../shared/config.ts";
import { BridgeHandshake, PairingStore } from "../bridge/pairing.ts";

type Outcome =
  | { status: "trusted"; newKey: string | undefined }
  | { status: "extension refused"; fail: string }
  | { status: "bridge refused"; fail: string };

type Tamper = { toBridge?: (message: Handshake) => Handshake };

const NONCE = "5a".repeat(32);
const SOME_KEY = "cd".repeat(32);
const SOME_CODE = "AB0CDEFGHJK1";

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function keyFile(): string {
  const directory = mkdtempSync(join(tmpdir(), "browse-pair-"));
  directories.push(directory);
  return join(directory, "browser.key");
}

async function connect(
  ext: ExtensionHandshake,
  bridge: BridgeHandshake,
  { toBridge = (message) => message }: Tamper = {},
): Promise<Outcome> {
  let toExt: Handshake | undefined = bridge.hello();
  while (toExt) {
    const step = await ext.onMessage(toExt);
    if (step.fail) {
      return { status: "extension refused", fail: step.fail };
    }
    if (step.trusted) {
      return { status: "trusted", newKey: step.newKey };
    }
    if (!step.send) {
      throw new Error("the extension stalled");
    }
    const reply = await bridge.onMessage(toBridge(step.send));
    if (reply.fail) {
      return { status: "bridge refused", fail: reply.fail };
    }
    toExt = reply.send;
  }
  throw new Error("the bridge stalled");
}

async function pairedStore(): Promise<{ store: PairingStore; key: string }> {
  const store = new PairingStore(keyFile());
  const outcome = await connect(
    new ExtensionHandshake({ code: store.mint() }),
    new BridgeHandshake(store),
  );
  if (outcome.status !== "trusted" || !outcome.newKey) {
    throw new Error(`pairing failed: ${JSON.stringify(outcome)}`);
  }
  return { store, key: outcome.newKey };
}

describe("pairing with a code", () => {
  test("the right code pairs both sides and is used up", async () => {
    const store = new PairingStore(keyFile());
    const outcome = await connect(
      new ExtensionHandshake({ code: store.mint() }),
      new BridgeHandshake(store),
    );
    expect(outcome).toEqual({ status: "trusted", newKey: store.key() ?? "missing" });
    expect(store.hasPending()).toBe(false);
  });

  test("a wrong code is refused and stores no key", async () => {
    const store = new PairingStore(keyFile());
    store.mint();
    const outcome = await connect(
      new ExtensionHandshake({ code: "000000000000" }),
      new BridgeHandshake(store),
    );
    expect(outcome).toEqual({ status: "bridge refused", fail: "wrong pairing code" });
    expect(store.key()).toBeNull();
  });

  test("an expired code is refused", async () => {
    let now = 0;
    const store = new PairingStore(keyFile(), () => now);
    const code = store.mint();
    now = PAIRING_CODE_TTL_MS + 1;
    const outcome = await connect(new ExtensionHandshake({ code }), new BridgeHandshake(store));
    expect(outcome).toMatchObject({ status: "bridge refused" });
    expect(outcome.status !== "trusted" && outcome.fail).toContain("no pairing code is waiting");
  });

  test(`${PAIRING_FAILURES_MAX} wrong codes from any connections void the real one`, async () => {
    const store = new PairingStore(keyFile());
    const code = store.mint();
    for (let tries = 0; tries < PAIRING_FAILURES_MAX; tries++) {
      await connect(new ExtensionHandshake({ code: "000000000000" }), new BridgeHandshake(store));
    }
    expect(store.hasPending()).toBe(false);
    const outcome = await connect(new ExtensionHandshake({ code }), new BridgeHandshake(store));
    expect(outcome.status !== "trusted" && outcome.fail).toContain("no pairing code is waiting");
  });

  test("the extension's code is spent once it has signed with it, whatever the bridge does next", async () => {
    const ext = new ExtensionHandshake({ code: SOME_CODE });
    const pair = await ext.onMessage({ hs: "hello", nonce: NONCE });
    expect(pair.send?.hs).toBe("pair");
    expect(ext.codeSpent).toBe(false);
    const squatterStore = new PairingStore(keyFile());
    squatterStore.mint();
    const pairPub = await new BridgeHandshake(squatterStore).onMessage(pair.send ?? { hs: "" });
    const auth = await ext.onMessage(pairPub.send ?? { hs: "" });
    expect(auth.send?.hs).toBe("auth");
    expect(ext.codeSpent).toBe(true);
  });
});

describe("reconnecting with the stored key", () => {
  test("the stored key reconnects without a code and stores nothing new", async () => {
    const { store, key } = await pairedStore();
    const outcome = await connect(new ExtensionHandshake({ key }), new BridgeHandshake(store));
    expect(outcome).toEqual({ status: "trusted", newKey: undefined });
  });

  test("a bridge with another key refuses the extension", async () => {
    const { key } = await pairedStore();
    const { store: other } = await pairedStore();
    const outcome = await connect(new ExtensionHandshake({ key }), new BridgeHandshake(other));
    expect(outcome).toEqual({
      status: "bridge refused",
      fail: "the extension is not paired with this bridge",
    });
  });

  test("revoking deletes the key file, and the old key no longer connects", async () => {
    const { store, key } = await pairedStore();
    store.revoke();
    expect(store.key()).toBeNull();
    const outcome = await connect(new ExtensionHandshake({ key }), new BridgeHandshake(store));
    expect(outcome.status).toBe("bridge refused");
  });

  test("an unpaired extension does not connect", async () => {
    const step = await new ExtensionHandshake({}).onMessage({ hs: "hello", nonce: NONCE });
    expect(step.fail).toContain("not paired");
  });
});

describe("a hostile bridge", () => {
  test("one that cannot prove the key is never obeyed", async () => {
    const ext = new ExtensionHandshake({ key: SOME_KEY });
    const auth = await ext.onMessage({ hs: "hello", nonce: NONCE });
    expect(auth.send?.hs).toBe("auth");
    const step = await ext.onMessage({ hs: "ok", proof: "ab".repeat(32) });
    expect(step.trusted).toBeUndefined();
    expect(step.fail).toContain("could not prove");
  });

  test("echoing the extension's own proof back is not a bridge proof", async () => {
    const ext = new ExtensionHandshake({ key: SOME_KEY });
    const auth = await ext.onMessage({ hs: "hello", nonce: NONCE });
    const step = await ext.onMessage({ hs: "ok", proof: auth.send?.proof });
    expect(step.fail).toContain("could not prove");
  });

  for (const [what, nonce] of [
    ["no", undefined],
    ["an empty", ""],
    ["a short", "ab"],
    ["a non-hex", "zz".repeat(32)],
    ["an uppercase", "AB".repeat(32)],
    ["a too long", "ab".repeat(33)],
  ] as const) {
    test(`${what} nonce is refused before anything is signed`, async () => {
      for (const options of [{ key: SOME_KEY }, { code: SOME_CODE }]) {
        const step = await new ExtensionHandshake(options).onMessage({ hs: "hello", nonce });
        expect(step.fail).toContain("malformed nonce");
        expect(step.send).toBeUndefined();
      }
    });
  }

  for (const [what, pub] of [
    ["no", undefined],
    ["another curve's", { kty: "EC", crv: "P-384", x: "AAAA", y: "AAAA" }],
    ["an off-curve", { kty: "EC", crv: "P-256", x: "A".repeat(43), y: "A".repeat(43) }],
    ["a non-EC", { kty: "RSA" }],
  ] as const) {
    test(`${what} public key is refused and the code stays unspent`, async () => {
      const ext = new ExtensionHandshake({ code: SOME_CODE });
      await ext.onMessage({ hs: "hello", nonce: NONCE });
      const step = await ext.onMessage({ hs: "pairPub", pub });
      expect(step.fail).toContain("unusable public key");
      expect(ext.codeSpent).toBe(false);
    });
  }

  test("a public key swapped in transit trusts nobody", async () => {
    const store = new PairingStore(keyFile());
    const code = store.mint();
    const attacker = await publicJwk(await newKeyPair());
    const outcome = await connect(new ExtensionHandshake({ code }), new BridgeHandshake(store), {
      toBridge: (message) => (message.hs === "pair" ? { ...message, pub: attacker } : message),
    });
    expect(outcome).toEqual({ status: "bridge refused", fail: "wrong pairing code" });
    expect(store.key()).toBeNull();
  });
});

describe("a hostile extension", () => {
  test("a malformed nonce is refused", async () => {
    const { store } = await pairedStore();
    for (const nonce of [undefined, "", "squatter", "AB".repeat(32)]) {
      const step = await new BridgeHandshake(store).onMessage({ hs: "auth", nonce, proof: "p" });
      expect(step.fail).toBe("the extension sent a malformed nonce");
    }
  });

  test("an unusable public key is refused", async () => {
    const store = new PairingStore(keyFile());
    store.mint();
    const step = await new BridgeHandshake(store).onMessage({
      hs: "pair",
      pub: { kty: "EC", crv: "P-256", x: "A".repeat(43), y: "A".repeat(43) },
    });
    expect(step.fail).toBe("the extension sent an unusable public key");
  });

  test("pairing with no code waiting is refused", async () => {
    const step = await new BridgeHandshake(new PairingStore(keyFile())).onMessage({
      hs: "pair",
      pub: await publicJwk(await newKeyPair()),
    });
    expect(step.fail).toContain("no pairing code is waiting");
  });
});

describe("message order", () => {
  const unexpected = (hs: string) => `unexpected handshake message ${hs}`;

  test("the extension takes each message once, in order", async () => {
    const replayedHello = new ExtensionHandshake({ code: SOME_CODE });
    await replayedHello.onMessage({ hs: "hello", nonce: NONCE });
    expect((await replayedHello.onMessage({ hs: "hello", nonce: NONCE })).fail).toBe(
      unexpected("hello"),
    );

    const early = new ExtensionHandshake({ key: SOME_KEY });
    expect((await early.onMessage({ hs: "ok", proof: "p" })).fail).toBe(unexpected("ok"));

    const pairPubToKeyed = new ExtensionHandshake({ key: SOME_KEY });
    await pairPubToKeyed.onMessage({ hs: "hello", nonce: NONCE });
    expect((await pairPubToKeyed.onMessage({ hs: "pairPub" })).fail).toBe(unexpected("pairPub"));
  });

  test("the extension takes nothing after it fails or trusts", async () => {
    const failed = new ExtensionHandshake({ key: SOME_KEY });
    await failed.onMessage({ hs: "hello", nonce: NONCE });
    await failed.onMessage({ hs: "ok", proof: "wrong" });
    expect((await failed.onMessage({ hs: "ok", proof: "wrong" })).fail).toBe(unexpected("ok"));

    const { store, key } = await pairedStore();
    const trusted = new ExtensionHandshake({ key });
    expect(await connect(trusted, new BridgeHandshake(store))).toMatchObject({
      status: "trusted",
    });
    expect((await trusted.onMessage({ hs: "hello", nonce: NONCE })).fail).toBe(unexpected("hello"));
  });

  test("the bridge takes each message once, in order", async () => {
    const store = new PairingStore(keyFile());
    store.mint();
    const pub = await publicJwk(await newKeyPair());

    const pairTwice = new BridgeHandshake(store);
    expect((await pairTwice.onMessage({ hs: "pair", pub })).send?.hs).toBe("pairPub");
    expect((await pairTwice.onMessage({ hs: "pair", pub })).fail).toBe(unexpected("pair"));

    const unknown = new BridgeHandshake(store);
    expect((await unknown.onMessage({ hs: "ok", proof: "p" })).fail).toBe(unexpected("ok"));
  });

  test("the bridge takes nothing after it fails or trusts", async () => {
    const { store, key } = await pairedStore();

    const failed = new BridgeHandshake(store);
    await failed.onMessage({ hs: "auth", nonce: NONCE, proof: "wrong" });
    expect((await failed.onMessage({ hs: "auth", nonce: NONCE, proof: "p" })).fail).toBe(
      unexpected("auth"),
    );

    const trusted = new BridgeHandshake(store);
    expect(await connect(new ExtensionHandshake({ key }), trusted)).toMatchObject({
      status: "trusted",
    });
    expect((await trusted.onMessage({ hs: "auth", nonce: NONCE, proof: "p" })).fail).toBe(
      unexpected("auth"),
    );
  });
});

describe("key storage", () => {
  for (const [what, content] of [
    ["an empty", ""],
    ["a truncated", "ab".repeat(16)],
    ["a non-hex", "zz".repeat(32)],
    ["an uppercase", "AB".repeat(32)],
  ] as const) {
    test(`${what} key file counts as unpaired`, async () => {
      const file = keyFile();
      writeFileSync(file, content);
      const store = new PairingStore(file);
      expect(store.key()).toBeNull();
      const step = await new BridgeHandshake(store).onMessage({
        hs: "auth",
        nonce: NONCE,
        proof: "p",
      });
      expect(step.fail).toBe("the extension is not paired with this bridge");
    });
  }

  test("a missing key file counts as unpaired", () => {
    expect(new PairingStore(keyFile()).key()).toBeNull();
  });

  test("the extension ignores a stored key that is not one", async () => {
    const step = await new ExtensionHandshake({ key: "not a key" }).onMessage({
      hs: "hello",
      nonce: NONCE,
    });
    expect(step.fail).toContain("not paired");
  });

  test("the paired key is written as 64 hex characters", async () => {
    const file = keyFile();
    const store = new PairingStore(file);
    await connect(new ExtensionHandshake({ code: store.mint() }), new BridgeHandshake(store));
    expect(readFileSync(file, "utf8")).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("pairing codes", () => {
  test("new codes are already in normal form", () => {
    for (let draw = 0; draw < 100; draw++) {
      const code = newCode();
      expect(normalizeCode(code)).toBe(code);
    }
  });

  test("codes survive retyping: case, dashes and look-alike letters", () => {
    expect(normalizeCode("ab0c-defg-hjk1")).toBe("AB0CDEFGHJK1");
    expect(normalizeCode("abOc defg hjkL")).toBe("AB0CDEFGHJK1");
    expect(normalizeCode("too-short")).toBeNull();
    expect(normalizeCode("ABCD-EFGH-JKLU")).toBeNull();
    expect(formatCode("AB0CDEFGHJK1")).toBe("AB0C-DEFG-HJK1");
  });
});

describe("handshake parsing", () => {
  test("handshake messages keep only string fields", () => {
    expect(parseHandshake("not json")).toEqual({
      hs: "",
      nonce: undefined,
      proof: undefined,
      pub: undefined,
    });
    expect(parseHandshake(JSON.stringify({ hs: "auth", nonce: 5, proof: "p" }))).toMatchObject({
      hs: "auth",
      nonce: undefined,
      proof: "p",
    });
  });
});
