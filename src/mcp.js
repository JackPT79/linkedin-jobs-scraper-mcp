import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { JOB_DETAIL_EVENT, JOB_RESULT_EVENT } from './billing.js';
import { getLinkedInJobDetails, searchLinkedInJobs } from './linkedin.js';

export const SERVER_INFO = {
  name: 'linkedin-jobs-scraper-mcp',
  version: '1.0.0',
};

export const TOOL_NAMES = ['search_linkedin_jobs', 'get_linkedin_job_details'];

export function createMcpServer({ charge, getProxyUrl, logger } = {}) {
  const server = new McpServer({
    name: SERVER_INFO.name,
    version: SERVER_INFO.version,
  });

  server.tool(
    'search_linkedin_jobs',
    'Search public LinkedIn job postings by role, skills, company, location, date posted, job type, experience level, and workplace setting (remote/hybrid/on-site). Returns structured job listings without requiring login. Optionally fetches full job descriptions and criteria.',
    {
      keywords: z.string().default('software engineer').describe('Job title, skills, or company name to search for.'),
      location: z.string().default('United States').describe('City, state, country, or region filter.'),
      datePosted: z.enum(['', 'past-24h', 'past-week', 'past-month']).default('').describe('Recency filter.'),
      jobType: z.enum(['', 'full-time', 'part-time', 'contract', 'temporary', 'internship']).default('').describe('Employment contract type.'),
      experienceLevel: z.enum(['', 'internship', 'entry', 'associate', 'mid-senior', 'director', 'executive']).default('').describe('Seniority level filter.'),
      workplaceType: z.enum(['', 'on-site', 'remote', 'hybrid']).default('').describe('Workplace arrangement filter.'),
      maxItems: z.number().int().min(1).max(100).default(10).describe('Maximum number of jobs to return (1-100).'),
      includeDescription: z.boolean().default(false).describe('Fetch full job description, salary range, seniority, and criteria for each job.'),
    },
    async (args) => {
      try {
        const { jobs, detailsFetched } = await searchLinkedInJobs({
          ...args,
          getProxyUrl,
          logger,
        });

        if (charge && jobs.length > 0) {
          await charge(JOB_RESULT_EVENT, jobs.length);
        }
        if (charge && detailsFetched > 0) {
          await charge(JOB_DETAIL_EVENT, detailsFetched);
        }

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  query: {
                    keywords: args.keywords,
                    location: args.location,
                    datePosted: args.datePosted || null,
                    jobType: args.jobType || null,
                    experienceLevel: args.experienceLevel || null,
                    workplaceType: args.workplaceType || null,
                  },
                  count: jobs.length,
                  detailsFetched,
                  jobs,
                },
                null,
                2,
              ),
            },
          ],
        };
      } catch (err) {
        return {
          isError: true,
          content: [{ type: 'text', text: `LinkedIn job search failed: ${err.message}` }],
        };
      }
    },
  );

  server.tool(
    'get_linkedin_job_details',
    'Fetch the full details of a specific public LinkedIn job posting by numeric jobId or LinkedIn job URL. Returns full job description, salary range (when listed), seniority level, employment type, job function, industries, and applicant count.',
    {
      jobId: z.string().min(1).describe('Numeric LinkedIn job ID (e.g. "4455904267") or full LinkedIn job URL.'),
    },
    async ({ jobId }) => {
      try {
        const job = await getLinkedInJobDetails(jobId, { getProxyUrl, logger });
        if (charge) {
          await charge(JOB_DETAIL_EVENT, 1);
        }
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(job, null, 2),
            },
          ],
        };
      } catch (err) {
        return {
          isError: true,
          content: [{ type: 'text', text: `LinkedIn job detail lookup failed: ${err.message}` }],
        };
      }
    },
  );

  return server;
}
