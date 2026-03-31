require('dotenv').config(); // Automatically connects to local UI Server AWS credentials
const { exec } = require('child_process');
const util = require('util');
const execAsync = util.promisify(exec);
const { CloudWatchClient, PutMetricDataCommand } = require('@aws-sdk/client-cloudwatch');

// Extrudes the precise remote UI Server EC2 Instance ID securely from PM2 CLI Args or .env file
const INSTANCE_ID = process.argv[2] || process.env.INSTANCE_ID;

if (!INSTANCE_ID) {
  console.error("Error: Please provide your EC2 Instance ID as an argument!");
  console.log("Usage: node pm2-cloudwatch.js <i-your-instance-id>");
  process.exit(1);
}

// Inherits the UI server's `.env` API IAM Role smoothly
const cwClient = new CloudWatchClient({ region: process.env.AWS_REGION || 'us-east-1' });

async function monitorPM2() {
  try {
    const { stdout } = await execAsync('pm2 jlist');
    const apps = JSON.parse(stdout);

    let offlineCount = 0;
    let totalRestarts = 0;

    apps.forEach(app => {
      // Exclude this monitoring script from failing its own offline calculations
      if (app.name === 'pm2-cloudwatch') return;

      const status = app.pm2_env?.status;
      const restarts = app.pm2_env?.restart_time || 0;

      totalRestarts += restarts;
      if (status !== 'online') {
        offlineCount++;
      }
    });

    // Encrypt securely and stream directly to CloudWatch
    const params = {
      Namespace: 'Custom/PM2',
      MetricData: [
        {
          MetricName: 'PM2_Apps_Offline',
          Value: offlineCount,
          Unit: 'Count',
          Dimensions: [{ Name: 'InstanceId', Value: INSTANCE_ID }]
        },
        {
          MetricName: 'PM2_Total_Restarts',
          Value: totalRestarts,
          Unit: 'Count',
          Dimensions: [{ Name: 'InstanceId', Value: INSTANCE_ID }]
        }
      ]
    };

    const command = new PutMetricDataCommand(params);
    await cwClient.send(command);
    console.log(`[OK] Successfully pushed PM2 Metrics natively right back to CloudWatch exactly for ${INSTANCE_ID} -> Offline: ${offlineCount} | Restarts: ${totalRestarts}`);

  } catch (err) {
    console.error("Failed to parse PM2 or broadcast natively to CloudWatch:", err.message);
  }
}

// Automatically pulse every 15 minutes independently exactly like a system daemon
setInterval(monitorPM2, 60000 * 15);
monitorPM2(); // Boot immediately
