import Link from "next/link";
import "./landing.css";
import { PageChrome } from "./PageChrome";
import { ChatAnim } from "./ChatAnim";

export default function Landing() {
  return (
    <div className="cl-land">
      <PageChrome page="land" />
      <div className="cl-l-stars" aria-hidden="true" />
      <header className="cl-l-head">
        <span className="cl-l-brand">Building AI Agents with Twilio</span>
        <span className="cl-l-tag">Synthetic demo</span>
        <span className="cl-l-by">Built by Jon Gray</span>
      </header>

      <main className="cl-l-main">
        <section className="cl-l-intro">
          <div className="cl-l-mascot" aria-hidden="true">
            <span className="cl-l-sprite" />
            <span className="cl-l-hi">Hi!</span>
          </div>
          <div className="cl-l-introtx">
            <h1 className="cl-l-h1">Building AI Agents with Twilio</h1>
            <p className="cl-l-lede">Meet Ava, a working AI receptionist, then learn how she&apos;s built in a short game.</p>
          </div>
        </section>

        <div className="cl-l-cards">
          <Link href="/twilio/app" className="cl-poster cl-poster-app">
            <div className="cl-pic">
              <ChatAnim />
              <span className="cl-stop">Example app</span>
            </div>
            <div className="cl-pbody">
              <div className="cl-ptx">
                <h2 className="cl-ptitle">Talk to Ava</h2>
                <p className="cl-ptext">A live example: an AI receptionist built on Twilio. Move a synthetic patient&apos;s appointment by chat or voice and watch each part work.</p>
              </div>
              <span className="cl-btn cl-btn-app">Open the app &rarr;</span>
            </div>
          </Link>

          <Link href="/twilio/game" className="cl-poster cl-poster-game">
            <div className="cl-pic">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/landing/map.jpg" alt="The RelayQuest pixel-art town" className="cl-pic-map" />
              <span className="cl-stop">Game</span>
            </div>
            <div className="cl-pbody">
              <div className="cl-ptx">
                <h2 className="cl-ptitle cl-rq">RelayQuest</h2>
                <p className="cl-ptext">A short game that teaches how to build AI agents on Twilio.</p>
              </div>
              <span className="cl-btn cl-btn-game">Play &rarr;</span>
            </div>
          </Link>

          <Link href="/twilio/devhub" className="cl-poster cl-poster-dev cl-poster-wide">
            <div className="cl-dev-tx">
              <div>
                <h2 className="cl-dev-title">Dev Hub</h2>
                <p className="cl-dev-text">Run Ava on your machine in under 10 minutes.</p>
              </div>
              <span className="cl-btn cl-btn-dev">Open Dev Hub &rarr;</span>
            </div>
            <ul className="cl-dev-tiles">
                <li>
                  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z" /></svg>
                  <span>Voice</span>
                </li>
                <li>
                  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 12h4l2-6 4 12 2-6h4" /></svg>
                  <span>ConversationRelay</span>
                </li>
                <li>
                  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 5h16v10H9l-5 4z" /></svg>
                  <span>Conversations</span>
                </li>
                <li>
                  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" /><path d="M8.5 12l2.5 2.5 4.5-5" /></svg>
                  <span>Verify</span>
                </li>
            </ul>
          </Link>
        </div>
      </main>

      <p className="cl-l-foot">
        The example app uses a fictional clinic with synthetic data, on a personal Twilio account. <span className="cl-l-foot-by">Built by Jon Gray.</span>
      </p>
    </div>
  );
}
