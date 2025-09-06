const { chromium, devices } = require("playwright");
const { parseArgs } = require("node:util");

class PerformanceMonitor {
  constructor() {
    this.metrics = {
      memory: [],
      performance: [],
    };
  }

  async collectMetrics(page) {
    const memory = await page.evaluate(() => {
      if (performance.memory) {
        return {
          usedJSHeapSize: performance.memory.usedJSHeapSize,
          totalJSHeapSize: performance.memory.totalJSHeapSize,
          jsHeapSizeLimit: performance.memory.jsHeapSizeLimit,
          timestamp: Date.now(),
        };
      }
      return null;
    });

    const performanceMetrics = await page.evaluate(() => {
      const navigation = performance.getEntriesByType("navigation")[0];
      const paint = performance.getEntriesByType("paint");

      return {
        loadTime: navigation
          ? navigation.loadEventEnd - navigation.loadEventStart
          : 0,
        domContentLoaded: navigation
          ? navigation.domContentLoadedEventEnd -
            navigation.domContentLoadedEventStart
          : 0,
        firstPaint: paint.find((p) => p.name === "first-paint")?.startTime || 0,
        firstContentfulPaint:
          paint.find((p) => p.name === "first-contentful-paint")?.startTime ||
          0,
        timestamp: Date.now(),
      };
    });

    // Get additional page information
    const pageInfo = await page.evaluate(() => {
      return {
        documentHeight: document.documentElement.scrollHeight,
        bodyHeight: document.body.scrollHeight,
        elementCount: document.querySelectorAll("*").length,
        imageCount: document.querySelectorAll("img").length,
        scriptCount: document.querySelectorAll("script").length,
        styleCount: document.querySelectorAll('style, link[rel="stylesheet"]')
          .length,
        timestamp: Date.now(),
      };
    });

    if (memory) {
      this.metrics.memory.push(memory);
      console.log(
        `Memory: ${this.formatBytes(memory.usedJSHeapSize)} (${this.formatBytes(
          memory.totalJSHeapSize
        )} total)`
      );
    }
    this.metrics.performance.push(performanceMetrics);

    // Store page info for analysis
    if (!this.metrics.pageInfo) {
      this.metrics.pageInfo = [];
    }
    this.metrics.pageInfo.push(pageInfo);
  }

  generateReport() {
    console.log("\n=== PERFORMANCE REPORT ===\n");

    // Memory analysis
    if (this.metrics.memory.length > 0) {
      const memoryStats = this.analyzeMemory();
      console.log("MEMORY USAGE:");
      console.log(`  Initial: ${this.formatBytes(memoryStats.initial)}`);
      console.log(`  Peak: ${this.formatBytes(memoryStats.peak)}`);
      console.log(`  Final: ${this.formatBytes(memoryStats.final)}`);
      console.log(`  Growth: ${this.formatBytes(memoryStats.growth)}`);
      console.log(`  Growth Rate: ${memoryStats.growthRate.toFixed(2)}%\n`);
    }

    // Performance analysis
    if (this.metrics.performance.length > 0) {
      const perfStats = this.metrics.performance[0];
      console.log("PAGE LOAD PERFORMANCE:");
      console.log(`  Load Time: ${perfStats.loadTime.toFixed(2)}ms`);
      console.log(
        `  DOM Content Loaded: ${perfStats.domContentLoaded.toFixed(2)}ms`
      );
      console.log(`  First Paint: ${perfStats.firstPaint.toFixed(2)}ms`);
      console.log(
        `  First Contentful Paint: ${perfStats.firstContentfulPaint.toFixed(
          2
        )}ms\n`
      );
    }

    // Page information analysis
    if (this.metrics.pageInfo && this.metrics.pageInfo.length > 0) {
      const initialInfo = this.metrics.pageInfo[0];
      const finalInfo = this.metrics.pageInfo[this.metrics.pageInfo.length - 1];

      console.log("PAGE CONTENT ANALYSIS:");
      console.log(
        `  Document Height: ${initialInfo.documentHeight}px → ${finalInfo.documentHeight}px`
      );
      console.log(
        `  Total Elements: ${initialInfo.elementCount} → ${finalInfo.elementCount}`
      );
      console.log(
        `  Images: ${initialInfo.imageCount} → ${finalInfo.imageCount}`
      );
      console.log(
        `  Scripts: ${initialInfo.scriptCount} → ${finalInfo.scriptCount}`
      );
      console.log(
        `  Stylesheets: ${initialInfo.styleCount} → ${finalInfo.styleCount}`
      );

      if (finalInfo.elementCount > initialInfo.elementCount) {
        console.log(
          `  Elements Added During Scroll: ${
            finalInfo.elementCount - initialInfo.elementCount
          }`
        );
      }
      console.log();
    }
  }

