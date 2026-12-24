import { useEffect, useState } from 'react';
import type { RecentProject } from '../../shared/ipc';
import { api } from '../api';
import { Notice, PageHead } from '../components';

const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return new Date(t).toLocaleDateString();
};

export default function Projects({ onOpen, onPick, current, onRemoved }: { onOpen: (root: string) => void; onPick: () => void; current: string | null; onRemoved: (root: string) => void }) {
  const [projects, setProjects] = useState<RecentProject[] | null>(null);
  const [over, setOver] = useState(false);
  // The project awaiting the remove choice, and any error from deleting its files.
  const [confirm, setConfirm] = useState<RecentProject | null>(null);
  const [error, setError] = useState('');

  const load = () => api.listProjects().then(setProjects);
  useEffect(() => {
    load();
  }, [current]);

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setOver(false);
    const file = e.dataTransfer.files[0];
    if (file) onOpen(api.pathForFile(file));
  };

  const remove = async (root: string, deleteData: boolean) => {
    setConfirm(null);
    setError('');
    let err = '';
    if (deleteData) err = await api.deleteProjectData(root);
    else await api.removeProject(root);
    onRemoved(root);
    await load();
    if (err) setError(err);
  };

  return (
    <div className="page" onDragOver={(e) => (e.preventDefault(), setOver(true))} onDragLeave={() => setOver(false)} onDrop={onDrop}>
      <PageHead title="Projects" subtitle="Open a web project to find its pages and test them.">
        <button className="btn primary" onClick={onPick}>
          Open project…
        </button>
      </PageHead>

      {error && <Notice kind="error">{error}</Notice>}

      <div className={`drop ${over ? 'over' : ''}`} style={{ marginBottom: 20 }}>
        Drop a project folder here, or use <strong>Open project…</strong> (Ctrl+O)
      </div>

      {projects && projects.length > 0 && (
        <div className="card flush">
          {projects.map((p) => (
            <div className="list-item" key={p.root}>
              <div className="grow">
                <div style={{ fontWeight: 600 }}>
                  {p.name} {p.root === current && <span className="tag">open</span>}
                </div>
                <div className="muted small ellipsis" title={p.root}>
                  {p.framework} · {p.root}
                </div>
              </div>
              <span className="muted small">{ago(p.lastOpened)}</span>
              <button className="btn" onClick={() => onOpen(p.root)}>
                Open
              </button>
              <button className="btn link" title="Remove this project from QAgent" onClick={() => setConfirm(p)}>
                Remove
              </button>
            </div>
          ))}
        </div>
      )}
      {projects && projects.length === 0 && <div className="empty">No projects yet. Open a React, Next.js or any other web project to start.</div>}

      {confirm && (
        <div className="modal-back" role="dialog" aria-label={`Remove ${confirm.name}`}>
          <div className="card modal">
            <div className="label">Remove project</div>
            <h1 style={{ marginBottom: 12 }}>Remove {confirm.name}?</h1>
            <p className="muted" style={{ marginTop: 0 }}>
              <strong>Remove from list</strong> takes it out of QAgent and leaves every file in place.
            </p>
            <p className="muted">
              <strong>Remove &amp; delete QAgent files</strong> also deletes <code>.qagent.json</code>, the <code>.qagent/</code> folder (test data, visual baselines, cached results) and <code>qagent-results.xlsx</code> from the
              project folder. This can&rsquo;t be undone. Your own code and git hooks are not touched.
            </p>
            <div className="row" style={{ justifyContent: 'flex-end', marginTop: 16 }}>
              <button className="btn link" onClick={() => setConfirm(null)}>
                Cancel
              </button>
              <button className="btn" onClick={() => remove(confirm.root, false)}>
                Remove from list
              </button>
              <button className="btn danger" onClick={() => remove(confirm.root, true)}>
                Remove &amp; delete QAgent files
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
