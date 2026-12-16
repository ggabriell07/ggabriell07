// Reads public GitHub data for the profile cards and saves it to profile/data/github.json.
// Needs GITHUB_TOKEN. Without it, prints a message and exits cleanly so render falls back to sample data.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const dir = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(await readFile(path.join(dir, 'config.json'), 'utf8'));
const token = process.env.GITHUB_TOKEN;

if (!token) {
  console.log('fetch: GITHUB_TOKEN not set, skipping. Cards will use sample data.');
  process.exit(0);
}

async function gql(query, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': `${config.username}-profile-cards`,
    },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(`GraphQL HTTP ${res.status}: ${await res.text()}`);
  const json = await res.json();
  if (json.errors) throw new Error(`GraphQL errors: ${JSON.stringify(json.errors)}`);
  return json.data;
}

const userQuery = `
query($login: String!) {
  user(login: $login) {
    createdAt
    followers { totalCount }
    contributionsCollection {
      totalCommitContributions
      restrictedContributionsCount
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date contributionCount } }
      }
    }
    pullRequests { totalCount }
    issues { totalCount }
  }
}`;

const reposQuery = `
query($login: String!, $cursor: String) {
  user(login: $login) {
    repositories(first: 100, after: $cursor, ownerAffiliations: OWNER, privacy: PUBLIC, isFork: false) {
      totalCount
      pageInfo { hasNextPage endCursor }
      nodes {
        name
        stargazerCount
        languages(first: 20, orderBy: { field: SIZE, direction: DESC }) {
          edges { size node { name color } }
        }
      }
    }
  }
}`;

const { user } = await gql(userQuery, { login: config.username });
if (!user) throw new Error(`User ${config.username} not found`);

// Repos left out of the language card. The profile repo holds this generator, not your work.
const excludeLangs = new Set(config.languagesExcludeRepos ?? [config.username]);
let stars = 0;
let repoCount = 0;
const langs = new Map();
let cursor = null;
do {
  const data = await gql(reposQuery, { login: config.username, cursor });
  const page = data.user.repositories;
  repoCount = page.totalCount;
  for (const repo of page.nodes) {
    stars += repo.stargazerCount;
    if (excludeLangs.has(repo.name)) continue; // tooling repos don't represent your code
    for (const edge of repo.languages.edges) {
      const cur = langs.get(edge.node.name) ?? { size: 0, color: edge.node.color };
      cur.size += edge.size;
      langs.set(edge.node.name, cur);
    }
  }
  cursor = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
} while (cursor);

const cc = user.contributionsCollection;
const days = cc.contributionCalendar.weeks.flatMap((w) => w.contributionDays)
  .map((d) => ({ date: d.date, count: d.contributionCount }));

const out = {
  fetchedAt: new Date().toISOString(),
  stats: {
    commits: cc.totalCommitContributions + cc.restrictedContributionsCount,
    prs: user.pullRequests.totalCount,
    issues: user.issues.totalCount,
    stars,
    repos: repoCount,
    followers: user.followers.totalCount,
  },
  createdAt: user.createdAt,
  totalContributions: cc.contributionCalendar.totalContributions,
  days,
  languages: [...langs.entries()]
    .map(([name, v]) => ({ name, size: v.size, color: v.color }))
    .sort((a, b) => b.size - a.size),
};

await mkdir(path.join(dir, 'data'), { recursive: true });
await writeFile(path.join(dir, 'data', 'github.json'), JSON.stringify(out, null, 2));
console.log(`fetch: saved ${days.length} days, ${out.languages.length} languages, ${repoCount} repos.`);
