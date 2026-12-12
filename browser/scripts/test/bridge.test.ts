import { expect, test } from "bun:test";
import { Relay } from "../bridge/bridge.ts";

const fakeSocket = () => {
  const sent: string[] = [];
  return { sent, send: (message: string) => void sent.push(message) };
};

test("an answer resolves the call with the matching id", async () => {
  const relay = new Relay();
  const socket = fakeSocket();
  relay.attach(socket);
  const call = relay.call({ op: "tabs" });
  relay.settle({ id: 1, result: "done" });
  expect(await call).toBe("done");
});

test("a late close of a replaced socket keeps the new connection", () => {
  const relay = new Relay();
  const old = fakeSocket();
  relay.attach(old);
  relay.attach(fakeSocket());
  relay.detach(old);
  expect(relay.connected).toBe(true);
});

test("losing the extension fails pending calls at once", async () => {
  const relay = new Relay();
  const socket = fakeSocket();
  relay.attach(socket);
  const call = relay.call({ op: "tabs" });
  relay.detach(socket);
  expect(relay.connected).toBe(false);
  const failure = await call.then(
    () => null,
    (error: unknown) => error,
  );
  expect(String(failure)).toContain("extension disconnected");
});
