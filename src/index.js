require("dotenv").config();
const fs = require("fs");
const path = require("path");
const cron = require("node-cron");
const logger = require("./utils/logger");
const { checkConnectivity } = require("./services/connectivity");
const { checkUserExperience } = require("./services/browser");
const { sendNotification } = require("./services/notifier");
const { shouldRun } = require("./utils/scheduler");

let isRunning = false;

// The asynchronous runner that executes the checks against the sites
async function executeChecks(overrides, isAutomated) {
  if (isRunning) {
    logger.warn("Execution skipped: The automation bot is currently actively processing a previous queue.");
    return;
  }
  isRunning = true;

  try {
    // Load sites configuration freshly every tick so config updates apply instantly
    const configPath = path.join(__dirname, "../config/sites.json");
    const infraPath = path.join(__dirname, "../config/infrastructure.json");
    let sites = [];
    let infrastructureNodes = [];
    try {
      sites = JSON.parse(fs.readFileSync(configPath, "utf8"));
      if (fs.existsSync(infraPath)) {
        infrastructureNodes = JSON.parse(fs.readFileSync(infraPath, "utf8"));
      }
    } catch (err) {
      logger.error(`Failed to selectively load json manifests: ${err.message}`);
      return; // gracefully exit this tick
    }

    const errors = [];
    const systemMetrics = [];
    const cfMetrics = [];

    // --- PHASE 1: EC2 & RDS Infrastructure Hardware Checks ---
    for (const node of infrastructureNodes) {
      let runInfra = false;
      if (overrides.all || overrides.infra) {
        runInfra = true;
      } else if (isAutomated && node.cron && shouldRun(node.cron)) {
        runInfra = true;
      }

      if (!runInfra) {
        continue;
      }
      logger.info(`Evaluating Hardware Health for [${node.name}]...`);
      const { inspectInfrastructure } = require('./services/infrastructure');

      const health = await inspectInfrastructure(node);
      if (!health.passed) {
        errors.push({ url: `SERVER [${node.name}]`, message: health.error || "Critical Infrastructure Anomaly Detected" });
        if (health.data?.rawString) systemMetrics.push(`*💻 ${node.name}*: ${health.data.rawString}`);
      } else {
        logger.info(`[SERVER OK] ${node.name} securely passed: ${health.data?.rawString}`);
        if (health.data?.rawString) systemMetrics.push(`*💻 ${node.name}*: ${health.data.rawString}`);
      }
    }

    // --- PHASE 2: Web Publisher Checks ---
    // Loop through sites to run test modules dynamically
    for (const site of sites) {
      // 1. Check Master Scheduler Switch
      if (isAutomated && site.check) {
        if (!shouldRun(site.check)) {
          // Commenting out the skip log so it doesn't spam the console every 60 seconds linearly!
          continue;
        }
      }

      logger.info(`Validating orchestration for: ${site.name} (${site.url})`);

      // 2. Evaluate component-level scheduling conditionally merging with manual CLI overrides
      const runConfig = {
        pages: overrides.all || overrides.pages || (isAutomated && site.cron?.pages ? shouldRun(site.cron.pages) : false),
        seo: overrides.all || overrides.seo || (isAutomated && site.cron?.seo ? shouldRun(site.cron.seo) : false),
        form: overrides.all || overrides.form || (isAutomated && site.cron?.form ? shouldRun(site.cron.form) : false)
      };

      if (!runConfig.pages && !runConfig.seo && !runConfig.form) {
        logger.info(`[${site.name}] No sub-modules scheduled for execution right now. Transitioning.`);
        continue;
      }

      logger.info(`[${site.name} Scheduled Payload] PAGES=${runConfig.pages} | SEO=${runConfig.seo} | FORM=${runConfig.form}`);

      // Execute Pulse payload conditional logic
      logger.info(`Initiating Pulse payload Check for ${site.url}...`);
      const pulseResult = await checkConnectivity(site.url, runConfig);

      if (!pulseResult.homepage.passed) {
        errors.push({ url: site.url, message: `Homepage Check Failed: ${pulseResult.homepage.error}` });
        continue;
      }

      if (runConfig.seo && !pulseResult.robots.passed) {
        errors.push({ url: site.url, message: `Robots.txt Check Failed: ${pulseResult.robots.error}` });
      }
      if (runConfig.seo && !pulseResult.sitemap.passed) {
        errors.push({ url: site.url, message: `Sitemap.xml Check Failed: ${pulseResult.sitemap.error}` });
      }
      if ((runConfig.pages || runConfig.seo || runConfig.form) && !pulseResult.industries.passed) {
        errors.push({ url: site.url, message: `Industries Page Check Failed: ${pulseResult.industries.error}` });
      }
      if (runConfig.seo && !pulseResult.reportSchema.passed) {
        errors.push({ url: site.url, message: `Report Schema JSON-LD Check Failed: ${pulseResult.reportSchema.error}` });
      }
      if (runConfig.form && !pulseResult.sampleReport.passed) {
        errors.push({ url: site.url, message: `Sample Report Link Check Failed: ${pulseResult.sampleReport.error}` });
      }

      if (pulseResult.homepage.passed) {
        logger.info(`[SUCCESS] Pulse execution phase completed for ${site.url}`);
      }

      // Pass the extracted dynamic sample report URL into the site object for Playwright to use
      if (pulseResult.sampleReport?.passed && pulseResult.sampleReport?.urlChecked) {
        site.sampleReportUrl = pulseResult.sampleReport.urlChecked;
      }

      // Check Cloudflare Traffic Metrics
      if ((runConfig.pages || runConfig.seo || runConfig.form) && site.zoneId) {
        logger.info(`Running Cloudflare Traffic Analysis for ${site.url}...`);
        const { analyseTraffic } = require('./services/cloudflare');
        const cfResult = await analyseTraffic(site.zoneId, site.name);
        if (!cfResult.passed) {
          errors.push({ url: site.url, message: `Cloudflare Check Failed: ${cfResult.error}` });
        } else if (cfResult.report) {
          cfMetrics.push(cfResult.report);
        }
      }

      // 3. User Check (Playwright)
      if (runConfig.form) {
        logger.info(`Running User Check for ${site.url}...`);
        const userResult = await checkUserExperience(site);

        if (!userResult.rendering.passed) {
          errors.push({ url: site.url, message: `Rendering Check Failed: ${userResult.rendering.error}` });
        }
        if (!userResult.form.passed) {
          errors.push({ url: site.url, message: `Form Check Failed: ${userResult.form.error}` });
        }

        if (userResult.performance?.timeToInteractiveMs) {
          logger.info(`Performance for ${site.url}: ${userResult.performance.timeToInteractiveMs}ms`);
        }
      }
    }

    // 4. Alert Notification (Slack) -> Only if we actually surveyed anything!
    const infraRan = isAutomated ? infrastructureNodes.some(n => n.cron && shouldRun(n.cron)) : false;
    const sitesRan = isAutomated ? sites.some(s => shouldRun(s.check)) : false;

    if (!isAutomated || overrides.all || sitesRan || infraRan) {
      logger.info("Aggregating results and sending notification...");
      if (errors.length > 0) {
        logger.error(`Detected ${errors.length} issues during checks:`);
        errors.forEach((e) => logger.error(` - ${e.url ? e.url + ": " : ""}${e.message}`));
      }
      await sendNotification(errors, sites.length, systemMetrics, cfMetrics);
    }

  } catch (err) {
    logger.error(`Execution cycle mathematically failed: ${err.message}`);
  } finally {
    isRunning = false;
  }
}

function init() {
  const args = process.argv.slice(2);
  const isAutomated = args.length === 0;

  const overrides = {
    all: args.includes('--all'),
    pages: args.includes('--check=pages'),
    seo: args.includes('--check=seo'),
    form: args.includes('--check=form'),
    infra: args.includes('--check=infra')
  };

  if (isAutomated) {
    logger.info("Starting Automation Bot in Persistent Daemon Mode...");
    logger.info("The application is now actively monitoring sites.json schedules completely 24/7!");

    // Schedule heartbeat exactly every minute at the 0th second
    cron.schedule('* * * * *', async () => {
      await executeChecks(overrides, true);
    });
  } else {
    // One-shot execution
    logger.info(`[Engine State] One-shot Execution Boot | Overrides Triggered: ${args.join(', ')}`);
    executeChecks(overrides, false).then(() => {
      logger.info("Automation Bot Complete. Exiting.");
      process.exit(0);
    });
  }
}

init();
