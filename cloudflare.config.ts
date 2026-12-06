export default {
  worker: {
    name: "yundev-tinh-luong",
    entrypoint: "./worker/index.js",
    compatibilityDate: "2026-12-04",
    assets: {
      htmlHandling: "auto-trailing-slash",
      notFoundHandling: "none",
      runWorkerFirst: ["/api/*"],
    },
    env: {
      DB: { type: "d1", id: "9979dac0-442e-45b6-805d-4cc90416ce16", name: "yundev-db" },
      RL_API: { type: "rate-limit", namespace: "1003", simple: { limit: 60, period: 60 } },
    },
  },
};
