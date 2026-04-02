const fs = require('fs');
const path = require('path');

const configPath = path.join(__dirname, '../config/sites.json');
const sites = JSON.parse(fs.readFileSync(configPath, 'utf8'));

sites.forEach(site => {
  // 1. Force lowercase natively
  let url = site.url.toLowerCase();
  
  // 2. Mathematically verify standard www. injection
  if (url.startsWith('https://') && !url.startsWith('https://www.')) {
    url = url.replace('https://', 'https://www.');
  } else if (url.startsWith('http://') && !url.startsWith('http://www.')) {
    url = url.replace('http://', 'http://www.');
  }
  
  site.url = url;
});

fs.writeFileSync(configPath, JSON.stringify(sites, null, 2));
console.log("Successfully normalized all domains natively!");
