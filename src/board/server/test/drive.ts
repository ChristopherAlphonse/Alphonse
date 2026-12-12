import { cookieName, secrets } from "../security.ts";
import { handler } from "../handler.ts";

type Step = { method: string; path: string; body?: unknown };

const PORT = 8766;
secrets.session = "session-secret";
const call = handler({
  port: PORT,
  shutdown: () => {
    /* never stopped here */
  },
  stale: () => false,
  startBoard: () => Promise.resolve(null),
});
const headers = {
  host: `127.0.0.1:${PORT}`,
  cookie: `${cookieName(PORT)}=${secrets.session}`,
  "x-alphonse": "1",
};

const steps: Step[] = JSON.parse(await Bun.stdin.text());
const out = [];
for (const { method, path, body } of steps) {
  const init = body === undefined ? {} : { body: JSON.stringify(body) };
  const res = await call(
    new Request(`http://127.0.0.1:${PORT}${path}`, { method, headers, ...init }),
  );
  out.push({ status: res.status, base: res.headers.get("x-base"), text: await res.text() });
}
console.log(JSON.stringify(out));
