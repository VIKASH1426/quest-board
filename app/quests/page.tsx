import Link from "next/link";
import { HistoryView } from "@/components/HistoryView";

export const dynamic = "force-dynamic";

export default function HistoryPage() {
  return (
    <main className="mx-auto max-w-4xl px-4 pb-16 pt-6 sm:px-8">
      <Link href="/" className="text-dim hover:text-mist hover:underline">Back to the board</Link>
      <h1 className="mt-4 text-4xl text-parchment">Quest history</h1>
      <p className="text-sm text-dim">every quest, newest first</p>
      <HistoryView />
    </main>
  );
}
