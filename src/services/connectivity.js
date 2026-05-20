const axios = require('axios');
const cheerio = require('cheerio');
const logger = require('../utils/logger');
const { URL } = require('url');
const fs = require('fs');

/**
 * Perform a specific "Pulse" check sequence:
 * 1. Homepage (Fail fast if down)
 * 2. robots.txt validation
 * 3. sitemap.xml validation
 * 4. Industries page (/ja/industries) -> extract report link
 * 5. Report page -> JSON-LD validation
 *
 * @param {string} baseUrl - The base URL to check
 * @returns {Promise<Object>} The results of the pulse sequence
 */
async function checkConnectivity(baseUrl, runConfig = { pages: true, seo: true, form: true }) {
  const result = {
    url: baseUrl,
    homepage: { passed: false, status: null, error: null },
    robots: { passed: !runConfig.seo, error: runConfig.seo ? null : 'Skipped' },
    sitemap: { passed: !runConfig.seo, error: runConfig.seo ? null : 'Skipped' },
    industries: { passed: false, extractedLink: null, error: null },
    reportSchema: { passed: !runConfig.seo, urlChecked: null, error: runConfig.seo ? null : 'Skipped' },
    sampleReport: { passed: !runConfig.form, urlChecked: null, error: runConfig.form ? null : 'Skipped' }
  };

  try {
    const parsedBase = new URL(baseUrl);
    const hostUrl = `${parsedBase.protocol}//${parsedBase.host}`;

    // 1. Homepage Check
    logger.info(`[Pulse] Checking homepage: ${baseUrl}`);
    let response;
    try {
      response = await axios.get(baseUrl, {
        timeout: 15000,
        validateStatus: false,
        headers: { 'Referer': hostUrl },
        beforeRedirect: (options) => { options.headers.Referer = hostUrl; }
      });
      result.homepage.status = response.status;
      if (response.status === 200) {
        result.homepage.passed = true;
      } else {
        result.homepage.error = `HTTP Status ${response.status}`;
      }
    } catch (err) {
      result.homepage.error = `Connection failed: ${err.message}`;
    }

    // Fail fast if homepage is not up
    if (!result.homepage.passed) {
      logger.error(`[Pulse] Homepage down for ${baseUrl}. Aborting further pulse checks.`);
      return result;
    }

    // 2. Robots.txt Check
    if (runConfig.seo) {
      const robotsUrl = `${hostUrl}/robots.txt`;
      logger.info(`[Pulse] Checking robots.txt: ${robotsUrl}`);
      try {
        const robotsResponse = await axios.get(robotsUrl, { timeout: 10000, validateStatus: false, headers: { 'Referer': hostUrl }, beforeRedirect: (options) => { options.headers.Referer = hostUrl; } });
        if (robotsResponse.status === 200) {
          const robotsText = robotsResponse.data;
          // Dynamically check using regex to allow for whitespace variations
          const sitemapRegex = new RegExp(`Sitemap:\\s*${hostUrl}/sitemap\\.xml`, 'i');

          if (robotsText && typeof robotsText === 'string' && sitemapRegex.test(robotsText)) {
            result.robots.passed = true;
          } else {
            result.robots.error = `Missing or incorrect Sitemap declaration natively in robots.txt`;
            result.robots.passed = false;
          }
        } else if (robotsResponse.status === 404) {
          result.robots.error = `robots.txt missing (HTTP 404)`;
          result.robots.passed = false;
        } else {
          result.robots.error = `HTTP ${robotsResponse.status}`;
        }
      } catch (err) {
        result.robots.error = `Error: ${err.message}`;
      }
    }

    // 3. Sitemap Check
    if (runConfig.seo) {
      const sitemapUrl = `${hostUrl}/sitemap.xml`;
      logger.info(`[Pulse] Checking sitemap.xml: ${sitemapUrl}`);
      try {
        const sitemapResponse = await axios.get(sitemapUrl, { timeout: 10000, validateStatus: false, headers: { 'Referer': hostUrl }, beforeRedirect: (options) => { options.headers.Referer = hostUrl; } });
        if (sitemapResponse.status === 200) {
          const sitemapText = typeof sitemapResponse.data === 'string' ? sitemapResponse.data : JSON.stringify(sitemapResponse.data);

          const requiredSubmaps = [
            `${hostUrl}/static/sitemap.xml`,
            `${hostUrl}/industries/sitemap.xml`,
            `${hostUrl}/reports/sitemap/0.xml`
          ];

          const missingSitemaps = [];

          requiredSubmaps.forEach(url => {
            // Securely evaluate if the precise `<loc>` tag structurally encodes the sub-sitemap dynamically
            if (!sitemapText.includes(`<loc>${url}</loc>`)) {
              missingSitemaps.push(new URL(url).pathname); // Extracting just path for cleaner Slack printout
            }
          });

          if (missingSitemaps.length === 0) {
            result.sitemap.passed = true;
          } else {
            result.sitemap.passed = false;
            result.sitemap.error = `Missing ` < loc > ` architecture sequentially for: ${missingSitemaps.join(', ')}`;
          }
        } else {
          result.sitemap.error = `HTTP ${sitemapResponse.status}`;
        }
      } catch (err) {
        result.sitemap.error = `Error: ${err.message}`;
      }
    }

    // 4. Industries Page Check & Link Extraction
    const industriesUrl = `${hostUrl}/industries`;
    logger.info(`[Pulse] Checking industries page: ${industriesUrl}`);
    try {
      const indResponse = await axios.get(industriesUrl, { timeout: 15000, validateStatus: false, headers: { 'Referer': hostUrl }, beforeRedirect: (options) => { options.headers.Referer = hostUrl; } });
      if (indResponse.status === 200) {
        const $ = cheerio.load(indResponse.data);
        // Look for any link starting with /reports/ since the h2 wrapper might not be present or rendered
        const firstReportLink = $('a[href^="/reports/"]').first().attr('href');

        if (firstReportLink) {
          result.industries.extractedLink = firstReportLink;
          result.industries.passed = true;
        } else {
          result.industries.error = 'Could not find any link starting with "/reports/" on the industries page.';
        }
      } else {
        result.industries.error = `HTTP ${indResponse.status}`;
      }
    } catch (err) {
      result.industries.error = `Error fetching industries page: ${err.message}`;
    }

    // 5. Report Page Schema Check
    if (result.industries.passed && result.industries.extractedLink) {
      // Resolve the report URL (it might be relative or absolute)
      let reportUrl;
      try {
        reportUrl = new URL(result.industries.extractedLink, hostUrl).href;
        result.reportSchema.urlChecked = reportUrl;

        logger.info(`[Pulse] Checking parsed report URL for Schema: ${reportUrl}`);
        const reportResponse = await axios.get(reportUrl, { timeout: 15000, validateStatus: false, headers: { 'Referer': hostUrl }, beforeRedirect: (options) => { options.headers.Referer = hostUrl; } });
        if (reportResponse.status === 200) {
          const rawData = reportResponse.data;

          // Next.js might render JSON-LD directly into HTML or inside a Javascript payload (like __next_f.push)
          // We check the raw response string for the mime type and schema domain definition.
          if (runConfig.seo) {
            const hasJsonLdMime = rawData.includes('application/ld+json');
            const hasSchemaOrg = rawData.includes('schema.org');

            if (hasJsonLdMime && hasSchemaOrg) {
              result.reportSchema.passed = true;
            } else {
              result.reportSchema.error = 'No JSON-LD Schema.org data found in the report page payload.';
            }
          }

          // Step 6: Extract and fetch sample-report link
          if (runConfig.form) {
            const cheerio = require('cheerio'); // Load cheerio if not already loaded globally
            const $ = cheerio.load(rawData);
            const sampleReportPath = $('a[href$="/sample-report"]').first().attr('href')
              || $('a[href*="/sample-report"]').first().attr('href');

            if (sampleReportPath) {
              let sampleUrl;
              try {
                sampleUrl = new URL(sampleReportPath, hostUrl).href;
                result.sampleReport.urlChecked = sampleUrl;

                logger.info(`[Pulse] Checking sample report page: ${sampleUrl}`);
                const sampleResponse = await axios.get(sampleUrl, { timeout: 15000, validateStatus: false, headers: { 'Referer': hostUrl }, beforeRedirect: (options) => { options.headers.Referer = hostUrl; } });
                if (sampleResponse.status === 200) {
                  result.sampleReport.passed = true;
                } else {
                  result.sampleReport.error = `HTTP ${sampleResponse.status} on sample report page.`;
                }
              } catch (err) {
                result.sampleReport.error = `Error checking sample report page: ${err.message}`;
              }
            } else {
              result.sampleReport.error = 'Could not find a link containing "/sample-report" on the report page.';
            }
          }

        } else {
          result.reportSchema.error = `HTTP ${reportResponse.status} on report page.`;
          // Automatically fail sample report if report page is down
          result.sampleReport.error = `Skipped because report page failed with HTTP ${reportResponse.status}.`;
        }
      } catch (err) {
        result.reportSchema.error = `Error checking report page: ${err.message}`;
        result.sampleReport.error = `Skipped because report page check errored.`;
      }
    } else {
      result.reportSchema.error = 'Skipped schema check because industries page failed to provide a link.';
      result.sampleReport.error = 'Skipped because schema check was skipped.';
    }

  } catch (error) {
    logger.error(`[Pulse] Unhandled error for ${baseUrl}: ${error.message}`);
    if (!result.homepage.error) {
      result.homepage.error = `Unexpected error: ${error.message}`;
    }
  }

  return result;
}

module.exports = {
  checkConnectivity
};
