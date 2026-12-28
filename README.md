# LinkedIn Jobs Scraper & MCP Server

[![Glama MCP Server](https://glama.ai/mcp/servers/JackPT79/linkedin-jobs-scraper-mcp/badge)](https://glama.ai/mcp/servers/JackPT79/linkedin-jobs-scraper-mcp)
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-jackpt79-linkedin-jobs-scraper-mcp-9ddb5a36/badge.svg)](https://www.tensorblock.co/mcp/servers/github-jackpt79-linkedin-jobs-scraper-mcp-9ddb5a36)


Fast, lightweight **LinkedIn Jobs Scraper** and **Standby MCP Server** for AI agents, recruiting workflows, job boards, and market intelligence pipelines.

Scrapes public LinkedIn job postings directly via LinkedIn's lightweight guest HTML endpoints (~30 KB per page) — **no LinkedIn login, no cookies, and no headless Chrome overhead**. Runs in two modes out of the box:

- **Standard Apify Actor (Batch Mode):** Collect up to 1,000 structured LinkedIn job listings per run with filters for role, location, recency, job type, experience level, and remote/hybrid/on-site workplace type.
- **Standby MCP Server (Real-Time AI Agent Mode):** Connect Claude, Cursor, Windsurf, or any Streamable HTTP MCP client directly to `https://nickatnite79--linkedin-jobs-scraper-mcp.apify.actor/mcp` for sub-second live job searches and full job description lookups.

---

## Key Features

- **Zero browser bloat:** Pure HTTP + Cheerio HTML parsing — runs in 512 MB RAM and returns results in under 1 second per page.
- **No login or cookies required:** Uses public LinkedIn Jobs guest endpoints with automatic exponential backoff and optional Apify Proxy support for large batch runs.
- **Full LinkedIn filter support:** Filter by `keywords`, `location`, `datePosted` (past 24h / week / month), `jobType`, `experienceLevel`, and `workplaceType` (on-site / remote / hybrid).
- **Optional full job details:** Enable `includeDescription` (or call `get_linkedin_job_details` via MCP) to extract the complete plain-text job description, seniority level, employment type, job function, industries, salary range (when listed), and applicant count.
- **Transparent Pay-Per-Event pricing:** No Actor start fee. Pay only for the job listings and detail lookups you actually receive, with 10% / 20% / 30% Apify Store tier discounts.

---

## Connect as a Standby MCP Server (Claude, Cursor, AI Agents)

Add this to your MCP client configuration (Cursor `mcp.json`, Claude Desktop, or any Streamable HTTP MCP client):

```json
{
  "mcpServers": {
    "linkedin-jobs": {
      "url": "https://nickatnite79--linkedin-jobs-scraper-mcp.apify.actor/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_APIFY_TOKEN"
      }
    }
  }
}
```

### Available MCP Tools

| Tool | Description |
| --- | --- |
| `search_linkedin_jobs` | Search public LinkedIn job postings by keywords, location, date posted, job type, experience level, and workplace type. Returns structured listings (and optional full descriptions). |
| `get_linkedin_job_details` | Fetch the full description, seniority level, employment type, job function, industries, salary range, and applicant count for a single LinkedIn `jobId` or job URL. |

---

## Standard Actor Input

| Field | Type | Default | Description |
| --- | --- | --- | --- |
| `keywords` | string | `"software engineer"` | Job title, skills, or company name to search for. |
| `location` | string | `"United States"` | City, state, country, or region filter. |
| `datePosted` | enum | `""` | `""` (Any time), `"past-24h"`, `"past-week"`, or `"past-month"`. |
| `jobType` | enum | `""` | `""` (Any), `"full-time"`, `"part-time"`, `"contract"`, `"temporary"`, or `"internship"`. |
| `experienceLevel` | enum | `""` | `""` (Any), `"internship"`, `"entry"`, `"associate"`, `"mid-senior"`, `"director"`, or `"executive"`. |
| `workplaceType` | enum | `""` | `""` (Any), `"on-site"`, `"remote"`, or `"hybrid"`. |
| `maxItems` | integer | `10` | Maximum unique job listings to collect (1–1000). |
| `includeDescription` | boolean | `false` | When `true`, fetches each job's detail page for full description and criteria. |
| `proxyConfiguration` | object | disabled | Optional Apify Proxy configuration for large batch scrapes. |

### Example Input

```json
{
  "keywords": "software engineer",
  "location": "United States",
  "datePosted": "past-week",
  "workplaceType": "remote",
  "maxItems": 25,
  "includeDescription": false
}
```

---

## Sample Output

### Search Listing Item (`includeDescription: false`)

```json
{
  "jobId": "4455904267",
  "title": "Software Development Engineer, AWS IAM Distributed Database System",
  "company": "Amazon Web Services (AWS)",
  "companyUrl": "https://www.linkedin.com/company/amazon-web-services",
  "location": "Seattle, WA",
  "postedAt": "2026-12-09",
  "jobUrl": "https://www.linkedin.com/jobs/view/4455904267/",
  "salary": null,
  "employmentType": null,
  "seniorityLevel": null,
  "jobFunction": null,
  "industries": null,
  "applicantsCount": null,
  "description": null,
  "scrapedAt": "2026-12-27T00:59:51.383Z"
}
```

### Full Job Detail Item (`includeDescription: true` or `get_linkedin_job_details`)

```json
{
  "jobId": "4455904267",
  "title": "Software Development Engineer, AWS IAM Distributed Database System",
  "company": "Amazon Web Services (AWS)",
  "companyUrl": "https://www.linkedin.com/company/amazon-web-services",
  "location": "Seattle, WA",
  "postedAt": "2 weeks ago",
  "jobUrl": "https://www.linkedin.com/jobs/view/4455904267/",
  "salary": null,
  "employmentType": "Full-time",
  "seniorityLevel": "Mid-Senior level",
  "jobFunction": null,
  "industries": "IT Services and IT Consulting",
  "applicantsCount": "26 applicants",
  "description": "Description\n\nThe Amazon Web Services (AWS) Identity team builds, operates, and innovates the identity, authentication, and authorization stack for the AWS cloud...",
  "scrapedAt": "2026-12-27T00:59:52.734Z"
}
```

---

## Pricing (Pay-Per-Event)

No Actor start fee — you only pay for returned results:

| Event | Free | Bronze (-10%) | Silver (-20%) | Gold+ (-30%) | Description |
| --- | --- | --- | --- | --- | --- |
| `job-result` | **$0.0008** ($0.80 / 1,000) | $0.00072 | $0.00064 | $0.00056 | One LinkedIn job listing returned in batch or MCP search. |
| `job-detail` | **$0.001** ($1.00 / 1,000) | $0.0009 | $0.0008 | $0.0007 | One full LinkedIn job detail lookup (`includeDescription: true` or `get_linkedin_job_details`). |

---

## Related Hiring & Career Actors

- [Job Link & Status Checker (Closed & Expired, Workday & iCIMS)](https://apify.com/nickatnite79/job-status-checker) — Verify whether job posting URLs are still open or closed/expired.
- [UK Visa Sponsor Licence Verifier MCP](https://apify.com/nickatnite79/uk-visa-sponsor-licence-verifier-mcp) — Verify UK employer Home Office visa sponsorship licences and A/B ratings via Standby MCP or batch runs.
