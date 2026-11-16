import type { Metadata } from "next";
import "./app.css";
import { HealthApp } from "./HealthApp";

export const metadata: Metadata = {
  title: "Maria's health app: Lakeshore Family Health demo",
  description: "Chat or talk with Ava, an AI receptionist, and watch the architecture light up. Synthetic data.",
  robots: { index: false, follow: false },
};

export default function HealthAppPage() {
  return <HealthApp />;
}
