import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

const FIRST_USER_ARG = 2;
const COULD_NOT_RUN = 125;
const BAD_USAGE = 2;
const [command = "", ...rest] = process.argv.slice(FIRST_USER_ARG);
const folder = process.env["FAKE_SBX_DIR"] ?? "";
const leak = process.env["FAKE_SBX_LEAK"] ?? "";
appendFileSync(join(folder, "calls.log"), `${JSON.stringify([command, ...rest])}\n`);
if (process.env["SSH_AUTH_SOCK"]) {
  appendFileSync(join(folder, "calls.log"), "ssh agent forwarded\n");
}

type Flags = Record<string, "value" | "switch">;

const DOCUMENTED: Record<string, Flags> = {
  ls: { "--quiet": "switch" },
  rm: { "--force": "switch" },
  stop: {},
  create: {
    "--name": "value",
    "--skills": "value",
    "--no-progress": "switch",
    "--no-input": "switch",
  },
  policy: { "--sandbox": "value", "--resource": "value", "--force": "switch" },
  exec: {
    "--interactive": "switch",
    "--no-progress": "switch",
    "--user": "value",
    "--workdir": "value",
    "--env": "value",
  },
};

function fail(message: string, code: number): never {
  console.error(`fake sbx: ${message}`);
  process.exit(code);
}

function parse(known: Flags): { flags: Record<string, string[]>; words: string[] } {
  const flags: Record<string, string[]> = {};
  const args = [...rest];
  const words: string[] = [];
  while (args.length) {
    const arg = args.shift() ?? "";
    if (!arg.startsWith("-")) {
      words.push(arg);
      if (command === "exec") {
        words.push(...args.splice(0));
      }
      continue;
    }
    const kind = known[arg] ?? fail(`${command} has no flag ${arg}`, BAD_USAGE);
    (flags[arg] ??= []).push(kind === "value" ? (args.shift() ?? "") : "");
  }
  return { flags, words };
}

const { flags, words } = parse(DOCUMENTED[command] ?? fail(`no command ${command}`, BAD_USAGE));
const recordOf = (name: string): string => join(folder, `${name}.json`);
const [target = ""] = words;

function runInside(name: string, argv: string[]): number {
  if (!existsSync(recordOf(name))) {
    fail(`no sandbox ${name}`, COULD_NOT_RUN);
  }
  const paths: string[] = JSON.parse(readFileSync(recordOf(name), "utf8"));
  const mounts = paths
    .map((path) => ({ path: path.replace(/:ro$/, ""), isReadOnly: path.endsWith(":ro") }))
    .sort((left, right) => left.path.split("/").length - right.path.split("/").length);
  const home = process.env["HOME"] ?? "";
  const binds = mounts.flatMap(({ path, isReadOnly }) => [
    isReadOnly && leak !== "writes" ? "--ro-bind" : "--bind",
    path,
    path,
  ]);
  const env = (flags["--env"] ?? []).flatMap((pair) => {
    const at = pair.indexOf("=");
    return ["--setenv", pair.slice(0, at), pair.slice(at + 1)];
  });
  const inside = Bun.spawnSync(
    [
      "bwrap",
      "--unshare-user",
      "--unshare-net",
      "--unshare-pid",
      "--die-with-parent",
      "--clearenv",
      "--ro-bind",
      "/usr",
      "/usr",
      "--symlink",
      "usr/bin",
      "/bin",
      "--symlink",
      "usr/lib",
      "/lib",
      "--symlink",
      "usr/lib64",
      "/lib64",
      "--dev",
      "/dev",
      "--proc",
      "/proc",
      "--tmpfs",
      "/tmp",
      "--tmpfs",
      "/etc",
      "--dir",
      "/home/agent",
      "--ro-bind",
      dirname(process.execPath),
      "/opt/bun",
      ...(leak === "home" ? ["--ro-bind", home, home] : []),
      ...(existsSync(join(folder, "bin")) ? ["--ro-bind", join(folder, "bin"), "/opt/agents"] : []),
      ...binds,
      "--setenv",
      "HOME",
      "/home/agent",
      "--setenv",
      "PATH",
      "/opt/agents:/opt/bun:/usr/local/bin:/usr/bin:/bin",
      ...env,
      "--chdir",
      flags["--workdir"]?.[0] ?? "/",
      ...argv,
    ],
    { stdio: ["inherit", "inherit", "inherit"] },
  );
  return inside.exitCode ?? 1;
}

if (command === "ls") {
  const names = readdirSync(folder).filter((name) => name.endsWith(".json"));
  console.log(names.map((name) => name.replace(/\.json$/, "")).join("\n"));
} else if (command === "create") {
  const [, primary = "", ...others] = words;
  const missing = [primary, ...others].find((path) => !existsSync(path.replace(/:ro$/, "")));
  if (!primary || primary.endsWith(":ro") || missing) {
    fail(`bad workspace ${missing ?? primary}`, 1);
  }
  mkdirSync(folder, { recursive: true });
  writeFileSync(recordOf(flags["--name"]?.[0] ?? ""), JSON.stringify([primary, ...others]));
} else if (command === "rm") {
  rmSync(recordOf(target));
} else if (command === "exec") {
  const [name = "", ...argv] = words;
  process.exit(runInside(name, argv));
}
