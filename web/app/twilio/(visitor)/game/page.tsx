import type { Metadata } from "next";
import { Pixelify_Sans, Press_Start_2P } from "next/font/google";
import { LakeshoreGame } from "./Game";
import "./game.css";
import { PageChrome } from "../PageChrome";

export const metadata: Metadata = {
  title: "RelayQuest",
  description: "A short game that teaches how to build AI agents on Twilio.",
};

const pixel = Pixelify_Sans({ subsets: ["latin"], weight: ["400", "600", "700"], variable: "--lt-pixel" });

const arcade = Press_Start_2P({ subsets: ["latin"], weight: "400", variable: "--lt-arcade", display: "swap" });

export default function GamePage() {
  return (
    <div className={`${pixel.variable} ${arcade.variable}`}>
      <PageChrome page="game" />
      <LakeshoreGame fontFamily={pixel.style.fontFamily} />
    </div>
  );
}
