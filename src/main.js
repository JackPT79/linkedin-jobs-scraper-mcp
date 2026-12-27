import { Actor, log } from 'apify';
import { JOB_DETAIL_EVENT, JOB_RESULT_EVENT, chargeEvent } from './billing.js';
import { searchLinkedInJobs } from './linkedin.js';
import { startStandby } from './standby.js';

await Actor.init();

const STANDBY_IDLE_MS = Number(process.env.STANDBY_IDLE_SECS || 240) * 1000;

async function buildProxyGetter(proxyConfigInput) {
  if (!proxyConfigInput) return undefined;
  const hasProxy = Boolean(
    proxyConfigInput.useApifyProxy
    || (Array.isArray(proxyConfigInput.proxyUrls) && proxyConfigInput.proxyUrls.length > 0),
  );
  if (!hasProxy) return undefined;
  try {
    const proxyConfig = await Actor.createProxyConfiguration(proxyConfigInput);
    if (!proxyConfig) return undefined;
    return () => proxyConfig.newUrl();
  } catch (err) {
    log.warning(`Proxy configuration unavailable (${err.message}); falling back to direct requests.`);
    return undefined;
  }
}

if (process.env.APIFY_META_ORIGIN === 'STANDBY') {
  const port = Number(
    process.env.ACTOR_STANDBY_PORT
    || process.env.APIFY_STANDBY_PORT
    || process.env.APIFY_CONTAINER_PORT
    || 8080,
  );
  let server;
  let closing = false;

  const shutdown = async (reason) => {
    if (closing) return;
    closing = true;
    log.info(`Standby shutting down: ${reason}`);
    server?.close();
    await Actor.exit({ statusMessage: `Standby stopped: ${reason}` });
  };

  Actor.on('aborting', () => shutdown('aborting'));
  Actor.on('migrating', () => shutdown('migrating'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));

  server = await startStandby({
    charge: chargeEvent,
    logger: log,
    port,
    idleMs: STANDBY_IDLE_MS,
    onIdle: () => shutdown('idle'),
  });
} else {
  let rawInput = {};
  try {
    rawInput = (await Actor.getInput()) || {};
  } catch (err) {
    log.warning(`Could not read input (${err.message}); using defaults.`);
  }

  const input = {
    keywords: typeof rawInput.keywords === 'string' && rawInput.keywords.trim()
      ? rawInput.keywords.trim()
      : 'software engineer',
    location: typeof rawInput.location === 'string' ? rawInput.location.trim() : 'United States',
    datePosted: typeof rawInput.datePosted === 'string' ? rawInput.datePosted : '',
    jobType: typeof rawInput.jobType === 'string' ? rawInput.jobType : '',
    experienceLevel: typeof rawInput.experienceLevel === 'string' ? rawInput.experienceLevel : '',
    workplaceType: typeof rawInput.workplaceType === 'string' ? rawInput.workplaceType : '',
    maxItems: Math.max(1, Math.min(1000, Number(rawInput.maxItems) || 10)),
    includeDescription: Boolean(rawInput.includeDescription),
    proxyConfiguration: rawInput.proxyConfiguration || null,
  };

  const getProxyUrl = await buildProxyGetter(input.proxyConfiguration);

  log.info(`Searching LinkedIn jobs: keywords="${input.keywords}", location="${input.location}", maxItems=${input.maxItems}, includeDescription=${input.includeDescription}`);

  const { jobs, detailsFetched } = await searchLinkedInJobs({
    ...input,
    getProxyUrl,
    logger: log,
  });

  if (jobs.length > 0) {
    await Actor.pushData(jobs);
    await chargeEvent(JOB_RESULT_EVENT, jobs.length);
  }
  if (detailsFetched > 0) {
    await chargeEvent(JOB_DETAIL_EVENT, detailsFetched);
  }

  const msg = `Scraped ${jobs.length} LinkedIn jobs (${detailsFetched} full details) for "${input.keywords}" in "${input.location}".`;
  log.info(msg);
  await Actor.exit({ statusMessage: msg });
}
