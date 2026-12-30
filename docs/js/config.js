/* Where the dashboard finds live market data.
 * The `data` branch is written several times a day by .github/workflows/update-data.yml.
 * For local development, open index.html?data=dev-data/ after running
 *   python scripts/update_market_data.py --out docs/dev-data --simulate
 */
window.PA_CONFIG = {
  dataUrl: "https://raw.githubusercontent.com/edoardoterra/portfolio-analyzer/data/",
  repoUrl: "https://github.com/edoardoterra/portfolio-analyzer",
  pollMinutes: 5,
  maxAssets: 12,
  /* Other words people search for (without accents). */
  also: { GOOGL: "google youtube", META: "facebook instagram whatsapp", GLD: "oro or", IAU: "oro or", "4GLD.DE": "oro or", SLV: "argento argent", USO: "petrolio petrole oil", "MC.PA": "louis vuitton dior fendi", "OR.PA": "loreal",
    "STLAM.MI": "fiat peugeot jeep", "AZN.L": "astra", BIL: "cash liquidita liquidites", ACWI: "world mondo monde", VT: "mondo monde", "EUNL.DE": "mondo monde", SPY: "sp500", VOO: "sp500", "SXR8.DE": "sp500", "^GSPC": "sp500 spx" },
  /* What the usual benchmarks are, in plain words (simple view). */
  plain: { ACWI: "world shares", VT: "world shares", "VWCE.DE": "world shares", "EUNL.DE": "world shares", SPY: "large US companies", VOO: "large US companies", "SXR8.DE": "large US companies", "^GSPC": "large US companies", "FTSEMIB.MI": "large Italian companies", "^STOXX50E": "large European companies", GLD: "gold" },
  /* Well-known mixes to start from. */
  examples: [
    { name: "Classic 60/40", weights: { SPY: 60, IEF: 40 } },
    { name: "60/40 with some Bitcoin", weights: { SPY: 57, IEF: 38, "BTC-USD": 5 } },
    { name: "Permanent portfolio", weights: { SPY: 25, TLT: 25, GLD: 25, SHY: 25 } },
    { name: "All-weather mix", weights: { SPY: 30, TLT: 40, IEF: 15, GLD: 7.5, DBC: 7.5 } },
    { name: "World shares and gold", weights: { ACWI: 80, GLD: 20 } },
    { name: "Large Italian companies", weights: { "ENEL.MI": 20, "ENI.MI": 20, "ISP.MI": 20, "G.MI": 20, "RACE.MI": 20 } }
  ]
};
