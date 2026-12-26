import pkg from "../../package.json";

/**
 * Returns why `version` cannot run this repository, or null when it satisfies `range`.
 *
 * @example bunVersionProblem("1.3.14", ">=1.4.5")
 */
export function bunVersionProblem(version: string, range: string) {
  return Bun.semver.satisfies(version, range)
    ? null
    : `Bun ${version} is too old or unsupported: package.json requires ${range}. Run \`bun upgrade\`.`;
}

if (import.meta.main) {
  const problem = bunVersionProblem(Bun.version, pkg.engines.bun);
  if (problem) {
    console.error(problem);
    process.exit(1);
  }
}
