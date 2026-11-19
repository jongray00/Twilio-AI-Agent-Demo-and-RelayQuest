import type { Metadata } from "next";
import "../app.css";
import { PageChrome } from "../../PageChrome";
import { RestingView } from "../RestingView";

export const metadata: Metadata = {
  title: "Recorded run of Ava",
  description: "A recorded run of the Lakeshore Family Health demo: one real voice call with Ava, played back. Synthetic data.",
  robots: { index: false, follow: false },
};

// Static replay only: never touches the live session endpoints, so it works with the backend or Claude down.
export default function RecordedPage() {
  return (
    <>
      <PageChrome page="app" />
      <RestingView why="recorded" />
    </>
  );
}
