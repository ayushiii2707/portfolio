// Vercel serverless function: GET /api/github
// Returns Ayushi's public GitHub repos with languages and README text, so the
// ChatGPT app on the site can answer questions straight from GitHub.
// The CDN caches the response for an hour, so visitors never hit GitHub's rate limit.
// Optional: set a GITHUB_TOKEN env var in Vercel for a higher rate limit (no scopes needed).

const USER = "ayushiii2707";
const README_MAX = 60000;

module.exports = async (req, res) => {
  const headers = { "User-Agent": "portfolio-github-proxy", Accept: "application/vnd.github+json" };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const gh = async (path, accept) => {
    const r = await fetch(`https://api.github.com${path}`, { headers: accept ? { ...headers, Accept: accept } : headers });
    if (!r.ok) throw Object.assign(new Error(`GitHub ${r.status} on ${path}`), { status: r.status });
    return accept ? r.text() : r.json();
  };

  try {
    const [user, list] = await Promise.all([gh(`/users/${USER}`), gh(`/users/${USER}/repos?per_page=100&sort=pushed`)]);
    const own = list.filter((r) => !r.fork && !r.archived && r.name.toLowerCase() !== USER.toLowerCase());
    const repos = await Promise.all(own.map(async (r) => {
      const [readme, languages] = await Promise.all([
        gh(`/repos/${USER}/${r.name}/readme`, "application/vnd.github.raw").catch(() => ""),
        gh(`/repos/${USER}/${r.name}/languages`).catch(() => ({})),
      ]);
      return {
        name: r.name,
        url: r.html_url,
        homepage: r.homepage || "",
        description: r.description || "",
        language: r.language || "",
        languages: Object.keys(languages),
        topics: r.topics || [],
        stars: r.stargazers_count,
        forks: r.forks_count,
        createdAt: r.created_at,
        pushedAt: r.pushed_at,
        defaultBranch: r.default_branch,
        readme: readme.slice(0, README_MAX),
      };
    }));
    res.setHeader("Cache-Control", "public, s-maxage=3600, stale-while-revalidate=86400");
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.status(200).send(JSON.stringify({
      user: { login: user.login, name: user.name, bio: user.bio, url: user.html_url, publicRepos: user.public_repos, followers: user.followers },
      fetchedAt: new Date().toISOString(),
      source: "api",
      repos,
    }));
  } catch (e) {
    res.setHeader("Cache-Control", "public, s-maxage=60");
    res.status(502).json({ error: String(e.message || e) });
  }
};
