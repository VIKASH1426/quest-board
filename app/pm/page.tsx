import Link from "next/link";
import { PmRoom } from "@/components/PmRoom";

export const dynamic = "force-dynamic";

/** The product manager's room for one project: the chat and the project map. /pm?repo=<repo path> */
export default async function PmPage({ searchParams }: { searchParams: Promise<{ repo?: string }> }) {
  const repo = (await searchParams).repo ?? "";
  return (
    <main className="mx-auto max-w-[96rem] px-4 pb-10 pt-6 sm:px-8">
      <nav aria-label="Back" className="flex gap-4 text-sm">
        <Link href="/" className="text-dim hover:text-mist hover:underline">Back to the board</Link>
        <Link href="/projects" className="text-dim hover:text-mist hover:underline">Projects</Link>
      </nav>
      {repo ? <PmRoom repo={repo} /> : <p className="mt-6 text-dim">Pick a project on the <Link href="/projects" className="underline">Projects</Link> page.</p>}
    </main>
  );
}
