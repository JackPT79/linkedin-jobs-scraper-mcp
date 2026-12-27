import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  buildSearchUrl,
  extractJobId,
  getLinkedInJobDetails,
  searchLinkedInJobs,
} from '../src/linkedin.js';

let sampledJobId = '';

test('unit: extractJobId and buildSearchUrl', () => {
  assert.equal(extractJobId('4455904267'), '4455904267');
  assert.equal(extractJobId('https://www.linkedin.com/jobs/view/software-engineer-4455904267/?trk=foo'), '4455904267');
  assert.equal(extractJobId('urn:li:jobPosting:4455904267'), '4455904267');

  const url = buildSearchUrl({
    keywords: 'software engineer',
    location: 'United States',
    datePosted: 'past-week',
    jobType: 'full-time',
    experienceLevel: 'mid-senior',
    workplaceType: 'remote',
    start: 10,
  });
  assert.match(url, /f_TPR=r604800/);
  assert.match(url, /f_JT=F/);
  assert.match(url, /f_E=4/);
  assert.match(url, /f_WT=2/);
  assert.match(url, /start=10/);
});

test('live: searchLinkedInJobs returns >= 5 real jobs', async () => {
  const { jobs } = await searchLinkedInJobs({
    keywords: 'software engineer',
    location: 'United States',
    maxItems: 8,
    includeDescription: false,
  });
  assert.ok(jobs.length >= 5, `Expected >= 5 jobs, got ${jobs.length}`);
  for (const job of jobs) {
    assert.match(job.jobId, /^\d+$/);
    assert.ok(job.title.length > 0);
    assert.ok(job.company.length > 0);
    assert.ok(job.location.length > 0);
    assert.equal(job.jobUrl, `https://www.linkedin.com/jobs/view/${job.jobId}/`);
  }
  sampledJobId = jobs[0].jobId;
  console.log('SAMPLE_SEARCH_JOB:', JSON.stringify(jobs[0]));
});

test('live: getLinkedInJobDetails returns full description and criteria', async () => {
  assert.ok(sampledJobId, 'Need sampledJobId from search test');
  await new Promise((r) => setTimeout(r, 1200));
  const detail = await getLinkedInJobDetails(sampledJobId);
  assert.equal(detail.jobId, sampledJobId);
  assert.ok(detail.title.length > 0);
  assert.ok(detail.description && detail.description.length > 100, 'Expected non-empty job description');
  assert.ok(detail.employmentType || detail.seniorityLevel, 'Expected criteria fields');
  console.log('SAMPLE_DETAIL_JOB:', JSON.stringify({
    ...detail,
    description: detail.description.slice(0, 260) + '...',
  }));
});

test('local standard Actor run (src/main.js) exits 0 and writes dataset JSON', async () => {
  await new Promise((r) => setTimeout(r, 1200));
  const storageDir = mkdtempSync(join(tmpdir(), 'li-actor-run-'));
  try {
    const kvDir = join(storageDir, 'key_value_stores', 'default');
    mkdirSync(kvDir, { recursive: true });
    writeFileSync(
      join(kvDir, 'INPUT.json'),
      JSON.stringify({
        keywords: 'product manager',
        location: 'United States',
        maxItems: 5,
        includeDescription: false,
      }),
    );

    const exitCode = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['src/main.js'], {
        cwd: process.cwd(),
        env: {
          ...process.env,
          CRAWLEE_STORAGE_DIR: storageDir,
          APIFY_LOCAL_STORAGE_DIR: storageDir,
          APIFY_META_ORIGIN: 'API',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let out = '';
      child.stdout.on('data', (d) => { out += d.toString(); });
      child.stderr.on('data', (d) => { out += d.toString(); });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code !== 0) console.error('main.js output:', out);
        resolve(code);
      });
    });

    assert.equal(exitCode, 0);
    const dsDir = join(storageDir, 'datasets', 'default');
    const files = readdirSync(dsDir).filter((f) => f.endsWith('.json') && f !== '__metadata__.json');
    assert.ok(files.length >= 5, `Expected >= 5 dataset files, got ${files.length}`);
    const first = JSON.parse(readFileSync(join(dsDir, files[0]), 'utf8'));
    assert.ok(first.jobId && first.title && first.company && first.jobUrl);
  } finally {
    rmSync(storageDir, { recursive: true, force: true });
  }
});

