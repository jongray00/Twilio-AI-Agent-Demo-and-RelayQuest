import type { Metadata } from "next";
import { PageChrome } from "../PageChrome";
import "./devhub.css";
import { DevHub } from "./DevHub";

export const metadata: Metadata = {
  title: "Dev Hub: run Ava on your machine",
  description: "Clone the repo, run setup, and take five pieces of real code from Ava.",
  robots: { index: false, follow: false },
};

export default function DevHubPage() {
  return (
    <div className="dh-page">
      <PageChrome page="dev" />
      <DevHub />
    </div>
  );
}
