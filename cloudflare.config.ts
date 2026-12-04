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
  },
};
