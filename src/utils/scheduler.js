const logger = require('./logger');

// Parses standard 5-part CRON strings like "0 * /12 * * *" or "0 0 * /5 * *".
// Evaluates the string against the current server time to determine if a check should execute.
// @param {string} scheduleStr - The CRON schedule defined strictly in sites.json
// @returns {boolean} Whether the test is mathematically scheduled to run this exact minute/hour.
function shouldRun(scheduleStr) {
  if (!scheduleStr) return false;

  if (process.env.DEBUG_SCHEDULER === 'true') {
    return true;
  }

  const normalized = scheduleStr.trim();
  const parts = normalized.split(/\s+/);
  
  if (parts.length !== 5) {
    logger.warn(`Invalid CRON string schema: "${scheduleStr}". Must strictly be 5 parts. Refusing to run.`);
    return false;
  }

  const now = new Date();
  const min = now.getMinutes();
  const hr = now.getHours();
  const dom = now.getDate();
  const mon = now.getMonth() + 1; // 1-12
  const dow = now.getDay(); // 0-6

  // Helper function to match a single cron part against the current time value
  const match = (part, value) => {
    if (part === '*') return true;
    
    // Step values: e.g. "*/12" or "*/5"
    if (part.startsWith('*/')) {
      const step = parseInt(part.slice(2), 10);
      if (isNaN(step) || step === 0) return false;
      return value % step === 0;
    }
    
    // Exact match: e.g. "0"
    const exact = parseInt(part, 10);
    if (!isNaN(exact)) {
      return exact === value;
    }
    
    return false;
  };

  try {
    return match(parts[0], min) &&
           match(parts[1], hr) &&
           match(parts[2], dom) &&
           match(parts[3], mon) &&
           match(parts[4], dow);
  } catch (error) {
    logger.error(`CRON Evaluation failed for "${scheduleStr}": ${error.message}`);
    return false;
  }
}

module.exports = {
  shouldRun
};
