import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { deleteProjectData } from '../src/main/project-data';

const made: string[] = [];
afterEach(() => made.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

const project = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qagent-del-'));
  made.push(root);
  return root;
};

describe('deleteProjectData', () => {
  it('deletes the QAgent config, data folder and results, and nothing else', () => {
    const root = project();
    // QAgent's own artifacts
    fs.writeFileSync(path.join(root, '.qagent.json'), '{}');
    fs.writeFileSync(path.join(root, 'qagent-results.xlsx'), 'xlsx');
    fs.mkdirSync(path.join(root, '.qagent', 'baselines'), { recursive: true });
    fs.writeFileSync(path.join(root, '.qagent', 'test-data.local.json'), '{}');
    fs.writeFileSync(path.join(root, '.qagent', 'baselines', 'home.png'), 'png');
    // the user's own code and git — must survive
    fs.writeFileSync(path.join(root, 'package.json'), '{"name":"app"}');
    fs.mkdirSync(path.join(root, 'src'));
    fs.writeFileSync(path.join(root, 'src', 'index.tsx'), 'export {}');
    fs.mkdirSync(path.join(root, '.git', 'hooks'), { recursive: true });
    fs.writeFileSync(path.join(root, '.git', 'hooks', 'pre-commit'), '# hook');

    const error = deleteProjectData(root);

    expect(error).toBe('');
    // QAgent data is gone
    expect(fs.existsSync(path.join(root, '.qagent.json'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'qagent-results.xlsx'))).toBe(false);
    expect(fs.existsSync(path.join(root, '.qagent'))).toBe(false);
    // the project itself is untouched
    expect(fs.existsSync(path.join(root, 'package.json'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'src', 'index.tsx'))).toBe(true);
    expect(fs.existsSync(path.join(root, '.git', 'hooks', 'pre-commit'))).toBe(true);
  });

  it('is a no-op with no error when there is nothing to delete', () => {
    const root = project();
    fs.writeFileSync(path.join(root, 'package.json'), '{}');
    expect(deleteProjectData(root)).toBe('');
    expect(fs.existsSync(path.join(root, 'package.json'))).toBe(true);
  });
});