test('local Standby MCP server (GET / + POST /mcp initialize, tools/list, tools/call)', async () => {
  await new Promise((r) => setTimeout(r, 1200));
  const port = 18000 + Math.floor(Math.random() * 1000);
  const storageDir = mkdtempSync(join(tmpdir(), 'li-standby-'));
  const child = spawn(process.execPath, ['src/main.js'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      CRAWLEE_STORAGE_DIR: storageDir,
      APIFY_LOCAL_STORAGE_DIR: storageDir,
      APIFY_META_ORIGIN: 'STANDBY',
      ACTOR_STANDBY_PORT: String(port),
      STANDBY_IDLE_SECS: '30',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    // Wait for server readiness
    let ready = false;
    for (let i = 0; i < 40; i++) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/`, {
          headers: { 'x-apify-container-server-readiness-probe': '1' },
        });
        if (res.status === 200) {
          ready = true;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.ok(ready, 'Standby server did not become ready');

    // GET / JSON info
    const infoRes = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(infoRes.status, 200);
    const info = await infoRes.json();
    assert.equal(info.status, 'ready');
    assert.deepEqual(info.tools, ['search_linkedin_jobs', 'get_linkedin_job_details']);

    // MCP initialize
    const initRes = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'test-client', version: '1.0.0' },
        },
      }),
    });
    assert.equal(initRes.status, 200);
    const initJson = await initRes.json();
    assert.equal(initJson.result.serverInfo.name, 'linkedin-jobs-scraper-mcp');

    // MCP tools/list
    const listRes = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
    });
    assert.equal(listRes.status, 200);
    const listJson = await listRes.json();
    const toolNames = listJson.result.tools.map((t) => t.name);
    assert.ok(toolNames.includes('search_linkedin_jobs'));
    assert.ok(toolNames.includes('get_linkedin_job_details'));

    // MCP tools/call search_linkedin_jobs (timed)
    const t0 = Date.now();
    const callRes = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'search_linkedin_jobs',
          arguments: { keywords: 'data engineer', location: 'United States', maxItems: 5 },
        },
      }),
    });
    const elapsedMs = Date.now() - t0;
    assert.equal(callRes.status, 200);
    const callJson = await callRes.json();
    const payload = JSON.parse(callJson.result.content[0].text);
    assert.ok(payload.count >= 3, `Expected >= 3 jobs from MCP search, got ${payload.count}`);
    console.log(`MCP search_linkedin_jobs returned ${payload.count} jobs in ${elapsedMs}ms`);

    // MCP tools/call get_linkedin_job_details
    await new Promise((r) => setTimeout(r, 1200));
    const t1 = Date.now();
    const detailCallRes = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'get_linkedin_job_details',
          arguments: { jobId: payload.jobs[0].jobId },
        },
      }),
    });
    const detailElapsedMs = Date.now() - t1;
    assert.equal(detailCallRes.status, 200);
    const detailCallJson = await detailCallRes.json();
    const detailPayload = JSON.parse(detailCallJson.result.content[0].text);
    assert.equal(detailPayload.jobId, payload.jobs[0].jobId);
    assert.ok(detailPayload.description && detailPayload.description.length > 50);
    console.log(`MCP get_linkedin_job_details returned ${detailPayload.description.length} chars in ${detailElapsedMs}ms`);
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => child.once('close', r));
    rmSync(storageDir, { recursive: true, force: true });
  }
});

test('local stdio MCP server (src/stdio.js) initialize + tools/list', async () => {
  const child = spawn(process.execPath, ['src/stdio.js'], {
    cwd: process.cwd(),
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  try {
    const lines = [];
    let buf = '';
    child.stdout.on('data', (chunk) => {
      buf += chunk.toString();
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (line) lines.push(JSON.parse(line));
      }
    });

    child.stdin.write(JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'stdio-test', version: '1.0.0' },
      },
    }) + '\n');
    child.stdin.write(JSON.stringify({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list',
      params: {},
    }) + '\n');

    for (let i = 0; i < 40 && lines.length < 2; i++) {
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(lines.length, 2);
    assert.equal(lines[0].result.serverInfo.name, 'linkedin-jobs-scraper-mcp');
    const names = lines[1].result.tools.map((t) => t.name);
    assert.deepEqual(names.sort(), ['get_linkedin_job_details', 'search_linkedin_jobs']);
  } finally {
    child.stdin.end();
    child.kill('SIGTERM');
    await new Promise((r) => child.once('close', r));
  }
});
