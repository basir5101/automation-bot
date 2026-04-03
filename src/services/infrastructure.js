const os = require('os');
const { exec } = require('child_process');
const util = require('util');
const execAsync = util.promisify(exec);
const { CloudWatchClient, GetMetricStatisticsCommand, ListMetricsCommand } = require('@aws-sdk/client-cloudwatch');
const logger = require('../utils/logger');

// Initialize AWS CloudWatch Client
const cwClient = new CloudWatchClient({ region: process.env.AWS_REGION || 'us-east-1' });

/**
 * Validates local server memory usage natively via Node.js OS modules instantly and completely free.
 */
async function checkLocalVitals() {
  try {
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMemMs = totalMem - freeMem;
    const memPercentage = ((usedMemMs / totalMem) * 100).toFixed(2);

    // Check load averages (5min to identically match CloudWatch) strictly capped to 100% visually
    const loadAvg = os.loadavg()[1];
    const cpus = os.cpus().length;
    const cpuLoadPct = Math.min(100, (loadAvg / cpus) * 100).toFixed(2);

    let pm2Info = '';
    let pm2Failed = false;
    let pm2ErrorMsg = null;

    try {
      // Execute PM2 json list to track background daemon vitals securely
      const { stdout } = await execAsync('pm2 jlist');
      const apps = JSON.parse(stdout);

      console.log("apps", apps)

      let offlineCount = 0;
      let totalRestarts = 0;
      let appNamesOffline = [];

      apps.forEach(app => {
        const status = app.pm2_env?.status;
        const restarts = app.pm2_env?.restart_time || 0;

        totalRestarts += restarts;
        if (status !== 'online') {
          offlineCount++;
          appNamesOffline.push(app.name);
        }
      });

      if (apps.length > 0) {
        pm2Info = ` | PM2: ${apps.length - offlineCount}/${apps.length} Online (${totalRestarts} total restarts)`;
        if (offlineCount > 0) {
          pm2Failed = true;
          pm2ErrorMsg = `PM2 Apps Offline: ${appNamesOffline.join(', ')}`;
        }
      }
    } catch (err) {
      // PM2 might not be installed or reachable globally, safely ignore
    }

    let diskPct = null;
    let diskInfo = '';
    try {
      // Safely check root disk usage (assumes Linux/Unix PROD environment mapping natively)
      const { stdout } = await execAsync('df -k /');
      const lines = stdout.trim().split('\n');
      if (lines.length >= 2) {
        const parts = lines[1].trim().split(/\s+/);
        // Usually the 5th column is the 'Use%' (e.g., '31%')
        const useStr = parts[parts.length - 2];
        diskPct = parseInt(useStr.replace('%', ''), 10);
        if (!isNaN(diskPct)) {
          diskInfo = ` | Disk Used: ${diskPct}%`;
        }
      }
    } catch (err) {
      // Gracefully skip disk checking if unsupported inherently by the base OS (e.g Windows without terminal)
    }

    const isFailed = (memPercentage >= 90) || (memPercentage < 5) 
                   || (cpuLoadPct >= 90) || (cpuLoadPct < 5) 
                   || (diskPct !== null && diskPct >= 90) 
                   || pm2Failed || (totalRestarts > 10);

    let errorString = null;
    if (isFailed) {
      const errs = [];
      if (memPercentage >= 90) errs.push(`Critical Memory Usage: ${memPercentage}%`);
      if (memPercentage < 5) errs.push(`Low Memory Starvation: ${memPercentage}%`);
      if (cpuLoadPct >= 90) errs.push(`Critical CPU Load: ${cpuLoadPct}%`);
      if (cpuLoadPct < 5) errs.push(`Low CPU Activity: ${cpuLoadPct}%`);
      if (diskPct !== null && diskPct >= 90) errs.push(`Critical Disk Storage Full: ${diskPct}%`);
      if (pm2Failed) errs.push(pm2ErrorMsg);
      if (totalRestarts > 10) errs.push(`High PM2 Restarts: ${totalRestarts}`);
      errorString = errs.join('; ');
    }

    return {
      passed: !isFailed, // Only fail locally natively if memory or CPU strictly over 90%
      data: {
        cpuAvg: cpuLoadPct,
        memAvg: memPercentage,
        rawString: `CPU Average: ${cpuLoadPct}% | RAM Used: ${memPercentage}%${diskInfo}${pm2Info}`
      },
      error: errorString
    };
  } catch (err) {
    return { passed: false, error: err.message };
  }
}

/**
 * Pings AWS CloudWatch for remote server data securely
 */
