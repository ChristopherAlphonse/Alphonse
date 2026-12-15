import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ExtensionHandshake,
  formatCode,
  type Handshake,
  normalizeCode,
} from "../../extension/pairing.js";
import { parseHandshake } from "../bridge/bridge.ts";
import { PAIRING_CODE_TTL_MS, PAIRING_FAILURES_MAX } from "../shared/config.ts";
import { BridgeHandshake, PairingStore } from "../bridge/pairing.ts";

type Outcome = {
  bridgeTrusted: boolean;
  extTrusted?: boolean;
  newKey?: string | undefined;
  extFail?: string;
  bridgeFail?: string;
};

const keyFile = () => join(mkdtempSync(join(tmpdir(), "browse-pair-")), "browser.key");

async function connect(ext: ExtensionHandshake, bridge: BridgeHandshake): Promise<Outcome> {
  let toExt: Handshake | undefined = bridge.hello();
  let bridgeTrusted = false;
  while (toExt) {
    const step = await ext.onMessage(toExt);
    if (step.fail) {
      return { bridgeTrusted, extFail: step.fail };
    }
    if (step.trusted) {
      return { bridgeTrusted, extTrusted: true, newKey: step.newKey };
    }
    if (!step.send) {
      throw new Error("the extension stalled");
    }
    const reply = await bridge.onMessage(step.send);
    if (reply.fail) {
      return { bridgeTrusted, bridgeFail: reply.fail };
    }
    bridgeTrusted = reply.trusted === true;
    toExt = reply.send;
  }
  throw new Error("the bridge stalled");
}

test("the right code pairs both sides, and the stored key reconnects without it", async () => {
  const store = new PairingStore(keyFile());
  const code = store.mint();
  const first = await connect(new ExtensionHandshake({ code }), new BridgeHandshake(store));
  expect(first).toMatchObject({ bridgeTrusted: true, extTrusted: true });
  expect(first.newKey).toBe(store.key() ?? "missing");
  expect(store.hasPending()).toBe(false);

  const again = await connect(
    new ExtensionHandshake({ key: first.newKey ?? null }),
    new BridgeHandshake(store),
  );
  expect(again).toMatchObject({ bridgeTrusted: true, extTrusted: true });
  expect(again.newKey).toBeUndefined();
});

test("a wrong code is refused and stores no key", async () => {
  const store = new PairingStore(keyFile());
  store.mint();
  const outcome = await connect(
    new ExtensionHandshake({ code: "000000000000" }),
    new BridgeHandshake(store),
  );
  expect(outcome).toEqual({ bridgeTrusted: false, bridgeFail: "wrong pairing code" });
  expect(store.key()).toBeNull();
});

test(`${PAIRING_FAILURES_MAX} wrong codes void the real one`, async () => {
  const store = new PairingStore(keyFile());
  const code = store.mint();
  for (let tries = 0; tries < PAIRING_FAILURES_MAX; tries++) {
    await connect(new ExtensionHandshake({ code: "000000000000" }), new BridgeHandshake(store));
  }
  const outcome = await connect(new ExtensionHandshake({ code }), new BridgeHandshake(store));
  expect(outcome.bridgeFail).toContain("no pairing code is waiting");
});

test("an expired code is refused", async () => {
  let now = 0;
  const store = new PairingStore(keyFile(), () => now);
  const code = store.mint();
  now = PAIRING_CODE_TTL_MS + 1;
  const outcome = await connect(new ExtensionHandshake({ code }), new BridgeHandshake(store));
  expect(outcome.bridgeFail).toContain("no pairing code is waiting");
});

test("a bridge with another key refuses the extension", async () => {
  const paired = new PairingStore(keyFile());
  const { newKey } = await connect(
    new ExtensionHandshake({ code: paired.mint() }),
    new BridgeHandshake(paired),
  );
  const other = new PairingStore(keyFile());
  await connect(new ExtensionHandshake({ code: other.mint() }), new BridgeHandshake(other));
  const outcome = await connect(
    new ExtensionHandshake({ key: newKey ?? null }),
    new BridgeHandshake(other),
  );
  expect(outcome.bridgeFail).toBe("the extension is not paired with this bridge");
});

test("the extension obeys nothing from a squatter that cannot prove the key", async () => {
  const store = new PairingStore(keyFile());
  const { newKey } = await connect(
    new ExtensionHandshake({ code: store.mint() }),
    new BridgeHandshake(store),
  );
  const ext = new ExtensionHandshake({ key: newKey ?? null });
  const auth = await ext.onMessage({ hs: "hello", nonce: "squatter" });
  expect(auth.send?.hs).toBe("auth");
  const step = await ext.onMessage({ hs: "ok", proof: "ab".repeat(32) });
  expect(step.trusted).toBeUndefined();
  expect(step.fail).toContain("could not prove");
});

test("an unpaired extension does not connect", async () => {
  const step = await new ExtensionHandshake({}).onMessage({ hs: "hello", nonce: "n" });
  expect(step.fail).toContain("not paired");
});

test("revoking deletes the key file", async () => {
  const file = keyFile();
  const store = new PairingStore(file);
  await connect(new ExtensionHandshake({ code: store.mint() }), new BridgeHandshake(store));
  expect(readFileSync(file, "utf8")).toHaveLength(64);
  store.revoke();
  expect(store.key()).toBeNull();
});

test("codes survive retyping: case, dashes and look-alike letters", () => {
  expect(normalizeCode("ab0c-defg-hjk1")).toBe("AB0CDEFGHJK1");
  expect(normalizeCode("abOc defg hjkL")).toBe("AB0CDEFGHJK1");
  expect(normalizeCode("too-short")).toBeNull();
  expect(normalizeCode("ABCD-EFGH-JKLU")).toBeNull();
  expect(formatCode("AB0CDEFGHJK1")).toBe("AB0C-DEFG-HJK1");
});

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

test("the code is spent once the extension has signed with it, whatever the bridge does next", async () => {
  const ext = new ExtensionHandshake({ code: "AB0CDEFGHJK1" });
  const pair = await ext.onMessage({ hs: "hello", nonce: "squatter" });
  expect(pair.send?.hs).toBe("pair");
  expect(ext.codeSpent).toBe(false);
  const squatterStore = new PairingStore(keyFile());
  squatterStore.mint();
  const squatter = new BridgeHandshake(squatterStore);
  const pairPub = await squatter.onMessage(pair.send ?? { hs: "" });
  const auth = await ext.onMessage(pairPub.send ?? { hs: "" });
  expect(auth.send?.hs).toBe("auth");
  expect(ext.codeSpent).toBe(true);
});

test("each handshake message is accepted once and only in order", async () => {
  const replayedHello = new ExtensionHandshake({ code: "AB0CDEFGHJK1" });
  await replayedHello.onMessage({ hs: "hello", nonce: "n" });
  expect((await replayedHello.onMessage({ hs: "hello", nonce: "n" })).fail).toContain(
    "unexpected handshake message hello",
  );

  const earlyOk = new ExtensionHandshake({ key: "ab".repeat(32) });
  expect((await earlyOk.onMessage({ hs: "ok", proof: "p" })).fail).toContain(
    "unexpected handshake message ok",
  );

  const afterFailure = new ExtensionHandshake({ key: "ab".repeat(32) });
  await afterFailure.onMessage({ hs: "hello", nonce: "n" });
  await afterFailure.onMessage({ hs: "ok", proof: "wrong" });
  expect((await afterFailure.onMessage({ hs: "ok", proof: "wrong" })).fail).toContain(
    "unexpected handshake message ok",
  );
});
