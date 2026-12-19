/** A deterministic source for seeded property tests, returning values in [0, 1). */
export type Random = () => number;

/** Controls how many generated cases `forAll` runs and which seed replays them. */
export interface PropertyOptions {
  cases?: number;
  seed?: number;
}

const DEFAULT_CASES = 100;
const DEFAULT_SEED = 0x5eed;
const UINT32_RANGE = 0x1_0000_0000;
const MULBERRY_INCREMENT = 0x6d2b79f5;
const SHIFT_15 = 15;
const SHIFT_7 = 7;
const SHIFT_14 = 14;
const MIX_61 = 61;
const FAILURE_VALUE_CHARS = 400;

/** Returns a deterministic pseudo-random number generator in [0, 1). */
export function randomOf(seed = DEFAULT_SEED): Random {
  let state = seed >>> 0;
  return () => {
    state = (state + MULBERRY_INCREMENT) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> SHIFT_15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> SHIFT_7), mixed | MIX_61);
    return ((mixed ^ (mixed >>> SHIFT_14)) >>> 0) / UINT32_RANGE;
  };
}

/** Returns a random integer in the inclusive range from `min` to `max`. */
export function integer(random: Random, min: number, max: number): number {
  if (max < min) {
    throw new Error(`empty integer range: ${min}..${max}`);
  }
  return min + Math.floor(random() * (max - min + 1));
}

/** Returns one item chosen uniformly from a non-empty list. */
export function pick<Item>(random: Random, items: readonly Item[]): Item {
  if (items.length === 0) {
    throw new Error("cannot pick from an empty list");
  }
  const item = items[Math.floor(random() * items.length)];
  if (item === undefined) {
    throw new Error("picked index is out of range");
  }
  return item;
}

function inspectValue(value: unknown): string {
  let text: string;
  try {
    const json: unknown = JSON.stringify(value);
    text = typeof json === "string" ? json : String(value);
  } catch {
    text = String(value);
  }
  return text.length > FAILURE_VALUE_CHARS ? `${text.slice(0, FAILURE_VALUE_CHARS)}...` : text;
}

/**
 * Runs a generated-input property check with a fixed seed, throwing with the seed and counterexample
 * when the check fails so the failure can be replayed exactly.
 */
export function forAll<Value>(
  name: string,
  generate: (random: Random) => Value,
  check: (value: Value) => void,
  options: PropertyOptions = {},
): void {
  const cases = options.cases ?? DEFAULT_CASES;
  const seed = options.seed ?? DEFAULT_SEED;
  const random = randomOf(seed);
  for (let index = 0; index < cases; index++) {
    const value = generate(random);
    try {
      check(value);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(
        `${name}: seed ${seed}, case ${index}: ${reason}; value ${inspectValue(value)}`,
        { cause: error },
      );
    }
  }
}
