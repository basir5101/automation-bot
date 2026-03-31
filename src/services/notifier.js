const { WebClient } = require('@slack/web-api');
const logger = require('../utils/logger');
const { generateGreenLightBlock, generateRedLightBlock } = require('../../config/slack-blocks');

const token = process.env.SLACK_BOT_TOKEN;
const channelId = process.env.SLACK_CHANNEL_ID;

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
 */
async function sendNotification(errors, siteCount, systemMetrics = []) {
  if (!slackClient || !channelId) {
    logger.warn('Slack API not configured. Skipping notification.');
    return;
  }

  let blocks;
  if (errors.length === 0) {
    blocks = generateGreenLightBlock(siteCount, systemMetrics);
  } else {
    blocks = generateRedLightBlock(errors, siteCount, systemMetrics);
  }

  try {
    await slackClient.chat.postMessage({
      channel: channelId,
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
