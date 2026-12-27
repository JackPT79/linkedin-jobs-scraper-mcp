import * as cheerio from 'cheerio';
import { fetch as undiciFetch, ProxyAgent } from 'undici';

const SEARCH_ENDPOINT = 'https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search';
const DETAIL_ENDPOINT = 'https://www.linkedin.com/jobs-guest/jobs/api/jobPosting';

const USER_AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
];

export const DATE_POSTED_MAP = {
  'past-24h': 'r86400',
  'past-week': 'r604800',
  'past-month': 'r2592000',
};

export const JOB_TYPE_MAP = {
  'full-time': 'F',
  'part-time': 'P',
  contract: 'C',
  temporary: 'T',
  internship: 'I',
};

export const EXPERIENCE_LEVEL_MAP = {
  internship: '1',
  entry: '2',
  associate: '3',
  'mid-senior': '4',
  director: '5',
  executive: '6',
};

export const WORKPLACE_TYPE_MAP = {
  'on-site': '1',
  remote: '2',
  hybrid: '3',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const cleanText = (val) => (val ? val.replace(/\s+/g, ' ').trim() : '');
const stripQuery = (url) => {
  if (!url) return '';
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`;
  } catch {
    return url.split('?')[0];
  }
};

export function extractJobId(jobIdOrUrl) {
  const raw = String(jobIdOrUrl || '').trim();
  if (/^\d+$/.test(raw)) return raw;
  const viewMatch = raw.match(/\/jobs\/view\/(?:[^/?#]*-)?(\d+)/);
  if (viewMatch) return viewMatch[1];
  const urnMatch = raw.match(/jobPosting:(\d+)/);
  if (urnMatch) return urnMatch[1];
  const trailingMatch = raw.match(/(\d{6,})/);
  return trailingMatch ? trailingMatch[1] : '';
}

export function buildSearchUrl({
  keywords = '',
  location = '',
  datePosted = '',
  jobType = '',
  experienceLevel = '',
  workplaceType = '',
  start = 0,
}) {
  const params = new URLSearchParams();
  if (keywords) params.set('keywords', keywords);
  if (location) params.set('location', location);
  if (DATE_POSTED_MAP[datePosted]) params.set('f_TPR', DATE_POSTED_MAP[datePosted]);
  if (JOB_TYPE_MAP[jobType]) params.set('f_JT', JOB_TYPE_MAP[jobType]);
  if (EXPERIENCE_LEVEL_MAP[experienceLevel]) params.set('f_E', EXPERIENCE_LEVEL_MAP[experienceLevel]);
  if (WORKPLACE_TYPE_MAP[workplaceType]) params.set('f_WT', WORKPLACE_TYPE_MAP[workplaceType]);
  params.set('start', String(Math.max(0, start)));
  return `${SEARCH_ENDPOINT}?${params.toString()}`;
}

export async function fetchHtml(url, { getProxyUrl, maxRetries = 4, timeoutMs = 15000, logger } = {}) {
  let lastError = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    let dispatcher;
    try {
      const proxyUrl = typeof getProxyUrl === 'function' ? await getProxyUrl() : null;
      if (proxyUrl) dispatcher = new ProxyAgent(proxyUrl);

      const ua = USER_AGENTS[attempt % USER_AGENTS.length];
      const res = await undiciFetch(url, {
        method: 'GET',
        headers: {
          'User-Agent': ua,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
          'Cache-Control': 'no-cache',
        },
        dispatcher,
        signal: AbortSignal.timeout(timeoutMs),
      });

      const html = await res.text();
      if (res.status === 200) {
        return { status: 200, html };
      }

      if (res.status === 404 || res.status === 400) {
        return { status: res.status, html };
      }

      if (res.status === 429 || res.status >= 500) {
        const retryAfter = Number(res.headers.get('retry-after') || 0);
        const backoffMs = retryAfter > 0
          ? Math.min(retryAfter * 1000, 15000)
          : Math.min(1500 * (2 ** attempt), 12000) + Math.floor(Math.random() * 500);
        logger?.warning?.(`LinkedIn HTTP ${res.status} on attempt ${attempt + 1}/${maxRetries + 1}; retrying in ${backoffMs}ms`);
        if (attempt < maxRetries) {
          await sleep(backoffMs);
          continue;
        }
        return { status: res.status, html };
      }

      return { status: res.status, html };
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries) {
        const backoffMs = Math.min(1500 * (2 ** attempt), 10000) + Math.floor(Math.random() * 400);
        logger?.warning?.(`Fetch error (${err.message}) on attempt ${attempt + 1}/${maxRetries + 1}; retrying in ${backoffMs}ms`);
        await sleep(backoffMs);
      }
    } finally {
      if (dispatcher) {
        await dispatcher.close().catch(() => {});
      }
    }
  }
  throw lastError || new Error(`Failed to fetch ${url}`);
}

export function parseSearchHtml(html) {
  const $ = cheerio.load(html);
  const scrapedAt = new Date().toISOString();
  const jobs = [];

  $('li').each((_, li) => {
    const $li = $(li);
    const $card = $li.find('.base-card, .job-search-card').first();
    const urn = $card.attr('data-entity-urn') || $li.find('[data-entity-urn]').first().attr('data-entity-urn') || '';
    const rawLink = $li.find('a.base-card__full-link').first().attr('href') || '';
    const jobId = extractJobId(urn) || extractJobId(rawLink);
    if (!jobId) return;

    const title = cleanText($li.find('.base-search-card__title').first().text());
    if (!title) return;

    const $companyLink = $li.find('.base-search-card__subtitle a').first();
    const company = cleanText($companyLink.text() || $li.find('.base-search-card__subtitle').first().text());
    const companyUrl = stripQuery($companyLink.attr('href') || '');
    const location = cleanText($li.find('.job-search-card__location').first().text());
    const $time = $li.find('time.job-search-card__listdate, time.job-search-card__listdate--new, time').first();
    const postedAt = $time.attr('datetime') || cleanText($time.text()) || '';
    const salaryText = cleanText($li.find('.job-search-card__salary-info').first().text());

    jobs.push({
      jobId,
      title,
      company,
      companyUrl,
      location,
      postedAt,
      jobUrl: `https://www.linkedin.com/jobs/view/${jobId}/`,
      salary: salaryText || null,
      employmentType: null,
      seniorityLevel: null,
      jobFunction: null,
      industries: null,
      applicantsCount: null,
      description: null,
      scrapedAt,
    });
  });

  return jobs;
}

