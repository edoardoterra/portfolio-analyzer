/* Where the dashboard finds live market data.
 * The `data` branch is written several times a day by .github/workflows/update-data.yml.
 * For local development, open index.html?data=dev-data/ after running
 *   python scripts/update_market_data.py --out docs/dev-data --simulate
 */
window.PA_CONFIG = {
  dataUrl: "https://raw.githubusercontent.com/edoardoterra/portfolio-analyzer/data/",
  repoUrl: "https://github.com/edoardoterra/portfolio-analyzer",
  pollMinutes: 5,
  maxAssets: 12
};
