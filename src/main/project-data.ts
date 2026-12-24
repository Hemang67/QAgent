import fs from 'fs';
import path from 'path';

/**
 * Everything QAgent writes into a project folder: the config, the data folder
 * (test data, visual baselines, the fallback results cache, the pentest ledger)
 * and the results workbook. The project's own code and its git hooks are never
 * in this list. Deleting a project's data means deleting exactly these.
 */
export const DATA_PATHS = ['.qagent.json', '.qagent', 'qagent-results.xlsx'];

/**
 * Deletes QAgent's data files (DATA_PATHS) from a project folder, leaving the
 * project itself untouched. Returns '' on success, or a message naming what
 * could not be removed (e.g. the results workbook still open in Excel), so the
 * caller can show it. Missing files are not an error.
 */
export const deleteProjectData = (root: string): string => {
  const failed: string[] = [];
  for (const name of DATA_PATHS) {
    try {
      fs.rmSync(path.join(root, name), { recursive: true, force: true });
    } catch {
      failed.push(name);
    }
  }
  return failed.length
    ? `Could not delete ${failed.join(', ')}. Close them (the results workbook may be open in Excel) and remove the project again.`
    : '';
};
