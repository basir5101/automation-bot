/**
 * Generates Slack Block Kit structures for test results.
 */

function generateGreenLightBlock(siteCount, systemMetrics = [], cfMetrics = []) {
  const blocks = [
    {
      "type": "header",
      "text": {
        "type": "plain_text",
        "text": "🟢 All Systems Green",
        "emoji": true
      }
    },
    {
      "type": "section",
      "text": {
        "type": "mrkdwn",
        "text": `*All ${siteCount} Publisher sites securely passed Health & Pulse Checks!*`
      }
    }
  ];

  if (systemMetrics.length > 0) {
    blocks.push({
      "type": "section",
      "text": {
        "type": "mrkdwn",
        "text": "*Infrastructure Health Report (Passed):*\n" + systemMetrics.join("\n")
      }
    });
  }

  if (cfMetrics.length > 0) {
    blocks.push({
      "type": "divider"
    });
    blocks.push({
      "type": "header",
      "text": {
        "type": "plain_text",
        "text": "📊 Cloudflare Daily Traffic Report",
        "emoji": true
      }
    });
    cfMetrics.forEach(metric => {
       blocks.push({
         "type": "section",
         "text": {
           "type": "mrkdwn",
           "text": metric
         }
       });
    });
  }

  return blocks;
}

function generateRedLightBlock(errors, siteCount, systemMetrics = [], cfMetrics = []) {
  const blocks = [
    {
      "type": "header",
      "text": {
        "type": "plain_text",
        "text": "🔴 System Alert",
        "emoji": true
      }
    },
    {
      "type": "section",
      "text": {
        "type": "mrkdwn",
        "text": `*Issues detected during automated checks!* (Checked ${siteCount} Publisher sites)`
      }
    }
  ];

  if (systemMetrics.length > 0) {
    blocks.push({
      "type": "section",
      "text": {
        "type": "mrkdwn",
        "text": "*Infrastructure Overview & Readout:*\n" + systemMetrics.join("\n")
      }
    });
  }

  blocks.push({
    "type": "divider"
  });

  errors.forEach(err => {
    let errorText = `*Issue:* ${err.message}`;
    if (err.url) {
      errorText = `*Site:* <${err.url}|${err.url}>\\n` + errorText;
    }
    
    blocks.push({
      "type": "section",
      "text": {
        "type": "mrkdwn",
        "text": errorText
      }
    });
  });

  if (cfMetrics.length > 0) {
    blocks.push({
      "type": "divider"
    });
    blocks.push({
      "type": "header",
      "text": {
        "type": "plain_text",
        "text": "📊 Cloudflare Daily Traffic Report",
        "emoji": true
      }
    });
    cfMetrics.forEach(metric => {
       blocks.push({
         "type": "section",
         "text": {
           "type": "mrkdwn",
           "text": metric
         }
       });
    });
  }

  return blocks;
}

module.exports = {
  generateGreenLightBlock,
  generateRedLightBlock
};
