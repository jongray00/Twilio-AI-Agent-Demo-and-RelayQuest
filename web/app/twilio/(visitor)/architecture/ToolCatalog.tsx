"use client";

// Every tool Ava can call, grouped, with its inputs, what it runs in the backend, and a real example input and
// output. The data is generated from the backend (python -m app.twilio.tool_catalog), which runs each tool once
// on a throwaway database through the website visitor's call path, so nothing here is hand-written.

import { useState } from "react";
import catalog from "./tools.generated.json";

type Input = { name: string; type: string; required: boolean; enum?: string[]; description?: string };
type Tool = {
  name: string; group: string; description: string; channels: string[]; calls: string; writes: boolean;
  inputs: Input[]; example: { input: unknown; output: unknown };
};
const TOOLS = catalog.tools as Tool[];

export function ToolCatalog() {
  const [group, setGroup] = useState<string>("All");
  const groups = ["All", ...catalog.groups];
  const shown = group === "All" ? TOOLS : TOOLS.filter((t) => t.group === group);
  return (
    <section className="cl-tc" aria-labelledby="tc-title">
      <div className="cl-tc-head">
        <h3 id="tc-title" className="cl-tc-title">Every tool Ava can call</h3>
        <p className="cl-tc-lede">
          {TOOLS.length} tools, sent to Claude with every request. Claude picks which to call and with what; the backend runs
          them. A turn can take up to {catalog.max_rounds} rounds. The examples are real: each tool ran once on a throwaway
          copy of the synthetic records.
        </p>
      </div>
      <div className="cl-tc-filter" role="group" aria-label="Show tools in">
        {groups.map((g) => (
          <button key={g} type="button" aria-pressed={group === g} className="cl-tc-chip" onClick={() => setGroup(g)}>
            {g}
            <span className="cl-tc-count">{g === "All" ? TOOLS.length : TOOLS.filter((t) => t.group === g).length}</span>
          </button>
        ))}
      </div>
      <ol className="cl-tc-list">
        {shown.map((t) => (
          <li key={t.name} className="cl-tc-card" id={`tool-${t.name}`}>
            <div className="cl-tc-card-head">
              <code className="cl-tc-name">{t.name}</code>
              <span className="cl-tc-tag">{t.group}</span>
              {t.channels.length === 1 ? <span className="cl-tc-tag">calls only</span> : <span className="cl-tc-tag">chat and calls</span>}
              {t.writes ? <span className="cl-tc-tag cl-tc-tag-w" title="Idempotent on the message or call SID plus the tool call id">writes, safe to retry</span> : <span className="cl-tc-tag">reads</span>}
            </div>
            <p className="cl-tc-desc">{t.description}</p>
            <p className="cl-tc-runs">
              <span>Runs</span> <code>{t.calls}</code>
            </p>
            <div className="cl-tc-body">
              <div className="cl-tc-inputs">
                <h4 className="cl-tc-k">Inputs</h4>
                {t.inputs.length ? (
                  <table className="cl-tc-table">
                    <tbody>
                      {t.inputs.map((i) => (
                        <tr key={i.name}>
                          <th scope="row"><code>{i.name}</code></th>
                          <td className="cl-tc-type">
                            {i.enum ? i.enum.map((e) => `"${e}"`).join(" | ") : i.type}
                            {i.required ? null : <span className="cl-tc-opt"> optional</span>}
                          </td>
                          <td className="cl-tc-idesc">{i.description ?? ""}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p className="cl-tc-none">None. The backend knows the signed-in patient.</p>
                )}
              </div>
              <div className="cl-tc-ex">
                <h4 className="cl-tc-k">Example input</h4>
                <pre className="cl-tc-json">{JSON.stringify(t.example.input, null, 2)}</pre>
                <h4 className="cl-tc-k">Output</h4>
                <pre className="cl-tc-json cl-tc-json-out">{JSON.stringify(t.example.output, null, 2)}</pre>
              </div>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
