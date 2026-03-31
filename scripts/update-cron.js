const fs = require('fs');
const path = require('path');

const configPath = path.join(__dirname, '../config/sites.json');
const sites = JSON.parse(fs.readFileSync(configPath, 'utf8'));

sites.forEach(site => {
  // The 3 specific publishers you identified
  const isTwiceADay = ['site-2', 'site-3', 'site-6'].includes(site.id);

  if (isTwiceADay) {
    site.check = "0 */12 * * *";        // Master switch opens twice a day
    site.cron.pages = "0 */12 * * *";   // Pages run twice a day
    site.cron.form = "0 */12 * * *";    // Form runs twice a day
  } else {
    site.check = "0 0 * * *";           // Master switch opens once a day (Midnight)
    site.cron.pages = "0 0 * * *";      // Pages run once a day
    site.cron.form = "0 0 * * *";       // Form runs once a day
  }

  // SEO runs exactly every 5 days for ALL sites identically
  site.cron.seo = "0 0 */5 * *"; 
});

fs.writeFileSync(configPath, JSON.stringify(sites, null, 2));
console.log("Successfully rebuilt all Cron matrixes!");
