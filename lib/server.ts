// Server-only helpers for the Next.js API routes.
import { NextResponse } from "next/server";
import { dbPath } from "@/src/config";
import { openDb } from "@/src/store/db";
import { NotFoundError, QuestStore, RuleError } from "@/src/store/store";
import { TransitionError } from "@/src/store/transitions";

// One store per server process. Kept on globalThis so dev hot-reloads don't open a new DB each time.
const g = globalThis as { __questStore?: QuestStore };
export function store(): QuestStore {
  return (g.__questStore ??= new QuestStore(openDb(dbPath())));
}

/** Turn known errors into clear HTTP responses; anything else is a real 500. */
export function handle<T>(fn: () => T | Promise<T>) {
  return Promise.resolve()
    .then(fn)
    .then((data) => NextResponse.json(data))
    .catch((e: unknown) => {
      if (e instanceof NotFoundError) return NextResponse.json({ error: e.message }, { status: 404 });
      if (e instanceof RuleError || e instanceof TransitionError) return NextResponse.json({ error: e.message }, { status: 400 });
      if (e instanceof SyntaxError) return NextResponse.json({ error: "The request body isn't valid JSON." }, { status: 400 });
      console.error(e);
      return NextResponse.json({ error: "Something went wrong on the server. Check the terminal running the UI." }, { status: 500 });
    });
}
