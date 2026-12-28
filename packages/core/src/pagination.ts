// Pagination detection for KL ERP pages (seating plan, CGPA results, etc.).
//
// Yii-style pagers in the KL ERP are `<ul class="pagination">` links of the
// form `...?r=examsection%2F...stud_my_seating_plan&page=2`. We extract the
// concrete next-page URLs and the total page count so the relay / extension
// can fetch every page and merge the rows.

/**
 * From a page of HTML, return the concrete URLs of every pagination link
 * that is NOT the current page, sorted ascending. Also returns the highest
 * page number advertised (from `?page=N` links and pager "Next" arrows).
 *
 * Returns `{ pages: string[], total: number }` where `pages` does NOT
 * include the current (first) page — it holds only the *other* pages to
 * fetch. `baseUrl` should be the URL the HTML was fetched from.
 */
export function extractPaginationPages(
  html: string,
  baseUrl: string
): { pages: string[]; total: number } {
  const current = stripPageParam(baseUrl);
  const seen = new Set<string>();
  const pages: string[] = [];
  let total = 1;

  const consider = (raw: string): void => {
    const abs = resolve(raw, baseUrl);
    if (!abs || abs === current) return;
    if (stripPageParam(abs) !== stripPageParam(current)) return;
    const pageNo = parsePageNo(abs, baseUrl);
    if (pageNo === null) return;
    if (!seen.has(abs)) {
      seen.add(abs);
      pages.push(abs);
    }
    total = Math.max(total, pageNo);
  };

  // 1) Explicit pager: <ul class="pagination"> <a ... href="?...&page=2">
  const pagerBlocks =
    html.match(/<ul[^>]*class="[^"]*pagination[^"]*"[^>]*>[\s\S]*?<\/ul>/gi) ?? [];
  for (const block of pagerBlocks) {
    const hrefRe = /<a[^>]*href=["']([^"']+)["']/gi;
    let m: RegExpExecArray | null;
    while ((m = hrefRe.exec(block))) consider(m[1]);
  }

  // 2) Any ?page=N <a> link anywhere on the page (pager variants / "Next").
  const pageLinks =
    html.match(/<a[^>]*href=["'][^"']*page=(\d+)[^"']*["']/gi) ?? [];
  for (const link of pageLinks) {
    const raw = link.match(/href=["']([^"']+)["']/)?.[1] ?? '';
    if (raw) consider(raw);
  }

  pages.sort((a, b) => (parsePageNo(a, baseUrl) ?? 0) - (parsePageNo(b, baseUrl) ?? 0));
  return { pages, total };
}

function stripPageParam(url: string): string {
  try {
    const p = new URL(url);
    p.searchParams.delete('page');
    return p.toString();
  } catch {
    return url;
  }
}

function resolve(href: string, baseUrl: string): string {
  if (!href) return baseUrl;
  if (/^https?:/i.test(href)) return href;
  try {
    return new URL(href, baseUrl).href;
  } catch {
    return href;
  }
}

function parsePageNo(url: string, baseUrl: string): number | null {
  try {
    const u = new URL(url);
    const ref = new URL(baseUrl);
    if (u.pathname !== ref.pathname && !u.searchParams.has('page')) return null;
    const v = u.searchParams.get('page');
    return v ? parseInt(v, 10) || null : null;
  } catch {
    const m = url.match(/[?&]page=(\d+)/);
    return m ? parseInt(m[1], 10) : null;
  }
}

/**
 * Append a `page=N` param to an ERP URL (preserving existing params).
 */
export function withPageParam(url: string, page: number): string {
  try {
    const u = new URL(url);
    u.searchParams.set('page', String(page));
    return u.toString();
  } catch {
    return `${url}${url.includes('?') ? '&' : '?'}page=${page}`;
  }
}
