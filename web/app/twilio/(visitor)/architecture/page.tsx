import type { Metadata } from "next";
import { Press_Start_2P } from "next/font/google";
import { Architecture } from "./Architecture";

export const metadata: Metadata = { title: "Learn to build AI agents on Twilio: Lakeshore Family Health" };

// The arcade font of RelayQuest, for the play button at the foot of the page.
const arcade = Press_Start_2P({ subsets: ["latin"], weight: "400", variable: "--cl-arcade", display: "swap" });

export default function ArchitecturePage() {
  return (
    <div className={arcade.variable}>
      <Architecture />
    </div>
  );
}
