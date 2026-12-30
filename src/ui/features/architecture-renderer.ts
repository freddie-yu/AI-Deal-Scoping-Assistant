// Keep a named lazy boundary for the diagram renderer so it can be loaded
// independently of the workspace and its failure path can be exercised in E2E.
import mermaid from 'mermaid';

export async function renderArchitecture(id: string, source: string) {
  mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', flowchart: { useMaxWidth: true }, theme: 'neutral' });
  return mermaid.render(id, source);
}
