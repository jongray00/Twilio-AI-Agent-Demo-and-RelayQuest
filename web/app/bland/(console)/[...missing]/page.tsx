import { notFound } from "next/navigation";

// Any unknown /bland/** path lands here so the 404 renders inside the console layout.
export default function Page() {
  notFound();
}
