const commit = process.env.RAILWAY_GIT_COMMIT_SHA;
const tagsUrl = 'https://api.github.com/repos/lyquangthai1993/logistics-website-frontend/tags';
const versionPattern = /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;

if (commit) {
  try {
    const signal = AbortSignal.timeout(8000);
    const compareVersions = new Intl.Collator('en', { numeric: true }).compare;
    let version = '';
    let hasNextPage = true;

    for (let page = 1; hasNextPage; page++) {
      const response = await fetch(`${tagsUrl}?per_page=100&page=${page}`, { signal });
      if (!response.ok) {
        throw new Error(`GitHub returned HTTP ${response.status}`);
      }

      for (const tag of await response.json()) {
        if (
          tag.commit.sha === commit &&
          versionPattern.test(tag.name) &&
          compareVersions(tag.name, version) > 0
        ) {
          version = tag.name;
        }
      }

      hasNextPage = response.headers.get('link')?.includes('rel="next"') ?? false;
    }

    if (version) {
      console.log(version);
    }
  } catch (error) {
    console.warn(`[app-version] Could not resolve a GitHub tag for ${commit}: ${error.message}`);
  }
}
