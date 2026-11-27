interface Env {
  GITHUB_OWNER: string;
  GITHUB_REPO: string;
  GITHUB_REF: string;
  GITHUB_DISPATCH_TOKEN: string;
}

// The scheduled Worker only dispatches. Fetching/parsing Clore's large feed
// happens in GitHub Actions, outside the Workers Free 10 ms CPU budget.
export async function dispatchCapture(
  env: Env,
  scheduledTime: number,
  request: typeof fetch = fetch,
): Promise<void> {
  if (!env.GITHUB_DISPATCH_TOKEN || !env.GITHUB_OWNER || !env.GITHUB_REPO) {
    throw new Error("GitHub dispatch configuration is incomplete");
  }
  const owner = encodeURIComponent(env.GITHUB_OWNER);
  const repo = encodeURIComponent(env.GITHUB_REPO);
  const response = await request(
    `https://api.github.com/repos/${owner}/${repo}/actions/workflows/collect.yml/dispatches`,
    {
      method: "POST",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${env.GITHUB_DISPATCH_TOKEN}`,
        "Content-Type": "application/json",
        "User-Agent": "rental-signal-scheduler",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      body: JSON.stringify({
        ref: env.GITHUB_REF || "main",
        inputs: { slot: new Date(scheduledTime).toISOString() },
      }),
    },
  );
  if (!response.ok) throw new Error(`GitHub dispatch HTTP ${response.status}`);
}

export default {
  async scheduled(controller: ScheduledController, env: Env): Promise<void> {
    await dispatchCapture(env, controller.scheduledTime);
  },
};