async function checkCloudWatch(type, identifier) {
  try {
    const EndTime = new Date();
    const StartTime = new Date(EndTime.getTime() - 5 * 60 * 1000); // Extract moving average over last 5 minutes

    const namespace = type === 'rds' ? 'AWS/RDS' : 'AWS/EC2';
    const dimensionName = type === 'rds' ? 'DBInstanceIdentifier' : 'InstanceId';

    // Build the request for generic CPU Utilization
    const command = new GetMetricStatisticsCommand({
      Namespace: namespace,
      MetricName: 'CPUUtilization',
      Dimensions: [{ Name: dimensionName, Value: identifier }],
      StartTime,
      EndTime,
      Period: 300,
      Statistics: ['Average']
    });

    const cpuResponse = await cwClient.send(command);
    const cpuDatapoints = cpuResponse.Datapoints;

    let cpuAvg = 0;
    if (cpuDatapoints && cpuDatapoints.length > 0) {
      cpuAvg = cpuDatapoints[0].Average.toFixed(2);
    } else {
      logger.warn(`No CloudWatch datapoints retrieved remotely for ${identifier}`);
    }

    let memAvg = null;
    let dbConnectionsAvg = null;
    let diskFreeGb = null;

    // RDS specifically natively supports FreeableMemory, Connections, and Storage via CloudWatch instantly!
    if (type === 'rds') {
      const memCommand = new GetMetricStatisticsCommand({
        Namespace: namespace,
        MetricName: 'FreeableMemory', // Returned in absolute Bytes natively
        Dimensions: [{ Name: dimensionName, Value: identifier }],
        StartTime, EndTime, Period: 300, Statistics: ['Average']
      });
      const memResponse = await cwClient.send(memCommand);
      if (memResponse.Datapoints && memResponse.Datapoints.length > 0) {
        memAvg = (memResponse.Datapoints[0].Average / (1024 * 1024)).toFixed(0);
      }

      const connCommand = new GetMetricStatisticsCommand({
        Namespace: namespace,
        MetricName: 'DatabaseConnections',
        Dimensions: [{ Name: dimensionName, Value: identifier }],
        StartTime, EndTime, Period: 300, Statistics: ['Average']
      });
      const connResponse = await cwClient.send(connCommand);
      if (connResponse.Datapoints && connResponse.Datapoints.length > 0) {
        dbConnectionsAvg = Math.ceil(connResponse.Datapoints[0].Average);
      }

      const diskCommand = new GetMetricStatisticsCommand({
        Namespace: namespace,
        MetricName: 'FreeStorageSpace', // Returned in absolute Bytes natively
        Dimensions: [{ Name: dimensionName, Value: identifier }],
        StartTime, EndTime, Period: 300, Statistics: ['Average']
      });
      const diskResponse = await cwClient.send(diskCommand);
      if (diskResponse.Datapoints && diskResponse.Datapoints.length > 0) {
        diskFreeGb = (diskResponse.Datapoints[0].Average / (1024 * 1024 * 1024)).toFixed(1);
      }
    }

    // EC2 implicitly requires CWAgent to be installed inside the OS to track memory usage!
    let diskAvg = null;
    let pm2OfflineApps = null;
    let pm2TotalRestarts = null;

    if (type === 'ec2') {
      try {
        const memCommand = new GetMetricStatisticsCommand({
          Namespace: 'CWAgent',
          MetricName: 'mem_used_percent',
          Dimensions: [{ Name: 'InstanceId', Value: identifier }],
          StartTime,
          EndTime,
          Period: 300,
          Statistics: ['Average']
        });
        const memResponse = await cwClient.send(memCommand);
        if (memResponse.Datapoints && memResponse.Datapoints.length > 0) {
          memAvg = memResponse.Datapoints[0].Average.toFixed(2);
        }

        // Dynamically discover exact Disk FileSystem dimensions required by AWS API
        const listCommand = new ListMetricsCommand({
          Namespace: 'CWAgent',
          MetricName: 'disk_used_percent',
          Dimensions: [{ Name: 'InstanceId', Value: identifier }]
        });
        const listResponse = await cwClient.send(listCommand);

        if (listResponse.Metrics && listResponse.Metrics.length > 0) {
          // Locate the metric explicitly tied to the root ('/') drive mount
          const rootDiskMetric = listResponse.Metrics.find(m =>
            m.Dimensions.some(d => d.Name === 'path' && d.Value === '/')
          ) || listResponse.Metrics[0];

          const diskCommand = new GetMetricStatisticsCommand({
            Namespace: 'CWAgent',
            MetricName: 'disk_used_percent',
            Dimensions: rootDiskMetric.Dimensions, // Feed exact discovered dimensions back
            StartTime,
            EndTime,
            Period: 300,
            Statistics: ['Average']
          });

          const diskResponse = await cwClient.send(diskCommand);
          if (diskResponse.Datapoints && diskResponse.Datapoints.length > 0) {
            diskAvg = diskResponse.Datapoints[0].Average.toFixed(1);
          }
        }

        // --- NEW PM2 CUSTOM METRIC PARSER ---
        const pm2StartTime = new Date(Date.now() - 20 * 60 * 1000); // 20 mins ago

        const reqOffline = new GetMetricStatisticsCommand({
          Namespace: 'Custom/PM2',
          MetricName: 'PM2_Apps_Offline',
          Dimensions: [{ Name: 'InstanceId', Value: identifier }],
          StartTime: pm2StartTime, EndTime, Period: 1200, Statistics: ['Maximum'] // Triggers explicitly if any offline app detected in period
        });
        const resOffline = await cwClient.send(reqOffline);
        if (resOffline.Datapoints && resOffline.Datapoints.length > 0) {
          pm2OfflineApps = Math.ceil(resOffline.Datapoints[0].Maximum);
        }

        const reqRestarts = new GetMetricStatisticsCommand({
          Namespace: 'Custom/PM2',
          MetricName: 'PM2_Total_Restarts',
          Dimensions: [{ Name: 'InstanceId', Value: identifier }],
          StartTime: pm2StartTime, EndTime, Period: 1200, Statistics: ['Maximum']
        });
        const resRestarts = await cwClient.send(reqRestarts);
        if (resRestarts.Datapoints && resRestarts.Datapoints.length > 0) {
          pm2TotalRestarts = Math.ceil(resRestarts.Datapoints[0].Maximum);
        }

      } catch (cwErr) {
        logger.warn(`Failed to remotely pull CWAgent RAM/Disk/PM2 for EC2 ${identifier}. Ensure Agents natively sync: ${cwErr.message}`);
      }
    }

    let isFailed = cpuAvg >= 90 || cpuAvg < 5;
    let errorString = null;
    if (cpuAvg >= 90) errorString = `Critical CPU Capacity Overflow: ${cpuAvg}%`;
    if (cpuAvg < 5) errorString = `Low CPU Activity: ${cpuAvg}%`;

    // Fail if EC2 specifically crosses 90% RAM
    if (type === 'ec2' && memAvg !== null) {
      if (Number(memAvg) >= 90) {
        isFailed = true;
        errorString = (errorString ? errorString + '; ' : '') + `Critical Memory Overflow: ${memAvg}%`;
      } else if (Number(memAvg) < 5) {
        isFailed = true;
        errorString = (errorString ? errorString + '; ' : '') + `Low Memory Starvation: ${memAvg}%`;
      }
    }

    if (type === 'ec2' && diskAvg !== null && Number(diskAvg) >= 90) {
      isFailed = true;
      errorString = (errorString ? errorString + '; ' : '') + `Critical Disk Full: ${diskAvg}%`;
    }

    if (type === 'ec2' && pm2OfflineApps !== null && pm2OfflineApps > 0) {
      isFailed = true;
      errorString = (errorString ? errorString + '; ' : '') + `Critical Custom PM2 Apps Offline: ${pm2OfflineApps}`;
    }

    if (type === 'ec2' && pm2TotalRestarts !== null && pm2TotalRestarts > 10) {
      isFailed = true;
      errorString = (errorString ? errorString + '; ' : '') + `High PM2 Restarts: ${pm2TotalRestarts}`;
    }

    if (type === 'rds' && dbConnectionsAvg !== null && dbConnectionsAvg < 5) {
      isFailed = true;
      errorString = (errorString ? errorString + '; ' : '') + `Low DB Connections: ${dbConnectionsAvg}`;
    }

    return {
      passed: !isFailed, // Enforced global 90% thresholds
      data: {
        cpuAvg,
        memAvg,
        dbConnectionsAvg,
        rawString: type === 'rds'
          ? `CPU Average: ${cpuAvg}% | Free RAM: ${memAvg}MB ${diskFreeGb !== null ? `| Free Disk: ${diskFreeGb}GB ` : ''}| DB Connections: ${dbConnectionsAvg !== null ? dbConnectionsAvg : 0}`
          : `CPU Average: ${cpuAvg}%${memAvg !== null ? ` | RAM Used: ${memAvg}%` : ''}${diskAvg !== null ? ` | Disk Used: ${diskAvg}%` : ''}${pm2OfflineApps !== null ? ` | PM2: ${pm2OfflineApps} Offline (${pm2TotalRestarts} restarts)` : ''}`
      },
      error: errorString
    };
  } catch (err) {
    // Graceful failure fallback
    if (err.name === 'CredentialsProviderError') {
      return { passed: false, error: 'AWS IAM Credentials missing from .env for CloudWatch remote integration!' };
    }
    return { passed: false, error: `CloudWatch API Runtime Exception: ${err.message}` };
  }
}

/**
 * Universal Master Router analyzing the struct architecture logic dynamically.
 */
async function inspectInfrastructure(nodeDef) {
  if (nodeDef.type === "local") {
    return await checkLocalVitals();
  }

  if (nodeDef.type === "ec2") {
    if (!nodeDef.instanceId) return { passed: false, error: "Missing config: instanceId" };
    return await checkCloudWatch('ec2', nodeDef.instanceId);
  }

  if (nodeDef.type === "rds") {
    if (!nodeDef.dbIdentifier) return { passed: false, error: "Missing config: dbIdentifier" };
    return await checkCloudWatch('rds', nodeDef.dbIdentifier);
  }

  return { passed: false, error: `Unknown infrastructure schema block parsing error: ${nodeDef.type}` };
}

module.exports = {
  inspectInfrastructure
};
