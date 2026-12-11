// Thin client for the Suwayomi GraphQL API (proxied by the Yomu server).

export class ApiError extends Error {}

export async function gql(query, variables = {}) {
  let res;
  try {
    res = await fetch('/api/graphql', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ query, variables }),
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiError('Network error. Check your connection.');
  }
  if (res.status === 401) {
    window.dispatchEvent(new CustomEvent('yomu:auth-required'));
    throw new ApiError('Please sign in again.');
  }
  let json;
  try {
    json = await res.json();
  } catch {
    throw new ApiError(`Server error (${res.status})`);
  }
  if (!res.ok && json?.error) throw new ApiError(json.error);
  if (json.errors?.length) {
    throw new ApiError(cleanError(json.errors[0].message));
  }
  return json.data;
}

/** Turn server exceptions (often with JVM stack traces) into one readable line. */
function cleanError(message) {
  let msg = String(message || 'Request failed').replace(/^Exception while fetching data \([^)]*\)\s*:\s*/, '');
  msg = msg.split('\n').map((l) => l.trim()).find((l) => l && !/^at\s/.test(l)) || 'Request failed';
  msg = msg.replace(/^([a-z]+\.)+[A-Za-z]*(Exception|Error):\s*/, '');
  return msg.length > 220 ? msg.slice(0, 217) + '…' : msg;
}

/* ---------- Fragments ---------- */

const MANGA_CARD = `id title thumbnailUrl inLibrary`;
const CHAPTER = `id name chapterNumber sourceOrder uploadDate scanlator isRead isBookmarked lastPageRead pageCount lastReadAt fetchedAt realUrl`;

/* ---------- Library ---------- */

export async function getLibrary() {
  const d = await gql(`{
    mangas(condition: {inLibrary: true}, order: [{by: TITLE}]) {
      nodes {
        ${MANGA_CARD} unreadCount inLibraryAt sourceId status
        source { displayName }
        lastReadChapter { id lastReadAt }
        latestUploadedChapter { uploadDate fetchedAt }
        categories { nodes { id } }
      }
    }
    categories(order: [{by: ORDER}]) { nodes { id name default } }
  }`);
  return { mangas: d.mangas.nodes, categories: d.categories.nodes.filter((c) => c.id !== 0) };
}

export async function getRecentlyRead(first = 40) {
  const d = await gql(
    `query($first: Int) {
      chapters(filter: {lastReadAt: {greaterThan: "0"}}, order: [{by: LAST_READ_AT, byType: DESC}], first: $first) {
        nodes {
          ${CHAPTER} mangaId
          manga { id title thumbnailUrl inLibrary unreadCount firstUnreadChapter { id name pageCount lastPageRead } }
        }
      }
    }`,
    { first },
  );
  return d.chapters.nodes;
}

export async function getHistory(after) {
  const d = await gql(
    `query($after: Cursor) {
      chapters(filter: {lastReadAt: {greaterThan: "0"}}, order: [{by: LAST_READ_AT, byType: DESC}], first: 60, after: $after) {
        nodes { ${CHAPTER} mangaId manga { id title thumbnailUrl } }
        pageInfo { hasNextPage endCursor }
      }
    }`,
    { after },
  );
  return d.chapters;
}

export async function getUpdates(after) {
  const d = await gql(
    `query($after: Cursor) {
      chapters(filter: {inLibrary: {equalTo: true}}, order: [{by: FETCHED_AT, byType: DESC}, {by: SOURCE_ORDER, byType: DESC}], first: 60, after: $after) {
        nodes { ${CHAPTER} mangaId manga { id title thumbnailUrl inLibraryAt } }
        pageInfo { hasNextPage endCursor }
      }
    }`,
    { after },
  );
  return d.chapters;
}

export async function getUpdateInfo() {
  const d = await gql(`{
    lastUpdateTimestamp { timestamp }
    libraryUpdateStatus { jobsInfo { isRunning totalJobs finishedJobs } }
  }`);
  return { last: d.lastUpdateTimestamp.timestamp, jobs: d.libraryUpdateStatus.jobsInfo };
}

export async function startLibraryUpdate() {
  await gql(`mutation { updateLibrary(input: {}) { updateStatus { jobsInfo { isRunning } } } }`);
}

/* ---------- Manga & chapters ---------- */

const MANGA_DETAIL = `
  id title thumbnailUrl inLibrary initialized author artist description genre status realUrl url
  chaptersLastFetchedAt sourceId unreadCount
  source { id displayName lang }
`;

export async function getManga(id) {
  const d = await gql(
    `query($id: Int!) {
      manga(id: $id) { ${MANGA_DETAIL} chapters { nodes { ${CHAPTER} } } }
    }`,
    { id },
  );
  return d.manga;
}

export async function refreshManga(id, { fetchManga = true, fetchChapters = true } = {}) {
  const d = await gql(
    `mutation($id: Int!, $m: Boolean!, $c: Boolean!) {
      fetchMangaAndChapters(input: {id: $id, fetchManga: $m, fetchChapters: $c}) {
        manga { ${MANGA_DETAIL} }
        chapters { ${CHAPTER} }
      }
    }`,
    { id, m: fetchManga, c: fetchChapters },
  );
  return d.fetchMangaAndChapters;
}

export async function setInLibrary(id, inLibrary) {
  const d = await gql(
    `mutation($id: Int!, $v: Boolean!) { updateManga(input: {id: $id, patch: {inLibrary: $v}}) { manga { id inLibrary } } }`,
    { id, v: inLibrary },
  );
  return d.updateManga.manga;
}

