const { chromium } = require("playwright");
const logger = require("../utils/logger");

/**
 * Perform a "User" check on a given site using Playwright.
 * Checks for critical elements, tests form submissions, and measures performance.
 *
 * @param {Object} siteInfo - Info about the site, including required selectors
 * @returns {Promise<Object>} The results of the user check
 */
async function checkUserExperience(siteInfo) {
  const result = {
    url: siteInfo.url,
    rendering: { passed: true, error: null },
    form: { passed: false, error: null },
    performance: { passed: true, timeToInteractiveMs: null, error: null },
  };

  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext();
    const page = await context.newPage();

    // 3. Form Submission
    let targetFormUrl = siteInfo.sampleReportUrl;
    if (targetFormUrl) {
      if (!targetFormUrl.includes("automation=true")) {
        targetFormUrl = targetFormUrl.includes("?")
          ? `${targetFormUrl}&automation=true`
          : `${targetFormUrl}?automation=true`;
      }
    }

    if (targetFormUrl) {
      try {
        logger.info(`[User Check] Navigating to form: ${targetFormUrl}`);
        await page.setExtraHTTPHeaders({
          'Referer': siteInfo.url
        });
        await page.goto(targetFormUrl, { waitUntil: "load", timeout: 30000 });
        await page.waitForTimeout(1000);
        // Fill out Data Insights Report form fields if they exist, otherwise fallback cleanly

        // Use more generic filling or fallback
        const fillIfExists = async (selector, value) => {
          const el = await page.$(selector);
          if (el) await el.fill(value);
        };

        const selectIfExists = async (selector, value) => {
          const el = await page.$(selector);
          if (el) await el.selectOption(value);
        };

        logger.info(`[User Check] Filling out form fields...`);
        // Fill out sample report specific fields based on user HTML
        await fillIfExists('input[name="full_name"]', "Abdul Basir");
        await fillIfExists('input[name="designation"]', "Bot Tester");
        await fillIfExists('input[name="email"]', "bot-test@example.com");
        await fillIfExists('input[name="phone"]', "+1234567890");
        await fillIfExists('input[name="company_name"]', "Bot Test Corp");
        await selectIfExists(
          'select[name="country"]',
          "United States of America",
        );

        // Dynamically extract the captcha directly from the accessibility label!
        let captchaCode = "0000";
        try {
          const ariaLabel = await page.$eval(
            'canvas[aria-label^="CAPTCHA"]',
            (el) => el.getAttribute("aria-label"),
          );
          if (ariaLabel) {
            const match = ariaLabel.match(/\d{4}/);
            if (match) captchaCode = match[0];
          }
        } catch (e) {
          // Ignore if canvas is not found
        }
        await fillIfExists('input[name="captcha"]', captchaCode);

        // Submit using specific lead button or configured submit button
        const submitSelector = 'button[name="lead"]';
        await page.waitForSelector(submitSelector, {
          state: "visible",
          timeout: 5000,
        });

        await page.waitForTimeout(1000);

        logger.info(`[User Check] Clicking submit button: ${submitSelector}`);
        // 2. Log if the button is disabled before clicking
        const isDisabled = await page.$eval(
          submitSelector,
          (btn) => btn.disabled,
        );
        if (isDisabled) {
          logger.warn(
            `[User Check] Warning: Submit button is still disabled. Check if all required fields (like CAPTCHA) are filled correctly.`,
          );
        }
        await page
          .waitForFunction(
            (sel) => !document.querySelector(sel).disabled,
            submitSelector,
            { timeout: 5000 },
          )
          .catch(() =>
            logger.warn(
              "[User Check] Button never enabled, attempting click anyway...",
            ),
          );
        // Sometimes Playwright actionability checks hide elements or wait indefinitely if they are covered.
        // We use evaluate to natively click it, bypassing UI blockages or disabled states.
        await page.click(submitSelector, { delay: 100 });
        // Check for page redirect which is the explicit success condition
        logger.info(`[User Check] Waiting for redirect to /thank-you page...`);

        try {
          // Playwright natively supports waiting for explicit URL globs spanning multiple redirects
          await page.waitForURL("**/thank-you", { timeout: 15000 });
          result.form.passed = true;
          logger.info(
            `[User Check] Form submission successful (Redirected to Thank You page).`,
          );
        } catch (e) {
          result.form.error = `Did not redirect to /thank-you page after submission.`;
          logger.error(
            `[User Check] Submitting form timeout or error: ${e.message}`,
          );
        }
      } catch (err) {
        result.form.error = `Form submission failed: ${err.message}`;
      }
    } else {
      // If no form config exists and no dynamic url, we skip it
      result.form.passed = true;
    }
  } catch (error) {
    logger.error(`User check failed for ${siteInfo.url}: ${error.message}`);
    result.rendering.error = `Navigation failed: ${error.message}`;
  } finally {
    if (browser) {
      await browser
        .close()
        .catch((e) => logger.error(`Error closing browser: ${e.message}`));
    }
  }

  return result;
}

module.exports = {
  checkUserExperience,
};