  analyzeMemory() {
    const memory = this.metrics.memory;
    const initial = memory[0].usedJSHeapSize;
    const final = memory[memory.length - 1].usedJSHeapSize;
    const peak = Math.max(...memory.map((m) => m.usedJSHeapSize));
    const growth = final - initial;
    const growthRate = (growth / initial) * 100;

    return { initial, final, peak, growth, growthRate };
  }

  formatBytes(bytes) {
    if (bytes === 0) return "0 Bytes";
    const k = 1024;
    const sizes = ["Bytes", "KB", "MB", "GB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
  }
}

async function slowScrollToBottom(page, monitor) {
  console.log("Starting slow scroll to bottom...");

  let currentScrollY = 0;
  const scrollStep = 100; // pixels per scroll
  const scrollDelay = 500; // milliseconds between scrolls

  // Get the actual viewport height from Playwright
  const viewportSize = page.viewportSize();
  const actualViewportHeight = viewportSize?.height || 664;

  while (true) {
    // Get current page height
    const pageHeight = await page.evaluate(() => {
      return Math.max(
        document.body.scrollHeight,
        document.body.offsetHeight,
        document.documentElement.clientHeight,
        document.documentElement.scrollHeight,
        document.documentElement.offsetHeight
      );
    });

    if (currentScrollY >= pageHeight - actualViewportHeight) {
      console.log("Reached bottom of page");
      break;
    }

    // Scroll down
    currentScrollY += scrollStep;
    await page.evaluate((y) => window.scrollTo(0, y), currentScrollY);

    // Collect metrics every few scrolls
    if (currentScrollY % (scrollStep * 3) === 0) {
      await monitor.collectMetrics(page);
      console.log(`Scrolled to ${currentScrollY}px`);
    }

    // Wait before next scroll
    await page.waitForTimeout(scrollDelay);
  }
}

async function runPerformanceTest(url, username, password) {
  console.log(`Starting performance test for: ${url}`);
  console.log("Simulating iPhone 13...\n");

  const browser = await chromium.launch({
    headless: false, // Set to true for headless mode
  });

  const contextOptions = {
    ...devices["iPhone 13"],
  };

  // Add HTTP credentials if provided
  if (username && password) {
    contextOptions.httpCredentials = {
      username,
      password,
    };
    console.log(`Using HTTP authentication for user: ${username}`);
  }

  const context = await browser.newContext(contextOptions);

  const page = await context.newPage();
  const monitor = new PerformanceMonitor();

  try {
    // Navigate to the URL
    console.log("Navigating to page...");
    await page.goto(url, { waitUntil: "networkidle" });

    // Check the actual viewport size
    const viewportSize = page.viewportSize();
    console.log(
      `Actual viewport size: ${viewportSize?.width}x${viewportSize?.height}`
    );

    // Collect initial metrics
    await monitor.collectMetrics(page);
    console.log("Initial metrics collected");

    // Perform slow scroll to bottom
    await slowScrollToBottom(page, monitor);

    // Collect final metrics
    await monitor.collectMetrics(page);
    console.log("Final metrics collected");

    // Generate and display report
    monitor.generateReport();
  } catch (error) {
    console.error("Error during performance test:", error);
  } finally {
    await browser.close();
  }
}

// Parse command line arguments using Node.js built-in parseArgs
function parseCommandLineArgs() {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    options: {
      user: {
        type: "string",
        short: "u",
      },
      pass: {
        type: "string",
        short: "p",
      },
    },
    allowPositionals: true,
  });

  return {
    url: positionals[0] || null,
    username: values.user || null,
    password: values.pass || null,
  };
}

// Main execution
function main() {
  const args = process.argv.slice(2);

  if (args.length === 0) {
    console.log(
      "Usage: node perf-test.js <URL> [--user=<username>] [--pass=<password>]"
    );
    console.log(
      "       node perf-test.js <URL> [--user <username>] [--pass <password>]"
    );
    console.log(
      "       node perf-test.js <URL> [-u <username>] [-p <password>]"
    );
    console.log("Example: node perf-test.js https://example.com");
    console.log(
      "Example: node perf-test.js https://example.com --user=myuser --pass=mypass"
    );
    console.log(
      "Example: node perf-test.js https://example.com --user myuser --pass mypass"
    );
    console.log(
      "Example: node perf-test.js https://example.com -u myuser -p mypass"
    );
    process.exit(1);
  }

  const options = parseCommandLineArgs();

  if (!options.url) {
    console.error("URL is required");
    process.exit(1);
  }

  // Validate URL
  try {
    new URL(options.url);
  } catch (error) {
    console.error("Invalid URL provided:", options.url);
    process.exit(1);
  }

  // Validate credentials if provided
  if (
    (options.username && !options.password) ||
    (!options.username && options.password)
  ) {
    console.error("Both --user and --pass must be provided together");
    process.exit(1);
  }

  runPerformanceTest(options.url, options.username, options.password).catch(
    console.error
  );
}

if (require.main === module) {
  main();
}

module.exports = { PerformanceMonitor, runPerformanceTest };
