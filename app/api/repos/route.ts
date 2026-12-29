import { handle, store } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Repos the wizard may offer: exactly the allowlist (.env, plus projects Vikash has sealed). */
export function GET() {
  return handle(() => store().allowedRepos());
}
