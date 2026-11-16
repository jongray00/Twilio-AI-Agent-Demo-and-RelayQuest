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
        </div>
      </main>

      <p className="cl-l-foot">
        The example app uses a fictional clinic with synthetic data, on a personal Twilio account. <span className="cl-l-foot-by">Built by Jon Gray.</span>
      </p>
    </div>
  );
}
