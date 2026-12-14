type ClosableEditor = { dirty: () => boolean; requestClose: () => void };

export function closeEditorTab(
  handle: ClosableEditor,
  bringToFrontToAskAboutUnsavedChanges: () => void,
): void {
  if (handle.dirty()) {
    bringToFrontToAskAboutUnsavedChanges();
  }
  handle.requestClose();
}

export const MIDDLE_BUTTON = 1;
