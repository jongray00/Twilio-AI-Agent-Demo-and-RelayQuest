import type { Metadata } from "next";
import { WhiteboardClient } from "./WhiteboardClient";

export const metadata: Metadata = {
  title: "Whiteboard | Lakeshore AI Front Desk",
};

export default function Page() {
  return <WhiteboardClient />;
}
