"use client";
// RelayQuest: React shell around the Phaser scene (state, HUD, dialogue, banners, phone box).
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { CREDIT, EXTRAS, MILESTONES, ZONES, speakerLabel, type Question } from "./content";
import { Dialogue, Portrait, type DialogueStep } from "./Dialogue";
import { Finale } from "./Finale";
import { GameCanvas } from "./GameCanvas";
import { BadgeCard, HudBar, ObjectiveCard, ZoneOverlay } from "./Hud";
import type { ZoneId } from "@/lib/visitor-events";
import { AVATARS, buildTown } from "./map";
import {
  ackMilestone, answer, completeExtra, initialGame, loadGame, milestone, saveGame, setFinale, GAME_KEY,
  type Finale as FinaleState, type GameState, type Milestone,
} from "./progress";
import type { TownApi } from "./scenes/Town";
import { isInteractiveTarget } from "./keys";
import { isMuted, setMuted, sfx } from "./sfx";

const AVATAR_KEY = "lakeshore.game.avatar";
const NPCS = buildTown().npcs;

type Talk = { id: string; speaker: string; place: string; frame: number; steps: DialogueStep[]; zoneBefore: number };

function readAvatar(): number {
  try {
    const v = Number(window.localStorage.getItem(AVATAR_KEY));
    return AVATARS.some((a) => a.frame === v) ? v : AVATARS[0].frame;
  } catch {
    return AVATARS[0].frame;
  }
}

const BANNERS: Record<Milestone, { title: string; body: string }> = MILESTONES;

