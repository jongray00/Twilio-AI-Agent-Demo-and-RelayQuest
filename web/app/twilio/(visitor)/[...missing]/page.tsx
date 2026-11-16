import { notFound } from "next/navigation";

// Any unknown /twilio/** path lands here so the 404 renders inside the visitor layout. /twilio/live is a real route
// in the (console) group, so it is never caught here.
export default function Page() {
  notFound();
}
