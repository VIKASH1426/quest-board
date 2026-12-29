import { z } from "zod";
import { handle, store } from "@/lib/server";
import { foundProject, PROJECT_NAME, projectsRoot } from "@/src/projects/found";
import { RuleError } from "@/src/store/store";

export const dynamic = "force-dynamic";

/** Projects founded from the board, newest first, where new ones go (for the dialog), and every allowed repo (PM links). */
export function GET() {
  return handle(() => ({ root: projectsRoot(), projects: store().listProjects(), repos: store().allowedRepos() }));
}

const NewProject = z.object({
  name: z.string().regex(PROJECT_NAME, "Project name: 3-50 lowercase letters, numbers or dashes, not starting or ending with a dash."),
  what: z.string().trim().min(1, "Say what it does.").max(5000),
  who: z.string().trim().min(1, "Say who it's for.").max(5000),
  done: z.string().trim().min(1, "Say what \"done\" looks like.").max(5000),
  /** Step 21: talk it through with the PM before any quest is posted. */
  discussFirst: z.boolean().optional(),
});

/**
 * Found a project: folder + git init + starter docs + first commit (code, not an agent).
 * It starts "awaiting your seal", so agents can't work in it until Vikash seals it.
 */
export function POST(req: Request) {
  return handle(async () => {
    const parsed = NewProject.safeParse(await req.json());
    if (!parsed.success) throw new RuleError(parsed.error.issues[0]?.message ?? "Invalid project.");
    const { name, what, who, done, discussFirst } = parsed.data;
    const { path, commit } = await foundProject(name, { what, who, done });
    return store().addProject({ name, path, what, who, done, commit_sha: commit, discuss_first: discussFirst });
  });
}
