// The hourly timer. A Cloudflare Worker that asks GitHub to run the "Refresh data" job.
// GitHub's own timer skips most hourly runs when it is busy; jobs started this way are not skipped.
// It fetches no data itself and holds one secret: a GitHub token that can only start jobs.

export interface Env {
  REPO: string; // owner/name
  GITHUB_TOKEN?: string;
}

const TRIES = 3;

/** Asks GitHub to start the hourly job. Throws if it could not, so Cloudflare lists the run as failed. */
export async function startHourlyJob(env: Env, send: typeof fetch = fetch, pauseMs = 5000): Promise<void> {
  if (!env.GITHUB_TOKEN) throw new Error('No GitHub token yet. Run `npm run scheduler:token`.');
  let problem = '';
  for (let i = 1; i <= TRIES; i++) {
    if (i > 1) await new Promise((r) => setTimeout(r, pauseMs));
    try {
      const res = await send(`https://api.github.com/repos/${env.REPO}/actions/workflows/data.yml/dispatches`, {
        method: 'POST',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${env.GITHUB_TOKEN}`,
          'Content-Type': 'application/json',
          'User-Agent': 'rally-scheduler', // GitHub refuses requests without one
          'X-GitHub-Api-Version': '2022-11-28',
        },
        body: JSON.stringify({ ref: 'main', inputs: { job: 'hourly' } }),
        signal: AbortSignal.timeout(20_000),
      });
      if (res.ok) return;
      problem = `GitHub answered ${res.status}: ${(await res.text()).slice(0, 200)}`;
      if (res.status === 401) problem += ' (the token is wrong or has expired)';
      if (res.status < 500 && res.status !== 429) break; // trying again would not help
    } catch (e) {
      problem = `Could not reach GitHub: ${e instanceof Error ? e.message : String(e)}`;
    }
  }
  throw new Error(problem);
}

export default {
  async scheduled(_event: unknown, env: Env): Promise<void> {
    await startHourlyJob(env);
    console.log('Started the hourly job');
  },
};