export function LakeshoreGame({ fontFamily }: { fontFamily: string }) {
  const [state, setState] = useState<GameState | null>(null);
  const [avatar, setAvatar] = useState(AVATARS[0].frame);
  const [started, setStarted] = useState(false);
  const [ready, setReady] = useState(false);
  const [talk, setTalk] = useState<Talk | null>(null);
  const [phoneOpen, setPhoneOpen] = useState(false);
  const [banner, setBanner] = useState<Milestone | null>(null);
  const [badgePop, setBadgePop] = useState<string | null>(null);
  const [muted, setMutedState] = useState(false);
  const [lit, setLit] = useState<ZoneId[]>([]);
  const milestoneTimers = useRef<number[]>([]);
  const town = useRef<TownApi | null>(null);
  const live = useRef<GameState | null>(null);

  useEffect(() => {
    const s = loadGame() ?? initialGame();
    live.current = s;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setState(s);
    setAvatar(readAvatar());
    setMutedState(isMuted());
  }, []);

  const commit = useCallback((s: GameState) => {
    live.current = s;
    setState(s);
    saveGame(s);
  }, []);

  const showMilestone = useCallback(() => {
    const s = live.current;
    const m = s ? milestone(s) : null;
    if (!s || !m) return;
    milestoneTimers.current.push(window.setTimeout(() => { setBanner(m); sfx.badge(); }, 1400));
  }, []);
  useEffect(() => () => milestoneTimers.current.forEach((t) => window.clearTimeout(t)), []);

  useEffect(() => {
    if (!banner) return;
    const t = window.setTimeout(() => {
      setBanner(null);
      if (live.current) commit(ackMilestone(live.current, banner));
      showMilestone(); // a second pending milestone (recap after halfway) follows
    }, 4500);
    return () => window.clearTimeout(t);
  }, [banner, commit, showMilestone]);

  const onTalk = useCallback((id: string) => {
    const s = live.current;
    if (!s) return;
    const npc = NPCS.find((n) => n.id === id);
    const zi = ZONES.findIndex((z) => z.id === id);
    let steps: DialogueStep[];
    let place: string;
    let speaker: string;
    if (zi >= 0) {
      const z = ZONES[zi];
      speaker = speakerLabel(z.role, z.character);
      place = `${z.building} · ${z.component}`;
      if (zi < s.zone) {
        const nxt = ZONES[zi + 1];
        steps = [{ kind: "line", text: nxt
          ? `My gate is open. The ${nxt.role}, ${nxt.character}, is waiting at the ${nxt.building}, further along the road.`
          : "Every gate is open. The phone box is at the end of the road: go call the AI Agent!" }];
      } else if (zi > s.zone) {
        steps = [{ kind: "line", text: "Come back once the gate before me is open." }];
      } else {
        const open = z.questions.filter((q) => !s.answered[q.id]);
        steps = [
          ...z.intro.map((t, n): DialogueStep =>
            ({ kind: "line", text: t, lesson: n === z.intro.length - 1 ? z.lesson : undefined })),
          ...open.map((q): DialogueStep => ({ kind: "question", q })),
          { kind: "line", text: z.unlockLine, tone: "win" },
        ];
      }
    } else {
      const e = EXTRAS.find((x) => x.id === id);
      if (!e) return;
      speaker = speakerLabel(e.role, e.character);
      place = e.place;
      const done = s.extras.includes(e.id);
      steps = [
        ...e.lines.map((t): DialogueStep => ({ kind: "line", text: t })),
        ...[e.question, ...(e.more ?? [])].flatMap((q) => (q && !s.answered[q.id] ? [{ kind: "question", q } as DialogueStep] : [])),
        ...(!done && e.badge ? [{ kind: "line", text: `Bonus badge: ${e.badge}!`, tone: "win" } as DialogueStep] : []),
      ];
    }
    town.current?.setPaused(true);
    setTalk({ id, speaker, place, frame: npc?.frame ?? 97, steps, zoneBefore: s.zone });
  }, []);

  const onAnswer = useCallback((q: Question, choice: number) => {
    const s = live.current;
    if (!s || !talk) return false;
    const correct = choice === q.correct;
    const zone = ZONES.find((z) => z.questions.some((qq) => qq.id === q.id))?.id
      ?? EXTRAS.find((e) => e.question?.id === q.id || e.more?.some((m) => m.id === q.id))?.zone ?? "relay";
    const next = answer(s, zone, q.id, correct);
    if (next !== s) commit(next);
    return correct;
  }, [talk, commit]);

  const onClose = useCallback((finished: boolean) => {
    const t = talk;
    setTalk(null);
    town.current?.setPaused(false);
    let s = live.current;
    if (!t || !s) return;
    const extra = EXTRAS.find((e) => e.id === t.id);
    if (extra && finished && !s.extras.includes(extra.id)) {
      s = completeExtra(s, extra.id);
      commit(s);
      town.current?.setExtrasDone(s.extras);
      if (extra.badge) { setBadgePop(extra.badge); sfx.badge(); }
    }
    if (s.zone > t.zoneBefore) {
      for (let i = t.zoneBefore; i < s.zone; i++) town.current?.openGate(i);
      setBadgePop(ZONES[s.zone - 1].badge);
      showMilestone();
    }
  }, [talk, commit, showMilestone]);

  const onPhone = useCallback(() => {
    town.current?.setPaused(true);
    setPhoneOpen(true);
  }, []);
  const closePhone = useCallback(() => {
    setPhoneOpen(false);
    town.current?.setPaused(false);
  }, []);
  const onFinale = useCallback((f: FinaleState) => {
    const s = live.current;
    if (!s) return;
    const next = setFinale(s, f);
    if (next !== s) commit(next);
  }, [commit]);
  const getTown = useCallback(() => town.current, []);

  const begin = useCallback(() => {
    if (!town.current) return;
    setStarted(true);
    sfx.open();
    town.current.start();
  }, []);

  useEffect(() => {
    if (started) return;
    const onKey = (e: KeyboardEvent) => {
      if (isInteractiveTarget(e.target)) return; // a focused button (Start, a walker) handles its own key
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); begin(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [started, begin]);

  useEffect(() => {
    if (!badgePop) return;
    const t = window.setTimeout(() => setBadgePop(null), 2600);
    return () => window.clearTimeout(t);
  }, [badgePop]);

  const pickAvatar = (f: number) => {
    setAvatar(f);
    town.current?.setAvatar(f);
    try { window.localStorage.setItem(AVATAR_KEY, String(f)); } catch { /* per view only */ }
  };

  const restart = () => {
    if (!window.confirm("Start RelayQuest over from the beginning?")) return;
    try { window.localStorage.removeItem(GAME_KEY); } catch { /* nothing saved */ }
    window.location.reload();
  };

  if (!state) return <div className="lt-root lt-loading">Loading RelayQuest…</div>;
  const fresh = state.zone === 0 && Object.keys(state.answered).length === 0;

  return (
    <div className="lt-root">
      <div className="lt-floor" aria-hidden />
      <header className="lt-top">
        <Link className="lt-back" href="/twilio"><span aria-hidden>&#9664; </span>Back to /twilio</Link>
        <h1 className="lt-logo">RelayQuest</h1>
        <p className="lt-tagl">A short game that teaches how to build AI agents on Twilio</p>
        <span className="lt-chip">Synthetic demo</span>
        <span className="lt-by">Built by Jon Gray</span>
      </header>
      <div className="lt-arcade">
        <ObjectiveCard />
        <section className="lt-cab" aria-label="RelayQuest arcade cabinet">
          <div className="lt-marq" aria-hidden>
            <span className="lt-marq-st">1 Player</span>
            <b>RelayQuest</b>
            <span className="lt-marq-st">{state.zone >= ZONES.length ? "All clear" : `Zone ${state.zone + 1}/${ZONES.length}`}</span>
          </div>
          <div className="lt-bezel">
            <HudBar state={state} muted={muted} onToggleSound={() => { setMuted(!muted); setMutedState(!muted); }} />
            <div className="lt-stage">
              <div className="lt-screen">
                <GameCanvas
                  zone={state.zone}
                  avatar={avatar}
                  extrasDone={state.extras}
                  fontFamily={fontFamily}
                  onTalk={onTalk}
                  onPhone={onPhone}
                  onReady={(api) => { town.current = api; setReady(true); }}
                />
                <ZoneOverlay state={state} lit={lit} />
                <div className="lt-scan" aria-hidden />
              </div>
              {!started && (
                <div className="lt-card lt-start" role="dialog" aria-label="Start RelayQuest">
                  <h2>{fresh ? "Welcome to RelayQuest" : "Welcome back"}</h2>
                  <p>
                    Learn how to build a Twilio AI Agent. You are the visitor: four builders along the lake each run one
                    part of how a Customer (Sam) reaches an AI Agent (Ava). Answer their questions to open each gate, then call the AI
                    Agent from the phone box glowing at the end of the road.
                  </p>
                  <div className="lt-avatars" role="radiogroup" aria-label="Choose your visitor">
                    {AVATARS.map((a) => (
                      <button
                        key={a.frame}
                        type="button"
                        role="radio"
                        aria-checked={avatar === a.frame}
                        className={`lt-avatar${avatar === a.frame ? " lt-avatar-on" : ""}`}
                        onClick={() => pickAvatar(a.frame)}
                      >
                        <Portrait frame={a.frame} size={48} />
                        <span>{a.label}</span>
                      </button>
                    ))}
                  </div>
                  <button type="button" className="lt-go" onClick={begin} disabled={!ready}>
                    {!ready ? "Loading the town" : fresh ? "Start walking" : "Continue"} <span className="lt-keyhint">Enter</span>
                  </button>
                  <p className="lt-small">About 5 minutes. The side quests add about 5 more.</p>
                </div>
              )}
              {banner && (
                <div className="lt-banner" role="status" onClick={() => {
                  setBanner(null);
                  if (live.current) commit(ackMilestone(live.current, banner));
                  showMilestone();
                }}>
                  <strong>{BANNERS[banner].title}</strong>
                  <span>{BANNERS[banner].body}</span>
                </div>
              )}
              {badgePop && !banner && (
                <div className="lt-toast" role="status">
                  <span className="lt-badge-icon" aria-hidden /> New badge: {badgePop}
                </div>
              )}
              {talk && (
                <Dialogue
                  key={`${talk.id}-${talk.zoneBefore}`}
                  speaker={talk.speaker}
                  place={talk.place}
                  frame={talk.frame}
                  steps={talk.steps}
                  onAnswer={onAnswer}
                  onClose={onClose}
                />
              )}
              {phoneOpen && <Finale state={state} town={getTown} onFinale={onFinale} onLit={setLit} onClose={closePhone} />}
            </div>
          </div>
          <div className="lt-panel" aria-hidden>
            <span className="lt-ctl"><span className="lt-stick" />Move</span>
            <span className="lt-ctl"><span className="lt-btn lt-btn-blue" />Talk &middot; E</span>
            <span className="lt-ctl"><span className="lt-btn lt-btn-green" /><span className="lt-btn lt-btn-yel" /><span className="lt-btn lt-btn-white" />Answer 1 2 3</span>
            <span className="lt-coin"><span className="lt-slot" />Insert curiosity</span>
          </div>
        </section>
        <BadgeCard state={state} badgePop={badgePop} onRestart={restart} />
      </div>
      <p className="lt-credit"><b>Synthetic demo</b> &middot; Built by Jon Gray &middot; {CREDIT} Town tiles by Kenney (kenney.nl), CC0.</p>
    </div>
  );
}
