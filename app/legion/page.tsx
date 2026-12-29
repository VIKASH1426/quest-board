import type { Metadata } from "next";
import { LegionRoom } from "@/components/legion/LegionRoom";

export const metadata: Metadata = {
  title: "The Legion · Quest Board",
  description: "Watch the agents work: idle soldiers rest in the Shadow Pool and march to a project when the brain hands out work.",
};

export default function LegionPage() {
  return <LegionRoom />;
}