function htmlToPlainText($el) {
  if (!$el || !$el.length) return '';
  const rawHtml = $el.html() || '';
  const withNewlines = rawHtml
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|ul|ol)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ');
  const text = cheerio.load(`<div>${withNewlines}</div>`)('div').text();
  return text
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function parseJobDetailHtml(html, jobId) {
  const $ = cheerio.load(html);
  const scrapedAt = new Date().toISOString();

  const title = cleanText($('.top-card-layout__title, .topcard__title').first().text());
  const $orgLink = $('.topcard__org-name-link').first();
  const company = cleanText($orgLink.text() || $('.topcard__flavor').first().text());
  const companyUrl = stripQuery($orgLink.attr('href') || '');
  const location = cleanText($('.top-card-layout__second-subline .topcard__flavor--bullet, .topcard__flavor--bullet').first().text());
  const postedAt = cleanText($('.posted-time-ago__text').first().text());
  const applicantsCount = cleanText($('.num-applicants__caption').first().text()) || null;
  const salary = cleanText($('.salary.compensation__salary, .compensation__salary').first().text()) || null;

  const criteria = {};
  $('li.description__job-criteria-item').each((_, li) => {
    const key = cleanText($(li).find('.description__job-criteria-subheader').text()).toLowerCase();
    const val = cleanText($(li).find('.description__job-criteria-text').text());
    if (key && val) criteria[key] = val;
  });

  const description = htmlToPlainText($('.show-more-less-html__markup').first()) || null;

  return {
    jobId: String(jobId),
    title,
    company,
    companyUrl,
    location,
    postedAt,
    jobUrl: `https://www.linkedin.com/jobs/view/${jobId}/`,
    salary,
    employmentType: criteria['employment type'] || null,
    seniorityLevel: criteria['seniority level'] || null,
    jobFunction: criteria['job function'] || null,
    industries: criteria['industries'] || null,
    applicantsCount,
    description,
    scrapedAt,
  };
}

