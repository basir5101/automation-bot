const axios = require("axios");
const logger = require("../utils/logger");

const CF_API_TOKEN = process.env.CLOUDFLARE_API_KEY;
const DAYS_BACK = 1;

function toDate(d) { return d.toISOString().split("T")[0]; }
function subtractDays(d, n) {
  const copy = new Date(d);
  copy.setUTCDate(copy.getUTCDate() - n);
  return copy;
}
function fmt(n) { return Number(n).toLocaleString(); }
function formatBytes(bytes) {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (bytes >= 1024 && i < units.length - 1) { bytes /= 1024; i++; }
  return bytes.toFixed(2) + " " + units[i];
}
function pct(part, total) {
  if (!total) return "0.0%";
  return ((part / total) * 100).toFixed(1) + "%";
}

function isBot(family) {
  if (!family || family === "Unknown") return null;
  const lower = family.toLowerCase();
  return lower.includes("bot") ||
    lower.includes("spider") ||
    lower.includes("crawler") ||
    lower.includes("python") ||
    lower.includes("curl") ||
    lower.includes("headless") ||
    lower.includes("phantom") ||
    lower.includes("scrapy") ||
    lower.includes("ia_archiver") ||
    lower.includes("facebookexternalhit") ||
    lower.includes("whatsapp");
}

function buildQuery() {
  return `
    query TrafficAnalysis($zoneId: String!, $since: String!, $until: String!) {
      viewer {
        zones(filter: { zoneTag: $zoneId }) {
          httpRequests1dGroups(
            limit: 30
            filter: { date_geq: $since, date_leq: $until }
          ) {
            sum {
              requests
              pageViews
              cachedRequests
              bytes
              threats
              browserMap {
                pageViews
                uaBrowserFamily
              }
            }
          }
        }
      }
    }
  `;
}

async function analyseTraffic(zoneId, siteName) {
  const until = new Date();
  const since = subtractDays(until, DAYS_BACK - 1);

  if (!CF_API_TOKEN) {
      return { passed: false, error: "Missing CLOUDFLARE_API_KEY in .env" };
  }

  try {
    const resp = await axios({
      url: "https://api.cloudflare.com/client/v4/graphql",
      method: "post",
      headers: {
        Authorization: `Bearer ${CF_API_TOKEN}`,
        "Content-Type": "application/json",
      },
      data: {
        query: buildQuery(),
        variables: { zoneId: zoneId, since: toDate(since), until: toDate(until) },
      },
    });

    if (resp.data.errors) {
      logger.error("Cloudflare GraphQL errors: " + JSON.stringify(resp.data.errors));
      return { passed: false, error: "Cloudflare API Error" };
    }

    const zones = resp.data.data?.viewer?.zones;
    if (!zones || zones.length === 0) {
        return { passed: true, report: `*Cloudflare Traffic: ${siteName}*\nNo data found for Zone ID.` };
    }
    
    const groups = zones[0].httpRequests1dGroups || [];

    let totalReq = 0, totalPv = 0, totalCached = 0, totalBytes = 0, totalThreats = 0;
    let humanPv = 0, botPv = 0, unknownPv = 0;
    const humanSources = {};
    const botSources = {};

    groups.forEach(g => {
      totalReq += g.sum.requests || 0;
      totalPv += g.sum.pageViews || 0;
      totalCached += g.sum.cachedRequests || 0;
      totalBytes += g.sum.bytes || 0;
      totalThreats += g.sum.threats || 0;

      const browserMap = g.sum.browserMap || [];
      browserMap.forEach(({ uaBrowserFamily, pageViews }) => {
        const views = pageViews || 0;
        const botStatus = isBot(uaBrowserFamily);

        if (botStatus === true) {
          botPv += views;
          botSources[uaBrowserFamily] = (botSources[uaBrowserFamily] || 0) + views;
        } else if (botStatus === false) {
          humanPv += views;
          humanSources[uaBrowserFamily] = (humanSources[uaBrowserFamily] || 0) + views;
        } else {
          unknownPv += views;
        }
      });
    });

    const getTopSources = (sourcesMap) => {
        return Object.entries(sourcesMap)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 5)
            .map(([source, views]) => `${source}: ${fmt(views)}`)
            .join(' | ');
    };

    const topHumans = getTopSources(humanSources);
    const topBots = getTopSources(botSources);

    const reportLines = [
      `*Cloudflare Traffic: ${siteName}* (Last ${DAYS_BACK == 1 ? '24 Hours' : DAYS_BACK + ' Days'})`,
      `• *Requests:* ${fmt(totalReq)} | *Page Views:* ${fmt(totalPv)}`,
      `• *Cache:* ${fmt(totalCached)} (${pct(totalCached, totalReq)}) | *Data:* ${formatBytes(totalBytes)} | *Threats:* ${fmt(totalThreats)}`,
      `• *Traffic Source:* Human: ${fmt(humanPv)} (${pct(humanPv, totalPv)}) | Bot: ${fmt(botPv)} (${pct(botPv, totalPv)}) | Unknown: ${fmt(unknownPv)} (${pct(unknownPv, totalPv)})`
    ];

    if (topHumans) {
      reportLines.push(`• *Top Human Sources:* ${topHumans}`);
    }
    if (topBots) {
      reportLines.push(`• *Top Bot Sources:* ${topBots}`);
    }

    return { passed: true, report: reportLines.join("\n") };

  } catch (err) {
    logger.error("Error analysing Cloudflare traffic: " + err.message);
    return { passed: false, error: err.message };
  }
}

module.exports = {
  analyseTraffic
};
