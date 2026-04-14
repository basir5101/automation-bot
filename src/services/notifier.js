const { WebClient } = require('@slack/web-api');
const logger = require('../utils/logger');
const { generateGreenLightBlock, generateRedLightBlock } = require('../../config/slack-blocks');

const token = process.env.SLACK_BOT_TOKEN;
const channelId = process.env.SLACK_CHANNEL_ID;
const failChannelId = process.env.SLACK_CHANNEL_ID_FAIL || channelId;

let slackClient = null;
if (token) {
  slackClient = new WebClient(token);
}

/**
 * Sends a notification to Slack securely.
 *
 * @param {Array} errors - Array of error objects. Empty if all passed.
 * @param {number} siteCount - Total number of sites checked
 * @param {Array} systemMetrics - Telemetry string array recording underlying structure raw outputs.
 * @param {Array} cfMetrics - Cloudflare traffic metrics strings
 */
async function sendNotification(errors, siteCount, systemMetrics = [], cfMetrics = []) {
  const targetChannelId = errors.length === 0 ? channelId : failChannelId;

  if (!slackClient || !targetChannelId) {
    logger.warn(`Slack API not configured. Skipping notification. (Token Loaded: ${!!slackClient} | Target Channel: ${targetChannelId || 'MISSING'})`);
    return;
  }

  let blocks;
  if (errors.length === 0) {
    blocks = generateGreenLightBlock(siteCount, systemMetrics, cfMetrics);
  } else {
    blocks = generateRedLightBlock(errors, siteCount, systemMetrics, cfMetrics);
  }

  try {
    await slackClient.chat.postMessage({
      channel: targetChannelId,
      blocks: blocks,
      text: errors.length === 0 ? "All systems green" : "System Alert: Issues detected"
    });
    logger.info('Slack notification sent successfully.');
  } catch (error) {
    logger.error(`Failed to send Slack notification: ${error.message}`);
  }
}

module.exports = {
  sendNotification
};