export async function updateChapters(ids, patch) {
  await gql(
    `mutation($ids: [Int!]!, $patch: UpdateChapterPatchInput!) {
      updateChapters(input: {ids: $ids, patch: $patch}) { chapters { id } }
    }`,
    { ids, patch },
  );
}

export async function getChapterForReader(id) {
  const d = await gql(
    `query($id: Int!) {
      chapter(id: $id) {
        ${CHAPTER} mangaId
        manga { id title thumbnailUrl chapters { nodes { id name chapterNumber sourceOrder isRead scanlator } } }
      }
    }`,
    { id },
  );
  return d.chapter;
}

export async function getPages(chapterId) {
  const d = await gql(
    `mutation($id: Int!) { fetchChapterPages(input: {chapterId: $id}) { pages chapter { id pageCount lastPageRead isRead } } }`,
    { id: chapterId },
  );
  return d.fetchChapterPages;
}

/* ---------- Sources ---------- */

export async function getSources() {
  const d = await gql(`{
    sources { nodes { id name displayName lang iconUrl contentWarning supportsLatest } }
  }`);
  return d.sources.nodes;
}

export async function getSource(id) {
  const d = await gql(
    `query($id: LongString!) { source(id: $id) { id name displayName lang iconUrl supportsLatest homeUrl } }`,
    { id },
  );
  return d.source;
}

export async function browseSource(source, type, page, query) {
  const d = await gql(
    `mutation($source: LongString!, $type: FetchSourceMangaType!, $page: Int!, $query: String) {
      fetchSourceManga(input: {source: $source, type: $type, page: $page, query: $query}) {
        hasNextPage mangas { ${MANGA_CARD} }
      }
    }`,
    { source, type, page, query: query || null },
  );
  return d.fetchSourceManga;
}

/* ---------- Extensions & repositories ---------- */

export async function getExtensions() {
  const d = await gql(`{
    extensions { nodes { pkgName name lang versionName iconUrl isInstalled hasUpdate isObsolete contentWarning storeIndexUrl } }
  }`);
  return d.extensions.nodes;
}

export async function refreshExtensions() {
  const d = await gql(`mutation { fetchExtensions(input: {}) { extensions { pkgName } } }`);
  return d.fetchExtensions.extensions.length;
}

export async function updateExtension(pkgName, patch) {
  await gql(
    `mutation($id: String!, $patch: UpdateExtensionPatchInput!) {
      updateExtension(input: {id: $id, patch: $patch}) { extension { pkgName isInstalled hasUpdate } }
    }`,
    { id: pkgName, patch },
  );
}

export async function getStores() {
  const d = await gql(`{
    extensionStores { nodes { name indexUrl badgeLabel isLegacy contactWebsite extensions { totalCount } } }
  }`);
  return d.extensionStores.nodes;
}

export async function addStore(indexUrl) {
  await gql(
    `mutation($url: String!) { addExtensionStore(input: {indexUrl: $url}) { clientMutationId } }`,
    { url: indexUrl },
  );
}

export async function removeStore(indexUrl) {
  await gql(
    `mutation($url: String!) { removeExtensionStore(input: {indexUrl: $url}) { clientMutationId } }`,
    { url: indexUrl },
  );
}

/* ---------- Settings ---------- */

export async function getServerInfo() {
  const d = await gql(`{ aboutServer { name version buildType } settings { globalUpdateInterval } }`);
  return d;
}

export async function setUpdateInterval(hours) {
  await gql(
    `mutation($h: Float!) { setSettings(input: {settings: {globalUpdateInterval: $h}}) { settings { globalUpdateInterval } } }`,
    { h: hours },
  );
}

/* ---------- Helpers ---------- */

/** Oldest → newest. Suwayomi's sourceOrder grows with newer chapters. */
export function sortChaptersAsc(chapters) {
  return [...chapters].sort((a, b) => a.sourceOrder - b.sourceOrder || a.chapterNumber - b.chapterNumber);
}

/**
 * Accepts a GitHub repo URL, a raw URL, or a direct index URL and returns the
 * index URL Suwayomi expects (…/index.min.json or a store index JSON).
 */
export function normalizeRepoUrl(input) {
  let s = String(input || '').trim();
  if (!s) throw new Error('Enter a repository URL.');
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  let u;
  try {
    u = new URL(s);
  } catch {
    throw new Error('That does not look like a valid URL.');
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Only http(s) URLs are supported.');

  if (/\.json$/i.test(u.pathname)) return u.toString();

  // github.com/<owner>/<repo>[/tree/<branch>[/path]]
  if (u.hostname === 'github.com') {
    const parts = u.pathname.replace(/\.git$/, '').split('/').filter(Boolean);
    if (parts.length < 2) throw new Error('Use a full repository URL like github.com/owner/repo.');
    const [owner, repo, kind, branch, ...rest] = parts;
    const ref = kind === 'tree' || kind === 'blob' ? branch : 'repo';
    const sub = kind === 'tree' && rest.length ? rest.join('/') + '/' : '';
    return `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${sub}index.min.json`;
  }
  // raw.githubusercontent.com/<owner>/<repo>/<branch>[/path]
  if (u.hostname === 'raw.githubusercontent.com') {
    return u.toString().replace(/\/?$/, '/') + 'index.min.json';
  }
  // Any other host: assume the URL points at the repo root
  return u.toString().replace(/\/?$/, '/') + 'index.min.json';
}
