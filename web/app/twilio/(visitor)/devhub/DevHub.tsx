"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import type { KeyboardEvent } from "react";
import Link from "next/link";
import { CopyButton } from "./CopyButton";
import { DocLinks } from "./DocLinks";
import { highlightPython } from "./highlight";
import { CLONE_CMD, DOCS, MEASURED_SETUP, NEEDS, PLANNED, READY_MOCK, RECIPES, RESTORE, SETUP_CMD, START_CMD, TROUBLE, WIZARD_MOCK } from "./data";
import { RECIPE_CODE } from "./recipes.generated";

const DOCKER_RAIL = [
  { id: "s-before", label: "Before you start" },
  { id: "s-clone", label: "1. Clone" },
  { id: "s-setup", label: "2. Run setup" },
  { id: "s-start", label: "3. Start" },
  { id: "s-call", label: "4. Call Ava" },
];

/** The URL hash is the state: #docker, #recipes, #recipe-3. Any other hash (a Docker step anchor) means Docker. */
function subscribe(cb: () => void) {
  window.addEventListener("hashchange", cb);
  return () => window.removeEventListener("hashchange", cb);
}
const getHash = () => window.location.hash;
const getServerHash = () => "";

function setHash(h: string) {
  window.history.replaceState(null, "", h);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

export function DevHub() {
  const hash = useSyncExternalStore(subscribe, getHash, getServerHash);
  const m = /^#recipe-([1-5])$/.exec(hash);
  const recipesMode = hash === "#recipes" || m !== null;
  const [last, setLast] = useState(0);
  const fromHash = m ? Number(m[1]) - 1 : last;
  if (fromHash !== last) setLast(fromHash);
  const idx = fromHash;
  const tiles = useRef<(HTMLButtonElement | null)[]>([]);

  const pick = (i: number, focus = false) => {
    setHash(`#recipe-${i + 1}`);
    if (focus) tiles.current[i]?.focus();
  };
  const onTileKey = (e: KeyboardEvent) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    pick((idx + step + RECIPES.length) % RECIPES.length, true);
  };
  const mode = (to: "docker" | "recipes") => {
    setHash(to === "docker" ? "#docker" : `#recipe-${idx + 1}`);
    window.scrollTo(0, 0);
  };

  const r = RECIPES[idx];
  const code = RECIPE_CODE.find((c) => c.id === r.id);
  const text = code ? code.lines.join("\n") : "";

  const next = (
    <aside className="dh-next" aria-label="What's next">
      <h3>What&apos;s next <span className="dh-planned">Planned</span></h3>
      <ul>
        {PLANNED.map((p) => (
          <li key={p}>
            {p.includes("Twilio CLI") ? (
              <>
                {p.split("Twilio CLI")[0]}
                <a href={DOCS.cli.url} target="_blank" rel="noopener">Twilio CLI</a>
                {p.split("Twilio CLI")[1]}
              </>
            ) : p}
          </li>
        ))}
      </ul>
    </aside>
  );

  return (
    <>
      <header className="dh-top">
        <Link href="/twilio" className="dh-back">&larr; Back</Link>
        <span className="dh-brand">Dev Hub</span>
        <div className="dh-sw" role="group" aria-label="Guide">
          <button type="button" className={recipesMode ? "" : "on"} aria-pressed={!recipesMode} onClick={() => mode("docker")}>Docker quickstart</button>
          <button type="button" className={recipesMode ? "on" : ""} aria-pressed={recipesMode} onClick={() => mode("recipes")}>Recipes</button>
        </div>
      </header>

      <div className={recipesMode ? "dh-wrap dh-wrap-r" : "dh-wrap"}>
        {recipesMode ? null : (
          <aside className="dh-rail">
            <nav aria-label="On this page">
              <h2>On this page</h2>
              <ul>
                {DOCKER_RAIL.map((n) => (
                  <li key={n.id}><a href={`#${n.id}`}>{n.label}</a></li>
                ))}
              </ul>
            </nav>
            {next}
          </aside>
        )}

        <main className="dh-main">
          <h1 className="dh-h1">Dev Hub</h1>
          <p className="dh-lede">
            From clone to your first call with Ava in under 10 minutes.
            {MEASURED_SETUP !== null ? <span className="dh-measured"> Measured: {MEASURED_SETUP} minutes.</span> : null}
          </p>

          {recipesMode ? (
            <div id="recipes">
              <p className="dh-intro">Five jobs, each shown with the real code that does it. Every snippet is copied from the repo source.</p>
              <div className="dh-tiles" role="group" aria-label="Recipes" onKeyDown={onTileKey}>
                {RECIPES.map((rc, i) => (
                  <button
                    key={rc.id}
                    type="button"
                    ref={(el) => { tiles.current[i] = el; }}
                    className={i === idx ? "dh-tile on" : "dh-tile"}
                    aria-pressed={i === idx}
                    onClick={() => pick(i)}
                  >
                    <span className="dh-tile-n">{i + 1}</span>
                    <span className="dh-tile-t">{rc.title}</span>
                    <span className="dh-tile-tag">{rc.tag}</span>
                    <span className="dh-tile-d">{rc.blurb}</span>
                    <span className="dh-tile-lang">py</span>
                  </button>
                ))}
              </div>

              <article className="dh-detail" aria-live="polite" aria-label={`Recipe ${idx + 1}: ${r.title}`}>
                <div className="dh-detail-top">
                  <span className="dh-count">Recipe {idx + 1} of {RECIPES.length}</span>
                  <div className="dh-pn">
                    <button type="button" className="dh-pbtn" disabled={idx === 0} onClick={() => pick(idx - 1)}>&larr; Previous</button>
                    <button type="button" className="dh-pbtn" disabled={idx === RECIPES.length - 1} onClick={() => pick(idx + 1)}>Next &rarr;</button>
                  </div>
                </div>
                <h2 className="dh-rt">{r.title}</h2>
                <p className="dh-why">{r.why}</p>
                {r.id === "token" ? (
                  <aside className="dh-callout" aria-label="Security">
                    <strong>Security</strong>
                    <ul>
                      <li>An API key signs the token.</li>
                      <li>The Auth Token never reaches the browser.</li>
                      <li>The token expires after 3600 seconds (TOKEN_TTL).</li>
                    </ul>
                  </aside>
                ) : null}
                {code ? (
                  <figure className="dh-code">
                    <figcaption>
                      <span><code>{code.path}</code> <i>{r.fn}</i></span>
                      <CopyButton text={text} label={`Copy recipe ${idx + 1} code`} />
                    </figcaption>
                    <pre tabIndex={0}><code>{highlightPython(text)}</code></pre>
                  </figure>
                ) : null}
                {code ? <p className="dh-meta">Source: <code>{code.path}:{code.line}</code></p> : null}
                <p className="dh-board">
                  <Link className="dh-btn" href={`/twilio/architecture?path=${r.board}&step=${r.step}`}>See it on the architecture board &rarr;</Link>
                </p>
                <DocLinks items={r.docs} />
                <div className="dh-detail-bot">
                  <button type="button" className="dh-pbtn" disabled={idx === 0} onClick={() => pick(idx - 1)}>&larr; Previous</button>
                  <button type="button" className="dh-pbtn" disabled={idx === RECIPES.length - 1} onClick={() => pick(idx + 1)}>Next &rarr;</button>
                </div>
              </article>
              <div className="dh-next-foot">{next}</div>
            </div>
          ) : (
            <div id="docker">
              <section id="s-before" className="dh-blk">
                <h2 className="dh-st">Before you start</h2>
                <p className="dh-sn">Have these ready.</p>
                <ul className="dh-needs">
                  {NEEDS.map((n) => (
                    <li key={n.name}>
                      <b>{n.name}</b>
                      <span>{n.note}</span>
                      {n.link ? <a href={n.link.url} target="_blank" rel="noopener">{n.link.label}</a> : null}
                    </li>
                  ))}
                </ul>
              </section>

              <section id="s-clone" className="dh-blk">
                <h2 className="dh-st">1. Clone</h2>
                <p className="dh-sn">Get the code.</p>
                <div className="dh-cmd"><pre>{CLONE_CMD}</pre><CopyButton text={CLONE_CMD} label="Copy clone commands" /></div>
              </section>

              <section id="s-setup" className="dh-blk">
                <h2 className="dh-st">2. Run setup</h2>
                <p className="dh-sn">Answer a few prompts. Setup creates the Twilio resources.</p>
                <div className="dh-cmd"><pre>{SETUP_CMD}</pre><CopyButton text={SETUP_CMD} label="Copy setup command" /></div>
                <figure className="dh-term">
                  <div className="dh-term-bar"><i /><i /><i /><span>{SETUP_CMD}</span></div>
                  <pre className="dh-term-body" tabIndex={0} aria-label="Example of the setup prompts">
                    {WIZARD_MOCK.map((l, i) => (
                      <span key={i} className={`dh-l dh-l-${l.k}`}>{l.t || " "}{"\n"}</span>
                    ))}
                  </pre>
                  <figcaption>Example prompts with placeholder values. Not a recording.</figcaption>
                </figure>
                <DocLinks label="Need help finding these?" items={[DOCS.authToken, DOCS.apiKeys]} />
              </section>

              <section id="s-start" className="dh-blk">
                <h2 className="dh-st">3. Start</h2>
                <p className="dh-sn">Starts the app and the tunnel. Twilio has to reach your webhooks, and the compose file wires the URL for you.</p>
                <div className="dh-cmd"><pre>{START_CMD}</pre><CopyButton text={START_CMD} label="Copy start command" /></div>
                <figure className="dh-term">
                  <div className="dh-term-bar"><i /><i /><i /><span>{START_CMD}</span></div>
                  <pre className="dh-term-body" aria-label="Example of the ready banner">
                    <span className="dh-l dh-l-g">{READY_MOCK[0]}{"\n"}</span>
                    <span className="dh-l dh-l-d">{READY_MOCK[1]}{"\n"}</span>
                  </pre>
                  <figcaption>Example with placeholder values. Leave this window open.</figcaption>
                </figure>
                <DocLinks label="Tunnel and webhooks" items={[DOCS.webhookSecurity]} />
              </section>

              <section id="s-call" className="dh-blk">
                <h2 className="dh-st">4. Call Ava</h2>
                <p className="dh-sn">Call your Twilio number from any phone. Ava answers.</p>
                <p className="dh-small">Try: &quot;I need to book an appointment&quot;. Or open <a href="http://localhost:3000/twilio">localhost:3000/twilio</a> to chat.</p>
                <p className="dh-small">Trial account? Verify your own phone first, because Twilio only lets trial accounts call verified numbers.</p>
                <p className="dh-small">Voice works right away. Texting real handsets needs A2P 10DLC registration. <a href={DOCS.a2p.url} target="_blank" rel="noopener">{DOCS.a2p.label}</a></p>
              </section>

              <section className="dh-blk">
                <details className="dh-fold">
                  <summary>Troubleshooting</summary>
                  <dl className="dh-trouble">
                    {TROUBLE.map((t) => (
                      <div key={t.q}>
                        <dt className={t.mono ? "dh-mono" : ""}>{t.q}</dt>
                        <dd>{t.a}</dd>
                      </div>
                    ))}
                  </dl>
                </details>
                <details className="dh-fold">
                  <summary>Restore your number</summary>
                  <ol className="dh-restore">
                    {RESTORE.map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ol>
                </details>
              </section>
            </div>
          )}
        </main>
      </div>
    </>
  );
}
