const ACTION_FILES: Record<string, string> = { approve: "spec.md" };

export const editorActsOn = (actionPath: string, fileName: string): boolean =>
  ACTION_FILES[actionPath] === fileName;
