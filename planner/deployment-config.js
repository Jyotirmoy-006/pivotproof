// Auto-generated from deployment-config.json by scripts/apply_deployment.mjs.
// Do not edit manually; update deployment-config.json and re-run apply_deployment.mjs.
export const DEPLOYMENT_CONFIG = Object.freeze({
  profile: "local-dev",
  plannerOrigin: "http://127.0.0.1:8080",
  supplierOrigin: "http://localhost:8081",
  supplierNetworkUrl: "http://localhost:8081/orbus_case_adapter",
  venueOrigin: "http://[::1]:8083",
  venueNetworkUrl: "http://[::1]:8083/acc_venue_adapter",
  externalSupplierOrigin: "http://localhost:8084",
  externalSupplierNetworkUrl: "http://localhost:8084/pelican_crate_hub",
  routerOrigin: "http://127.0.0.1:8089",
  routerBaseUrl: "http://127.0.0.1:8089/v1",
  routerHost: "127.0.0.1:8089",
  routerModel: "pivotproof/deterministic-route-router-v1",
  additionalVenues: [],
});
