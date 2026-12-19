/** One exact text replacement, verified by running the named test command. */
export interface Mutant {
  id: string;
  file: string;
  find: string;
  replace: string;
  test: string;
}

/** Applies one exact textual replacement, refusing missing, duplicate or no-op targets. */
export function applyMutant(source: string, mutant: Mutant): string {
  if (!mutant.find) {
    throw new Error(`mutant ${mutant.id}: find must not be empty`);
  }
  if (mutant.find === mutant.replace) {
    throw new Error(`mutant ${mutant.id}: replace must differ from find`);
  }
  const index = source.indexOf(mutant.find);
  const isSingleMatch =
    index >= 0 && source.indexOf(mutant.find, index + mutant.find.length) === -1;
  if (!isSingleMatch) {
    throw new Error(`mutant ${mutant.id}: find must occur exactly once in ${mutant.file}`);
  }
  return `${source.slice(0, index)}${mutant.replace}${source.slice(index + mutant.find.length)}`;
}
