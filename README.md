# Publisher Automation Bot

A self-contained, highly resilient infrastructure and UI testing daemon. This bot continuously tracks the health of our remote AWS infrastructure and mathematically verifies the SEO & UI states of 16 different publisher websites dynamically.

## What We Are Doing
We are computationally guaranteeing 100% uptime for all web networks. The bot monitors:
1. **Hardware Infrastructure**: Actively tracks CPU, RAM, Disk usage, and PM2 Application crashes across local Backend servers, remote UI servers, and RDS Databases.
2. **SEO Integrity**: Scans `robots.txt`, validates `sitemap.xml` XML structures, and explicitly verifies `JSON-LD Schema` data on Report Pages.
3. **User Experience (Playwright)**: Bootstraps headless Chromium to securely navigate Industries pages, extract Sample Report URLs, test dropdown renderings, and submit complex forms autonomously!
4. **Slack Aggregation**: Consolidates all metrics every hour. If everything passes, a Green system pulse is routed to standard tracking. If any metric inherently fails, a localized Red Error payload is fired dynamically to a dedicated fail channel.

## Alert Thresholds (When do we send failures?)

The daemon mathematically triggers a System Failure (routing dynamically to `SLACK_CHANNEL_ID_FAIL`) exactly when any of these threshold limits are physically crossed during an evaluation:

| Metric Target | Condition Triggering Alert | Description |
| :--- | :--- | :--- |
| **CPU Usage** | `< 5%` OR `>= 90%` | Detects complete CPU starvation (machine idle/frozen) or processor capacity bottlenecks. |
| **RAM Usage** | `< 5%` OR `>= 90%` | Detects critical memory scaling failures or dangerous ceiling overflows. |
| **Disk Storage** | `>= 90%` | Prevents OS locking due to completely full root persistence drives natively. |
| **DB Connections** | `< 5` | Identifies severe network database disconnections dropping RDS backend traffic. |
| **PM2 Stability** | Any App `Offline` | Triggers instantly if any Node process permanently crashes within PM2. |
| **PM2 Restarts** | `> 10` Total Restarts | Catches cyclic background silent-restarts before they cause noticeable prolonged downtime. |
| **SEO Architecture** | Invalid / Missing Configs | Checks for missing `<loc>` schemas in sitemaps, missing `.json-ld`, or `robots.txt` failures. |

## Technologies Used
* **Engine**: Node.js v20+, `node-cron`
* **Networking**: `axios`, `cheerio`, Playwright
* **Cloud**: `@aws-sdk/client-cloudwatch` (Native Custom PM2 Metrics)
* **Alerts**: `@slack/web-api`

---

## Installation

```bash
# 1. Install standard dependencies
npm install

# 2. Install Playwright browser and Linux dependencies (CRITICAL for Headless testing)
npx playwright install chromium
sudo npx playwright install-deps

# 3. Securely set up your environment variables
cp .env.example .env
nano .env 
```

### Environment Variables Required
```env
SLACK_BOT_TOKEN="xoxb-your-slack-bot-token"
SLACK_CHANNEL_ID="C01XXXXXX"
SLACK_CHANNEL_ID_FAIL="C02XXXXX"
AWS_REGION="us-east-1"
AWS_ACCESS_KEY_ID="AKIAXXXXXX"
AWS_SECRET_ACCESS_KEY="XXXXXX"
```

---

## Basic Commands

### Testing (One-Shot Mode)
Trigger isolated execution modules instantly from your terminal without booting the persistent daemon:
```bash
node src/index.js --check=infra   # Scan only the EC2/RDS Hardware
node src/index.js --check=seo     # Scan Sitemaps/Robots/JSON-LD only
node src/index.js --check=form    # Launch Playwright UI tests only
node src/index.js --all           # Execute the entire suite linearly!
```

### Production Daemon
Securely boot the bot into perpetual 24/7 scanning utilizing standard PM2 natively:
```bash
# (Note: Always enforce Node 20 mathematically via PM2 Interpreter)
pm2 start src/index.js --name "automation-bot" --interpreter $(nvm which 20)

pm2 save
pm2 logs automation-bot
```

## Configuration Structures
Modify scanning loops directly inside JSON without ever rewriting the underlying engine code:
* `config/sites.json` - Defines target Publishers, exact submodule payload intervals (e.g. `"pages": "0 */12 * * *"`).
* `config/infrastructure.json` - Maps AWS `InstanceId` dimensions precisely dynamically into CloudWatch trackers.