export async function getLinkedInJobDetails(jobIdOrUrl, { getProxyUrl, logger } = {}) {
  const jobId = extractJobId(jobIdOrUrl);
  if (!jobId) {
    throw new Error(`Invalid LinkedIn jobId or URL: "${jobIdOrUrl}"`);
  }
  const url = `${DETAIL_ENDPOINT}/${jobId}`;
  const { status, html } = await fetchHtml(url, { getProxyUrl, logger });
  if (status !== 200) {
    throw new Error(`LinkedIn job detail request failed with HTTP ${status} for jobId ${jobId}`);
  }
  const detail = parseJobDetailHtml(html, jobId);
  if (!detail.title && !detail.description) {
    throw new Error(`Could not parse LinkedIn job details for jobId ${jobId}`);
  }
  return detail;
}

export async function searchLinkedInJobs({
  keywords = 'software engineer',
  location = 'United States',
  datePosted = '',
  jobType = '',
  experienceLevel = '',
  workplaceType = '',
  maxItems = 10,
  includeDescription = false,
  getProxyUrl,
  logger,
} = {}) {
  const limit = Math.max(1, Math.min(1000, Number(maxItems) || 10));
  const seen = new Set();
  const collected = [];
  let start = 0;
  let emptyPages = 0;

  while (collected.length < limit && start < 1000 && emptyPages < 2) {
    if (start > 0) {
      await sleep(350 + Math.floor(Math.random() * 300));
    }
    const url = buildSearchUrl({
      keywords,
      location,
      datePosted,
      jobType,
      experienceLevel,
      workplaceType,
      start,
    });

    const { status, html } = await fetchHtml(url, { getProxyUrl, logger });
    if (status !== 200) {
      logger?.warning?.(`Stopping search pagination at start=${start} due to HTTP ${status}`);
      break;
    }

    const pageJobs = parseSearchHtml(html);
    if (pageJobs.length === 0) {
      emptyPages += 1;
      start += 10;
      continue;
    }

    let addedThisPage = 0;
    for (const job of pageJobs) {
      if (seen.has(job.jobId)) continue;
      seen.add(job.jobId);
      collected.push(job);
      addedThisPage += 1;
      if (collected.length >= limit) break;
    }

    if (addedThisPage === 0) {
      emptyPages += 1;
    } else {
      emptyPages = 0;
    }
    start += pageJobs.length;
  }

  let detailsFetched = 0;
  if (includeDescription && collected.length > 0) {
    for (let i = 0; i < collected.length; i++) {
      if (i > 0) {
        await sleep(450 + Math.floor(Math.random() * 350));
      }
      const base = collected[i];
      try {
        const detail = await getLinkedInJobDetails(base.jobId, { getProxyUrl, logger });
        collected[i] = {
          ...base,
          title: detail.title || base.title,
          company: detail.company || base.company,
          companyUrl: detail.companyUrl || base.companyUrl,
          location: detail.location || base.location,
          postedAt: base.postedAt || detail.postedAt,
          salary: detail.salary || base.salary,
          employmentType: detail.employmentType,
          seniorityLevel: detail.seniorityLevel,
          jobFunction: detail.jobFunction,
          industries: detail.industries,
          applicantsCount: detail.applicantsCount,
          description: detail.description,
          scrapedAt: detail.scrapedAt,
        };
        detailsFetched += 1;
      } catch (err) {
        logger?.warning?.(`Detail fetch skipped for jobId ${base.jobId}: ${err.message}`);
      }
    }
  }

  return {
    jobs: collected,
    detailsFetched,
  };
}
